import type { TranscriptChunk } from '../types.js';

export function slugify(input: string, fallback = 'artifact'): string {
  const slug = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return slug || fallback;
}

export function titleCase(input: string): string {
  return input.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function transcriptText(chunks: TranscriptChunk[], maxChars = 12_000): string {
  const lines = chunks.map((c) => `${c.speaker}: ${c.text}`);
  let out = '';
  for (let i = lines.length - 1; i >= 0; i--) {
    const next = `${lines[i]}\n${out}`;
    if (next.length > maxChars) break;
    out = next;
  }
  return out.trim();
}

/** Markdown-safe single line (no headings/HTML injection from transcript text). */
export function mdLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/</g, '&lt;').trim();
}

export function stripFences(text: string): string {
  const m = text.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/);
  return (m?.[1] ?? text).trim();
}
