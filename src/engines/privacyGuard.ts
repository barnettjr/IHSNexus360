/**
 * PrivacyGuard — Enforces IHS Nexus 360's absolute ZERO CLOUD AI guarantee.
 * Never permits requests to Gemini API, OpenAI, Anthropic, or any hosted AI inference service.
 */

const BLOCKED_CLOUD_AI_HOSTS = [
  'api.openai.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
  'aiplatform.googleapis.com',
  'api.cohere.ai',
  'api.mistral.ai',
  'api.groq.com',
  'openrouter.ai',
  'api.perplexity.ai',
  'api.together.xyz',
  'api.replicate.com',
];

export function isLoopbackUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
  } catch {
    return false;
  }
}

export function assertNoCloudAI(urlStr: string): void {
  const u = new URL(urlStr);
  const host = u.hostname.toLowerCase();
  for (const blocked of BLOCKED_CLOUD_AI_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      throw new Error(`PrivacyGuard blocked cloud AI endpoint (${host}). IHS Nexus 360 never uses cloud AI.`);
    }
  }
}

export async function guardedLocalLLMFetch(
  urlStr: string,
  init: RequestInit,
  timeoutMs = 15000
): Promise<Response> {
  assertNoCloudAI(urlStr);
  if (!isLoopbackUrl(urlStr)) {
    throw new Error(`PrivacyGuard: Local LLM endpoints must be loopback (127.0.0.1 / localhost). Blocked: ${urlStr}`);
  }
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(urlStr, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for local server at ${urlStr}`);
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
  }
}
