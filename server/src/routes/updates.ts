import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, Deps } from '../deps.js';
import { ApiError } from '../errors.js';

/** Only plain file names: no slashes, so nothing can resolve outside the releases directory. */
const FILE_NAME = /^[a-zA-Z0-9._-]+\.(dmg|zip)$/;

const Manifest = z.object({
  version: z.string().min(1),
  fileName: z.string().regex(FILE_NAME),
  sha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
  releaseNotes: z.string().default(''),
  publishedAt: z.string().min(1),
});

/** Public self-hosted update feed: the desktop app polls the manifest and downloads the build. */
export function updateRoutes(deps: Deps) {
  const dir = deps.config.releasesDir;
  const app = new Hono<AppEnv>();

  app.get('/v1/app/update', async (c) => {
    let raw: string;
    try {
      raw = await readFile(join(dir, 'latest.json'), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return c.json({ available: false });
      throw e;
    }
    const m = Manifest.parse(JSON.parse(raw));
    return c.json({
      available: true,
      version: m.version,
      dmgUrl: `${deps.config.publicUrl.replace(/\/+$/, '')}/v1/app/update/${encodeURIComponent(m.fileName)}`,
      sha256: m.sha256,
      releaseNotes: m.releaseNotes,
      publishedAt: m.publishedAt,
    });
  });

  app.get('/v1/app/update/:fileName', async (c) => {
    const fileName = c.req.param('fileName');
    if (!FILE_NAME.test(fileName) || fileName.startsWith('.')) throw new ApiError(400, 'invalid_file_name');
    const path = join(dir, fileName);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new ApiError(404, 'not_found');
    return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(info.size),
        'content-disposition': `attachment; filename="${fileName}"`,
      },
    });
  });

  return app;
}
