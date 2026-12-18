import type { FetchLike, Llm } from '../llm.js';
import type { TaskKind, TranscriptChunk } from '../types.js';

export interface Task {
  id: string;
  kind: TaskKind;
  topic: string;
  /** The sentence or command that asked for it. */
  request: string;
  source: 'transcript' | 'command';
  requestedBy?: string;
}

export interface ToolContext {
  llm: Llm;
  fetch: FetchLike;
  /** Recent meeting transcript, oldest first. */
  transcript: TranscriptChunk[];
  /** Per-session directory for generated files. */
  workDir: string;
  pythonBin: string;
  /** Override for tests: write `outPath` from the JSON spec at `specPath`. */
  makeXlsx?: (specPath: string, outPath: string) => Promise<void>;
  openOnDesktop?: (file: string) => boolean;
  searchUrl?: string;
  signal: AbortSignal;
  now?: () => Date;
}

export interface ToolResult {
  title: string;
  filename: string;
  mimeType: string;
  content: Buffer;
  note?: string;
}

export type Tool = (task: Task, ctx: ToolContext) => Promise<ToolResult>;
