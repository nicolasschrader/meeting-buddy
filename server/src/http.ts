import type { Context } from 'hono';
import { z } from 'zod';
import { ApiError } from './errors.js';

export async function readJson<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new ApiError(400, 'invalid_json');
  }
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, 'invalid_request', z.prettifyError(r.error));
  return r.data;
}

const ListQuery = z.object({
  since: z.string().datetime({ offset: true }).transform((s) => new Date(s).toISOString()).optional(),
  after: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

/** `?since=<iso>&after=<id>&limit=`: keyset paging; pass back the `next` object of the previous page. */
export function listQuery(c: Context): { since?: string; afterId?: string; limit: number } {
  const r = ListQuery.safeParse({ since: c.req.query('since') || undefined, after: c.req.query('after') || undefined, limit: c.req.query('limit') || undefined });
  if (!r.success) throw new ApiError(400, 'invalid_query', z.prettifyError(r.error));
  return { since: r.data.since, afterId: r.data.after, limit: r.data.limit };
}

/** Cursor for the next page, or null when this page was not full. */
export function nextPage<T extends { id: string }>(rows: T[], limit: number, ts: (row: T) => string): { since: string; after: string } | null {
  const last = rows.at(-1);
  return rows.length === limit && last ? { since: ts(last), after: last.id } : null;
}
