export type LlmProvider = 'openai' | 'anthropic' | 'ollama';

export interface LlmConfig {
  url: string;
  apiKey?: string;
  model?: string;
  provider?: LlmProvider;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** One text-in/text-out completion. `null` means "no LLM available": callers fall back to heuristics. */
export interface Llm {
  complete(system: string, user: string, opts?: { json?: boolean; maxTokens?: number; timeoutMs?: number }): Promise<string | null>;
}

export const noLlm: Llm = { complete: async () => null };

export function inferProvider(url: string): LlmProvider {
  if (url.includes('anthropic.com') || url.endsWith('/v1/messages')) return 'anthropic';
  if (url.includes(':11434') || url.endsWith('/api/chat')) return 'ollama';
  return 'openai';
}

const DEFAULT_MODELS: Record<LlmProvider, string> = {
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-5-5',
  ollama: 'llama3.1',
};

function endpoint(base: string, suffix: string): string {
  const trimmed = base.replace(/\/+$/, '');
  return trimmed.endsWith(suffix) ? trimmed : `${trimmed}${suffix}`;
}

export function createLlm(config: LlmConfig | null, fetchImpl: FetchLike = fetch, timeoutMs = 60_000): Llm {
  if (!config) return noLlm;
  const provider = config.provider ?? inferProvider(config.url);
  const model = config.model ?? DEFAULT_MODELS[provider];

  return {
    async complete(system, user, opts = {}) {
      const maxTokens = opts.maxTokens ?? 2_000;
      let url: string;
      let headers: Record<string, string> = { 'content-type': 'application/json' };
      let body: unknown;
      if (provider === 'anthropic') {
        url = endpoint(config.url, '/v1/messages');
        headers = { ...headers, 'anthropic-version': '2023-06-01', ...(config.apiKey ? { 'x-api-key': config.apiKey } : {}) };
        body = { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] };
      } else if (provider === 'ollama') {
        url = endpoint(config.url, '/api/chat');
        body = {
          model,
          stream: false,
          ...(opts.json ? { format: 'json' } : {}),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        };
      } else {
        url = endpoint(config.url, '/chat/completions');
        if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;
        body = {
          model,
          max_tokens: maxTokens,
          ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        };
      }
      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(opts.timeoutMs ?? timeoutMs),
        });
        if (!res.ok) {
          console.warn(`[llm] ${provider} returned ${res.status}`);
          return null;
        }
        const data = (await res.json()) as any;
        const text: unknown =
          provider === 'anthropic'
            ? data?.content?.find?.((b: any) => b?.type === 'text')?.text
            : provider === 'ollama'
              ? data?.message?.content
              : data?.choices?.[0]?.message?.content;
        return typeof text === 'string' && text.trim() ? text : null;
      } catch (err) {
        console.warn(`[llm] ${provider} request failed: ${(err as Error).message}`);
        return null;
      }
    },
  };
}

/** Pull the first JSON object out of a model reply (tolerates ```json fences and prose around it). */
export function parseJsonObject(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
