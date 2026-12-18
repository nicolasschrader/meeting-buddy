import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonObject } from '../llm.js';
import type { TranscriptChunk } from '../types.js';
import type { Tool, ToolContext } from './types.js';
import { sentences, slugify, titleCase, transcriptText } from './text.js';

export type Cell = string | number | null;

export interface SheetSpec {
  title: string;
  sheetName: string;
  columns: string[];
  rows: Cell[][];
  /** Append a bold total row with =SUM() under every numeric column. */
  totals: boolean;
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const MAKE_XLSX_SCRIPT = fileURLToPath(new URL('../../scripts/make_xlsx.py', import.meta.url));

const AMOUNT = /([A-Za-z][A-Za-z &/'-]{1,40}?)\s*(?::|=|\bcosts?\b|\bis\b|\bat\b|\bfor\b)\s*[$€£]?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|K|m|M)?\b/g;
const ACTION = /\b(will|i'?ll|we'?ll|todo|to-do|action item|needs? to|going to)\b/i;

/** Offline fallback: amounts → budget table, else action items, else a transcript log. */
export function heuristicSheet(topic: string, chunks: TranscriptChunk[]): SheetSpec {
  const title = titleCase(topic);
  const amounts = new Map<string, number>();
  for (const chunk of chunks) {
    for (const m of chunk.text.matchAll(AMOUNT)) {
      const label = m[1]!.trim().replace(/^(the|a|an|and|our|we have|plus)\s+/i, '');
      if (!label || /^(spreadsheet|excel|sheet)$/i.test(label)) continue;
      const mult = m[3] ? (/k/i.test(m[3]) ? 1_000 : 1_000_000) : 1;
      amounts.set(titleCase(label), Number(m[2]!.replace(/,/g, '')) * mult);
    }
  }
  if (amounts.size >= 2) {
    return { title, sheetName: 'Data', columns: ['Item', 'Amount'], rows: [...amounts].map(([k, v]) => [k, v]), totals: true };
  }
  const actions: Cell[][] = [];
  for (const chunk of chunks) {
    for (const s of sentences(chunk.text)) {
      if (ACTION.test(s) && !/\b(spreadsheet|excel)\b/i.test(s)) actions.push([s, chunk.speaker, 'Open']);
    }
  }
  if (actions.length) return { title, sheetName: 'Action Items', columns: ['Task', 'Owner', 'Status'], rows: actions, totals: false };
  return {
    title,
    sheetName: 'Transcript',
    columns: ['Time', 'Speaker', 'Text'],
    rows: chunks.map((c) => [c.tsMs != null ? new Date(c.tsMs).toISOString().slice(11, 19) : null, c.speaker, c.text]),
    totals: false,
  };
}

function sheetFromLlm(raw: Record<string, unknown> | null, topic: string): SheetSpec | null {
  if (!raw || !Array.isArray(raw.columns) || !Array.isArray(raw.rows)) return null;
  const columns = raw.columns.map(String).slice(0, 30);
  if (!columns.length) return null;
  const rows = raw.rows
    .filter(Array.isArray)
    .slice(0, 1_000)
    .map((r) => (r as unknown[]).slice(0, columns.length).map((v) => (typeof v === 'number' || typeof v === 'string' ? v : null)));
  return {
    title: typeof raw.title === 'string' && raw.title ? raw.title : titleCase(topic),
    sheetName: typeof raw.sheetName === 'string' && raw.sheetName ? raw.sheetName : 'Data',
    columns,
    rows,
    totals: raw.totals === true,
  };
}

export function runMakeXlsx(pythonBin: string, specPath: string, outPath: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    // execFile + argv: transcript-derived text never reaches a shell.
    execFile(pythonBin, [MAKE_XLSX_SCRIPT, specPath, outPath], { timeout: 60_000, signal }, (err, _stdout, stderr) =>
      err ? reject(new Error(`make_xlsx.py failed: ${String(stderr || err.message).trim()}`)) : resolve(),
    );
  });
}

async function buildSpec(topic: string, request: string, ctx: ToolContext): Promise<SheetSpec> {
  const reply = await ctx.llm.complete(
    'You build spreadsheets from meeting discussions. Reply with JSON only: {"title": string, "sheetName": string, "columns": string[], "rows": (string|number|null)[][], "totals": boolean}. Use numbers (not strings) for numeric cells. Set totals=true when summing numeric columns makes sense.',
    `Spreadsheet topic: ${topic}\nRequest: ${request}\n\nTranscript:\n${transcriptText(ctx.transcript)}`,
    { json: true },
  );
  return sheetFromLlm(parseJsonObject(reply), topic) ?? heuristicSheet(topic, ctx.transcript);
}

export const excelTool: Tool = async (task, ctx) => {
  const spec = await buildSpec(task.topic, task.request, ctx);
  await mkdir(ctx.workDir, { recursive: true });
  const base = `sheet-${slugify(task.topic)}-${task.id.slice(0, 8)}`;
  const specPath = join(ctx.workDir, `${base}.json`);
  const outPath = join(ctx.workDir, `${base}.xlsx`);
  await writeFile(specPath, JSON.stringify(spec));
  if (ctx.makeXlsx) await ctx.makeXlsx(specPath, outPath);
  else await runMakeXlsx(ctx.pythonBin, specPath, outPath, ctx.signal);
  const content = await readFile(outPath);
  const opened = ctx.openOnDesktop?.(outPath) ?? false;
  return {
    title: spec.title,
    filename: `${slugify(task.topic, 'sheet')}.xlsx`,
    mimeType: XLSX_MIME,
    content,
    note: opened ? 'Opened in LibreOffice Calc on the virtual desktop' : undefined,
  };
};
