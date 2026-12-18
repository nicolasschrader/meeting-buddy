import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectHeuristic } from '../src/agent.js';
import { createLlm, inferProvider } from '../src/llm.js';
import { heuristicSheet, runMakeXlsx } from '../src/tools/excel.js';
import { CALLBACK_TOKEN, hasOpenpyxl, setup, statusOf, type Harness } from './helpers.js';

let h: Harness;
afterEach(async () => h?.close());

const say = (speaker: string, text: string) => ({ speaker, text });

/** Rows from the header row down, each cell's value followed by the row's last cell data type. */
function readCells(file: string): unknown[][] {
  const py = 'import json,sys,openpyxl\nws=openpyxl.load_workbook(sys.argv[1]).active\nprint(json.dumps([[c.value for c in r] + [r[-1].data_type] for r in ws.iter_rows(min_row=4)]))';
  return JSON.parse(execFileSync('python3', ['-c', py, file], { encoding: 'utf8' }));
}

describe('heuristic task detection', () => {
  it('detects spec, research and excel requests with topics', () => {
    expect(detectHeuristic('Can you write a spec for the onboarding flow?')).toEqual([
      { kind: 'spec', topic: 'onboarding flow', request: 'Can you write a spec for the onboarding flow?' },
    ]);
    expect(detectHeuristic('Buddy, research vector databases for us.')[0]).toMatchObject({ kind: 'research', topic: 'vector databases' });
    expect(detectHeuristic("Let's look into pricing of Notion AI.")[0]).toMatchObject({ kind: 'research', topic: 'pricing of Notion AI' });
    expect(detectHeuristic('Could you put the Q3 budget into a spreadsheet?')[0]).toMatchObject({ kind: 'excel', topic: 'Q3 budget' });
    expect(detectHeuristic('Please make an excel sheet for the hiring plan.')[0]).toMatchObject({ kind: 'excel', topic: 'hiring plan' });
  });

  it('ignores mentions that are not requests', () => {
    expect(detectHeuristic('I did some research last week and it was fine.')).toEqual([]);
    expect(detectHeuristic('The spec from last quarter is outdated.')).toEqual([]);
    expect(detectHeuristic('Our spreadsheet crashed yesterday.')).toEqual([]);
  });

  it('treats explicit commands as requests and prefers excel over research', () => {
    expect(detectHeuristic('research the history of kanban', true)[0]).toMatchObject({ kind: 'research', topic: 'history of kanban' });
    expect(detectHeuristic('Please research competitor prices and put them in a spreadsheet.')[0]?.kind).toBe('excel');
  });

  it('builds a budget table from spoken amounts, else an action-item list', () => {
    const budget = heuristicSheet('q3 budget', [say('Ana', 'Design costs 5,000 and development: 12k. Marketing is 3500.')]);
    expect(budget).toMatchObject({ columns: ['Item', 'Amount'], totals: true });
    expect(budget.rows).toEqual([
      ['Design', 5000],
      ['Development', 12000],
      ['Marketing', 3500],
    ]);
    const actions = heuristicSheet('follow ups', [say('Ben', "I'll send the deck tomorrow."), say('Cy', 'Nice weather.')]);
    expect(actions).toMatchObject({ columns: ['Task', 'Owner', 'Status'], rows: [["I'll send the deck tomorrow.", 'Ben', 'Open']] });
  });
});

describe('autonomous co-worker over HTTP', () => {
  const activity = async () => (await statusOf(h)).activity.map((a: any) => a.type);

  it('turns a spec request in the transcript into an uploaded Markdown artifact', async () => {
    h = await setup({ script: { afterJoin: 'active' } });
    await h.createSession();
    const res = await h.req('POST', '/sessions/s1/transcript', {
      chunks: [
        say('Ana', 'The onboarding flow should support Google sign-in.'),
        say('Ben', 'It must work on mobile. What about SSO?'),
        say('Ana', 'Buddy, can you write a spec for the onboarding flow?'),
      ],
    });
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body).toMatchObject({ accepted: 3, tasks: [{ kind: 'spec', topic: 'onboarding flow' }] });

    await vi.waitFor(() => expect(h.callback.artifacts()).toHaveLength(1));
    const upload = h.callback.artifacts()[0]!;
    expect(upload.auth).toBe(`Bearer ${CALLBACK_TOKEN}`);
    expect(upload.body).toMatchObject({ sessionId: 's1', meetingId: 'm1', kind: 'spec', mimeType: 'text/markdown', filename: 'spec-onboarding-flow.md', taskId: body.tasks[0].taskId });
    const md = Buffer.from(upload.body.contentBase64, 'base64').toString('utf8');
    expect(upload.body.sizeBytes).toBe(Buffer.byteLength(md));
    expect(md).toContain('# Feature Spec: Onboarding Flow');
    expect(md).toContain('- [ ] The onboarding flow should support Google sign-in.');
    expect(md).toContain('What about SSO?');

    await vi.waitFor(async () => expect(await activity()).toEqual(expect.arrayContaining(['task_detected', 'task_started', 'task_completed'])));
    const view = await statusOf(h);
    expect(view.artifacts).toEqual([expect.objectContaining({ kind: 'spec', uploaded: true, filename: 'spec-onboarding-flow.md' })]);
    expect(view.artifacts[0].content).toBeUndefined();
  });

  it('dedupes repeated requests for the same deliverable', async () => {
    h = await setup();
    await h.createSession();
    const chunk = { chunks: [say('Ana', 'Can you research vector databases?')] };
    expect((await (await h.req('POST', '/sessions/s1/transcript', chunk)).json()).tasks).toHaveLength(1);
    expect((await (await h.req('POST', '/sessions/s1/transcript', chunk)).json()).tasks).toHaveLength(0);
    await h.manager.get('s1').agent.idle();
    await h.manager.get('s1').flush();
    expect(h.callback.artifacts()).toHaveLength(1);
  });

  it('writes a cited research brief from fetched sources', async () => {
    h = await setup();
    await h.createSession();
    await h.req('POST', '/sessions/s1/transcript', { chunks: [say('Ana', 'Could you research vector databases?')] });
    await vi.waitFor(() => expect(h.callback.artifacts()).toHaveLength(1));
    const md = Buffer.from(h.callback.artifacts()[0]!.body.contentBase64, 'base64').toString('utf8');
    expect(md).toContain('# Research Brief: Vector Databases');
    expect(md).toMatch(/A vector database stores high-dimensional vectors\. It supports similarity search\. \[1\]/);
    expect(md).toContain('1. [Vector database](https://en.wikipedia.org/wiki/Vector_database)');
    expect(h.fetchCalls.some((u) => u.includes('srsearch=vector%20databases'))).toBe(true);
  });

  it('reports task_failed when research finds nothing', async () => {
    h = await setup({ routes: { 'https://en.wikipedia.org/': () => Response.json({ query: { search: [] } }) } });
    await h.createSession();
    await h.req('POST', '/sessions/s1/command', { text: 'research zzqx nothing' });
    await vi.waitFor(async () => expect(await activity()).toContain('task_failed'));
    expect(h.callback.artifacts()).toHaveLength(0);
  });

  it('generates an .xlsx workbook, opens it on the desktop and uploads it', async () => {
    h = await setup();
    await h.createSession();
    await h.req('POST', '/sessions/s1/transcript', {
      chunks: [say('Ana', 'Design costs 5000 and development costs 12000.'), say('Ben', 'Can you put the Q3 budget into a spreadsheet?')],
    });
    await vi.waitFor(() => expect(h.callback.artifacts()).toHaveLength(1));
    const upload = h.callback.artifacts()[0]!.body;
    expect(upload).toMatchObject({ kind: 'excel', filename: 'q3-budget.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    expect(h.opened).toHaveLength(1);
    expect(h.opened[0]).toMatch(/\.xlsx$/);
    await vi.waitFor(async () => expect((await statusOf(h)).activity.at(-1).message).toContain('LibreOffice'));
  });

  it.skipIf(!hasOpenpyxl)('writes a real formatted workbook via make_xlsx.py', async () => {
    h = await setup();
    await h.createSession();
    await h.req('POST', '/sessions/s1/transcript', { chunks: [say('Ana', 'Design costs 5000 and development costs 12000.')] });
    await h.req('POST', '/sessions/s1/command', { text: 'make a spreadsheet for the budget' });
    await vi.waitFor(() => expect(h.callback.artifacts()).toHaveLength(1));
    const file = join(tmpdir(), `cw-test-${Date.now()}.xlsx`);
    writeFileSync(file, Buffer.from(h.callback.artifacts()[0]!.body.contentBase64, 'base64'));
    expect(readCells(file)).toEqual([
      ['Item', 'Amount', 's'],
      ['Design', 5000, 'n'],
      ['Development', 12000, 'n'],
      ['Total', '=SUM(B5:B6)', 'f'],
    ]);
  });

  it.skipIf(!hasOpenpyxl)('keeps formula-looking transcript text inert in the workbook', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cw-xlsx-'));
    const spec = join(dir, 'spec.json');
    const out = join(dir, 'out.xlsx');
    writeFileSync(spec, JSON.stringify({ title: 'T', sheetName: 'a/b:c', columns: ['Text'], rows: [['=HYPERLINK("http://x","y")']], totals: false }));
    await runMakeXlsx('python3', spec, out);
    expect(readCells(out)).toEqual([
      ['Text', 's'],
      ['=HYPERLINK("http://x","y")', 's'],
    ]);
  });

  it('runs explicit commands immediately and defaults to research', async () => {
    h = await setup();
    await h.createSession();
    const res = await h.req('POST', '/sessions/s1/command', { text: 'vector databases' });
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ kind: 'research', topic: 'vector databases', taskId: expect.any(String) });
    const spec = await (await h.req('POST', '/sessions/s1/command', { text: 'write a spec for dark mode' })).json();
    expect(spec).toMatchObject({ kind: 'spec', topic: 'dark mode' });
    await vi.waitFor(() => expect(h.callback.artifacts().map((a) => a.body.kind)).toEqual(['research', 'spec']));
    expect((await statusOf(h)).activity.filter((a: any) => a.type === 'command')).toHaveLength(2);
  });

  it('marks an artifact as not uploaded when the callback rejects it', async () => {
    h = await setup({ failArtifacts: true });
    await h.createSession();
    await h.req('POST', '/sessions/s1/command', { text: 'write a spec for exports' });
    await vi.waitFor(async () => expect((await statusOf(h)).activity.some((a: any) => a.type === 'error' && a.message.includes('Upload'))).toBe(true));
    expect((await statusOf(h)).artifacts).toEqual([expect.objectContaining({ uploaded: false })]);
  });

  it('uses the configured LLM for detection and writing when available', async () => {
    const llmCalls: any[] = [];
    h = await setup({
      llm: { url: 'https://llm.test/v1', apiKey: 'k', model: 'm' },
      routes: {
        'https://llm.test/v1/chat/completions': async (_u, init) => {
          const req = JSON.parse(String(init?.body));
          llmCalls.push(req);
          const content = req.messages[0].content.includes('Detect explicit requests')
            ? JSON.stringify({ tasks: [{ kind: 'spec', topic: 'billing page', request: 'spec the billing page' }] })
            : '# Billing Page Spec\n\n## Summary\nLLM written.';
          return Response.json({ choices: [{ message: { content } }] });
        },
      },
    });
    await h.createSession();
    const res = await (await h.req('POST', '/sessions/s1/transcript', { chunks: [say('Ana', 'we kind of need the billing page specced')] })).json();
    expect(res.tasks).toEqual([expect.objectContaining({ kind: 'spec', topic: 'billing page' })]);
    await vi.waitFor(() => expect(h.callback.artifacts()).toHaveLength(1));
    const md = Buffer.from(h.callback.artifacts()[0]!.body.contentBase64, 'base64').toString('utf8');
    expect(md).toContain('# Billing Page Spec');
    expect(md).not.toContain('offline heuristic mode');
    expect(llmCalls[0]).toMatchObject({ model: 'm', response_format: { type: 'json_object' } });
  });

  it('falls back to heuristics when the LLM is down', async () => {
    h = await setup({ llm: { url: 'https://llm.test/v1' }, routes: { 'https://llm.test/': () => new Response('boom', { status: 503 }) } });
    await h.createSession();
    const res = await (await h.req('POST', '/sessions/s1/transcript', { chunks: [say('Ana', 'Can you write a spec for search?')] })).json();
    expect(res.tasks).toEqual([expect.objectContaining({ kind: 'spec', topic: 'search' })]);
  });

  it('stops running tasks when the session stops', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h = await setup({ deps: { tools: { spec: async () => (await gate, { title: 't', filename: 't.md', mimeType: 'text/markdown', content: Buffer.from('x') }) } } });
    await h.createSession();
    await h.req('POST', '/sessions/s1/command', { text: 'write a spec for slow thing' });
    await h.req('POST', '/sessions/s1/stop');
    release();
    await h.manager.get('s1').agent.idle();
    expect(h.callback.artifacts()).toHaveLength(0);
  });
});

describe('LLM providers', () => {
  it('infers the provider from the URL', () => {
    expect(inferProvider('https://api.anthropic.com')).toBe('anthropic');
    expect(inferProvider('http://localhost:11434')).toBe('ollama');
    expect(inferProvider('https://api.openai.com/v1')).toBe('openai');
  });

  it('speaks the Anthropic Messages and Ollama chat formats', async () => {
    const seen: Array<{ url: string; headers: any; body: any }> = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      seen.push({ url, headers: init?.headers, body: JSON.parse(String(init?.body)) });
      return url.includes('anthropic')
        ? Response.json({ content: [{ type: 'text', text: 'from claude' }] })
        : Response.json({ message: { content: 'from ollama' } });
    };
    expect(await createLlm({ url: 'https://api.anthropic.com', apiKey: 'sk' }, fetchImpl).complete('sys', 'hi')).toBe('from claude');
    expect(seen[0]).toMatchObject({ url: 'https://api.anthropic.com/v1/messages', headers: { 'x-api-key': 'sk', 'anthropic-version': '2023-06-01' }, body: { system: 'sys' } });
    expect(await createLlm({ url: 'http://localhost:11434/' }, fetchImpl).complete('sys', 'hi', { json: true })).toBe('from ollama');
    expect(seen[1]).toMatchObject({ url: 'http://localhost:11434/api/chat', body: { stream: false, format: 'json' } });
  });
});
