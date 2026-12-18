import type { LlmConfig } from './llm.js';

export interface WorkerConfig {
  port: number;
  workerSecret: string;
  maxSessions: number;
  previewUrl: string | null;
  artifactDir: string;
  profileDir: string;
  chromiumPath: string | undefined;
  captureSource: string;
  llm: LlmConfig | null;
  pythonBin: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const workerSecret = env.WORKER_SECRET ?? '';
  if (workerSecret.length < 16) throw new Error('WORKER_SECRET must be set (>= 16 characters)');
  return {
    port: Number(env.PORT ?? 8790),
    workerSecret,
    // One persistent Chromium profile can only be opened by one browser at a time.
    maxSessions: Number(env.MAX_SESSIONS ?? 1),
    previewUrl: env.NOVNC_PUBLIC_URL ?? 'http://localhost:6080/vnc.html?autoconnect=1&resize=scale',
    artifactDir: env.ARTIFACT_DIR ?? '/data/artifacts',
    profileDir: env.BROWSER_PROFILE_DIR ?? '/data/browser-profile',
    chromiumPath: env.CHROMIUM_PATH || undefined,
    captureSource: env.COWORKER_CAPTURE_SOURCE ?? 'Entire screen',
    llm: llmFromEnv(env),
    pythonBin: env.PYTHON_BIN ?? 'python3',
  };
}

export function llmFromEnv(env: NodeJS.ProcessEnv): LlmConfig | null {
  const url = env.COWORKER_LLM_URL;
  if (!url) return null;
  return {
    url,
    apiKey: env.COWORKER_LLM_API_KEY || undefined,
    model: env.COWORKER_LLM_MODEL || undefined,
    provider: (env.COWORKER_LLM_PROVIDER as LlmConfig['provider']) || undefined,
  };
}
