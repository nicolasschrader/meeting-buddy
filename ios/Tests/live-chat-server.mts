/**
 * The real team server (PGlite, synthetic people, a clock the test moves) on loopback, for LiveChatServerTests in YogurtKit:
 *   cd server && npx tsx ../ios/Tests/live-chat-server.mts 18790
 *   cd ios/YogurtKit && LIVE_CHAT_TEST_SERVER=http://127.0.0.1:18790 swift test --filter LiveChatServerTests
 */
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { harness } from '../../server/test/harness.js';

const { serve } = createRequire(new URL('../../server/package.json', import.meta.url))('@hono/node-server');
const port = Number(process.argv[2] ?? 18790);
const PUBLIC_URL = `http://127.0.0.1:${port}`;
const h = await harness('postgres', { env: { MB_LIVE_CHAT: 'true', MB_CHAT_KEYS: `k1:${randomBytes(32).toString('base64')}`, PUBLIC_URL } });
let teams = 0;
const answer = (body: unknown) => Response.json(body);

serve({
  port,
  hostname: '127.0.0.1',
  fetch: async (req: Request) => {
    const url = new URL(req.url);
    if (url.pathname === '/__test/team') {
      teams += 1; // an email belongs to one person
      const people = [await h.user(`Nico${teams}`), await h.user(`Max${teams}`), await h.user(`Eva${teams}`)];
      return answer({ org: await h.team(people[0]!, [[people[1]!, 'editor'], [people[2]!, 'editor']]), people });
    }
    if (url.pathname === '/__test/advance') {
      h.advance(Number(url.searchParams.get('ms')));
      await h.chat.sweep();
      return answer({ now: h.now() });
    }
    return h.app.fetch(req);
  },
}, () => console.info(`listening on ${PUBLIC_URL}`));
