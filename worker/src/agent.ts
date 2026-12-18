import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { parseJsonObject, type FetchLike, type Llm } from './llm.js';
import { excelTool } from './tools/excel.js';
import { researchTool } from './tools/research.js';
import { specTool } from './tools/spec.js';
import { sentences } from './tools/text.js';
import type { Task, Tool, ToolContext, ToolResult } from './tools/types.js';
import type { Activity, Artifact, TaskKind, TranscriptChunk } from './types.js';

export const TOOLS: Record<TaskKind, Tool> = { spec: specTool, research: researchTool, excel: excelTool };

// A transcript sentence only becomes a task when it is phrased as a request.
const REQUEST_CUE =
  /\b(can you|could you|would you|will you|please|let'?s|we need|we should|someone should|i need|i want|go ahead and|buddy|co-?worker|assistant)\b/i;

const KIND_PATTERNS: Array<{ kind: TaskKind; trigger: RegExp; topic: RegExp[] }> = [
  {
    kind: 'excel',
    trigger: /\b(spreadsheet|excel|xlsx|workbook)\b/i,
    topic: [
      /\b(?:spreadsheet|excel(?: sheet| file)?|xlsx|workbook)\s+(?:for|of|with|on|about|tracking|comparing)\s+(?:the\s+|our\s+)?(.+)/i,
      /\b(?:put|turn|get|organi[sz]e|track|list)\s+(?:the\s+|our\s+|all\s+(?:the\s+)?)?(.+?)\s+(?:in|into|as)\s+(?:a|an)\s+(?:spreadsheet|excel|xlsx|workbook)/i,
    ],
  },
  {
    kind: 'spec',
    trigger: /\b(spec|specification|prd|requirements doc(?:ument)?|feature doc)\b/i,
    topic: [
      /\b(?:spec|specification|prd|requirements doc(?:ument)?|feature doc)\s+(?:for|on|about|of|covering)\s+(?:the\s+|our\s+)?(.+)/i,
      /\b(?:turn|put)\s+(?:the\s+|our\s+)?(.+?)\s+into\s+a\s+(?:spec|specification|prd)/i,
    ],
  },
  {
    kind: 'research',
    trigger: /\b(research|look up|look into|find out|dig into|investigate)\b/i,
    topic: [/\b(?:research|look up|look into|find out(?: more)?|dig into|investigate)\s+(?:about\s+|on\s+|into\s+|what\s+|how\s+)?(?:the\s+)?(.+)/i],
  },
];

function cleanTopic(raw: string): string {
  return raw
    .replace(/\b(for us|for me|please|real quick|quickly|now|right now|during the call)\b/gi, '')
    .replace(/[?.!,;:]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export interface DetectedTask {
  kind: TaskKind;
  topic: string;
  request: string;
}

/** Deterministic offline detector. `explicit` skips the request-cue check (user commands). */
export function detectHeuristic(text: string, explicit = false): DetectedTask[] {
  const found: DetectedTask[] = [];
  for (const sentence of sentences(text)) {
    if (!explicit && !REQUEST_CUE.test(sentence)) continue;
    for (const p of KIND_PATTERNS) {
      if (!p.trigger.test(sentence)) continue;
      let topic = '';
      for (const re of p.topic) {
        const m = sentence.match(re);
        if (m?.[1]) {
          topic = cleanTopic(m[1]);
          break;
        }
      }
      found.push({ kind: p.kind, topic: topic || cleanTopic(sentence), request: sentence });
      break; // one task per sentence; excel > spec > research
    }
  }
  return found;
}

export async function detectWithLlm(llm: Llm, recent: TranscriptChunk[], fresh: TranscriptChunk[]): Promise<DetectedTask[] | null> {
  const reply = await llm.complete(
    'You are a silent AI co-worker in a meeting. Detect explicit requests that participants make for deliverables you can produce. Kinds: "spec" (feature spec / requirements doc), "research" (look something up), "excel" (spreadsheet). Only include clear requests in the NEW lines, never ideas merely mentioned. Reply JSON only: {"tasks":[{"kind":"spec|research|excel","topic":"short topic","request":"quoted request"}]}',
    `Earlier context:\n${recent.map((c) => `${c.speaker}: ${c.text}`).join('\n')}\n\nNEW lines:\n${fresh.map((c) => `${c.speaker}: ${c.text}`).join('\n')}`,
    // server/ waits at most 15s for the transcript call; heuristics take over after 8s.
    { json: true, maxTokens: 600, timeoutMs: 8_000 },
  );
  const parsed = parseJsonObject(reply);
  if (!parsed || !Array.isArray(parsed.tasks)) return null;
  return parsed.tasks
    .filter((t: any) => ['spec', 'research', 'excel'].includes(t?.kind) && typeof t?.topic === 'string' && t.topic.trim())
    .map((t: any) => ({ kind: t.kind as TaskKind, topic: cleanTopic(t.topic), request: String(t.request ?? t.topic).slice(0, 500) }));
}

export interface AgentDeps {
  llm: Llm;
  fetch: FetchLike;
  workDir: string;
  pythonBin: string;
  searchUrl?: string;
  makeXlsx?: ToolContext['makeXlsx'];
  openOnDesktop?: ToolContext['openOnDesktop'];
  tools?: Partial<Record<TaskKind, Tool>>;
  onActivity: (a: Omit<Activity, 'id' | 'ts'>) => void;
  onArtifact: (a: Artifact) => Promise<void>;
}

const MAX_TRANSCRIPT = 400;

/** Watches the transcript, detects tasks and runs them one at a time. */
export class CoWorkerAgent {
  readonly transcript: TranscriptChunk[] = [];
  private readonly seen = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  private readonly abort = new AbortController();
  private pending = 0;

  constructor(private readonly deps: AgentDeps) {}

  get busy(): boolean {
    return this.pending > 0;
  }

  async ingest(chunks: TranscriptChunk[]): Promise<Task[]> {
    const recent = this.transcript.slice(-30);
    this.transcript.push(...chunks);
    if (this.transcript.length > MAX_TRANSCRIPT) this.transcript.splice(0, this.transcript.length - MAX_TRANSCRIPT);

    let detected = await detectWithLlm(this.deps.llm, recent, chunks);
    if (detected === null) {
      detected = chunks.flatMap((c) => detectHeuristic(c.text).map((d) => ({ ...d, by: c.speaker })));
    }
    const tasks: Task[] = [];
    for (const d of detected) {
      // Re-sent chunks or repeated asks for the same thing produce one artifact.
      const key = `${d.kind}:${d.topic.toLowerCase()}`;
      if (this.seen.has(key)) continue;
      this.seen.add(key);
      const task: Task = { id: randomUUID(), kind: d.kind, topic: d.topic, request: d.request, source: 'transcript', requestedBy: (d as { by?: string }).by };
      this.deps.onActivity({ type: 'task_detected', message: `Detected ${d.kind} task: ${d.topic}`, taskId: task.id, kind: d.kind });
      this.enqueue(task);
      tasks.push(task);
    }
    return tasks;
  }

  /** Explicit user command: always runs, defaults to research when no kind is named. */
  command(text: string): Task {
    const d = detectHeuristic(text, true)[0] ?? { kind: 'research' as const, topic: cleanTopic(text), request: text };
    const task: Task = { id: randomUUID(), kind: d.kind, topic: d.topic, request: text, source: 'command' };
    this.seen.add(`${d.kind}:${d.topic.toLowerCase()}`);
    this.deps.onActivity({ type: 'command', message: `Command → ${d.kind}: ${d.topic}`, taskId: task.id, kind: d.kind });
    this.enqueue(task);
    return task;
  }

  /** Resolves when every queued task has finished. */
  idle(): Promise<void> {
    return this.queue;
  }

  stop(): void {
    this.abort.abort();
  }

  private enqueue(task: Task): void {
    this.pending++;
    this.queue = this.queue
      .then(() => this.run(task))
      .catch((err) => this.deps.onActivity({ type: 'error', message: `Task ${task.id} crashed: ${(err as Error).message}`, taskId: task.id }))
      .finally(() => this.pending--);
  }

  private async run(task: Task): Promise<void> {
    if (this.abort.signal.aborted) return;
    const tool = this.deps.tools?.[task.kind] ?? TOOLS[task.kind];
    this.deps.onActivity({ type: 'task_started', message: `Working on ${task.kind}: ${task.topic}`, taskId: task.id, kind: task.kind });
    let result: ToolResult;
    try {
      result = await tool(task, {
        llm: this.deps.llm,
        fetch: this.deps.fetch,
        transcript: [...this.transcript],
        workDir: join(this.deps.workDir, task.kind),
        pythonBin: this.deps.pythonBin,
        makeXlsx: this.deps.makeXlsx,
        openOnDesktop: this.deps.openOnDesktop,
        searchUrl: this.deps.searchUrl,
        signal: this.abort.signal,
      });
    } catch (err) {
      this.deps.onActivity({ type: 'task_failed', message: `${task.kind} failed: ${(err as Error).message}`, taskId: task.id, kind: task.kind });
      return;
    }
    if (this.abort.signal.aborted) return;
    const artifact: Artifact = {
      id: randomUUID(),
      taskId: task.id,
      kind: task.kind,
      title: result.title.slice(0, 300),
      filename: result.filename,
      mimeType: result.mimeType,
      sizeBytes: result.content.length,
      createdAt: new Date().toISOString(),
      uploaded: false,
      content: result.content,
    };
    await this.deps.onArtifact(artifact);
    this.deps.onActivity({
      type: 'task_completed',
      message: `Finished ${task.kind}: ${result.title}${result.note ? ` (${result.note})` : ''}`,
      taskId: task.id,
      kind: task.kind,
      artifactId: artifact.id,
    });
  }
}
