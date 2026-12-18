import type { AppConfig } from '../config.js';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface EngineInfo {
  mode: 'openai_compatible' | 'local_companion';
  modelLabel: string;
  externalKeyConfigured: boolean;
}

export interface LlmGateway {
  isExternalEnabled(): boolean;
  getEngineInfo(): EngineInfo;
  completeChat(messages: LlmMessage[], temperature?: number, signal?: AbortSignal): Promise<string>;
  completeJson(systemPrompt: string, userInput: string, signal?: AbortSignal): Promise<unknown>;
}

export class LlmServiceError extends Error {
  constructor(
    message: string,
    public readonly code: 'timeout' | 'network' | 'upstream_http' | 'invalid_response',
    public readonly retryable = true,
  ) {
    super(message);
    this.name = 'LlmServiceError';
  }
}

const MAX_RESPONSE_BYTES = 512 * 1024;
const RETRY_BACKOFF_MS = 250;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Extracts text output from an OpenAI Responses API payload. */
export function extractResponsesOutputText(payload: unknown): string | undefined {
  const root = asRecord(payload);
  if (typeof root?.output_text === 'string' && root.output_text.trim().length > 0) {
    return root.output_text.trim();
  }
  const output = root?.output;
  if (!Array.isArray(output)) return undefined;
  const parts: string[] = [];
  for (const item of output as unknown[]) {
    const content = asRecord(item)?.content;
    if (!Array.isArray(content)) continue;
    for (const entry of content as unknown[]) {
      const part = asRecord(entry);
      if (part?.type === 'output_text' && typeof part.text === 'string') {
        parts.push(part.text);
      }
    }
  }
  const joined = parts.join('').trim();
  return joined.length > 0 ? joined : undefined;
}

/** Reads an HTTP response body with a strict byte ceiling before decoding UTF-8. */
export async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new LlmServiceError('Ответ внешнего сервиса превысил допустимый размер.', 'invalid_response', false);
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new LlmServiceError(
          'Ответ внешнего сервиса превысил допустимый размер.',
          'invalid_response',
          false,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class LlmClient implements LlmGateway {
  constructor(
    private readonly config: AppConfig,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  isExternalEnabled(): boolean {
    if (this.config.LLM_MODE === 'local') return false;
    return this.config.LLM_API_KEY.trim().length > 0;
  }

  getEngineInfo(): EngineInfo {
    const external = this.isExternalEnabled();
    return {
      mode: external ? 'openai_compatible' : 'local_companion',
      modelLabel: external ? this.config.LLM_MODEL : 'Встроенный движок Ильи (без ключа)',
      externalKeyConfigured: this.config.LLM_API_KEY.trim().length > 0,
    };
  }

  async completeChat(
    messages: LlmMessage[],
    temperature = 0.75,
    signal?: AbortSignal,
  ): Promise<string> {
    if (!this.isExternalEnabled()) {
      throw new LlmServiceError('Внешний LLM-ключ не настроен.', 'network', false);
    }

    if (this.config.LLM_PROTOCOL === 'responses') {
      return this.completeViaResponsesApi(messages, temperature, signal);
    }
    return this.completeViaChatCompletions(messages, temperature, signal);
  }

  private async completeViaResponsesApi(
    messages: LlmMessage[],
    temperature: number,
    signal?: AbortSignal,
  ): Promise<string> {
    const base = this.config.LLM_BASE_URL.replace(/\/+$/u, '');
    const endpoint = `${base}/responses`;
    const systemParts = messages.filter((m) => m.role === 'system').map((m) => m.content);
    const instructions = systemParts.join('\n\n');
    const input = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));

    const body: Record<string, unknown> = {
      model: this.config.LLM_MODEL,
      instructions,
      input,
      store: false,
      max_output_tokens: 1_200,
    };
    if (this.config.LLM_REASONING_EFFORT !== 'none') {
      body.reasoning = { effort: this.config.LLM_REASONING_EFFORT };
    } else {
      body.temperature = temperature;
    }

    return this.executeRequest(endpoint, body, (json) => extractResponsesOutputText(json), signal);
  }

  private async completeViaChatCompletions(
    messages: LlmMessage[],
    temperature: number,
    signal?: AbortSignal,
  ): Promise<string> {
    const base = this.config.LLM_BASE_URL.replace(/\/+$/u, '');
    const endpoint = `${base}/chat/completions`;
    const body = {
      model: this.config.LLM_MODEL,
      messages,
      temperature,
      max_tokens: 900,
    };

    return this.executeRequest(
      endpoint,
      body,
      (json) => {
        const parsed = json as { choices?: Array<{ message?: { content?: string } }> };
        return parsed.choices?.[0]?.message?.content?.trim();
      },
      signal,
    );
  }

  private async executeRequest(
    endpoint: string,
    body: unknown,
    extractText: (json: unknown) => string | undefined,
    externalSignal?: AbortSignal,
  ): Promise<string> {
    let lastError: LlmServiceError | null = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) {
        await sleep(RETRY_BACKOFF_MS * attempt, externalSignal);
      }

      const timeoutSignal = AbortSignal.timeout(this.config.LLM_TIMEOUT_MS);
      const combinedSignal = externalSignal
        ? AbortSignal.any([externalSignal, timeoutSignal])
        : timeoutSignal;

      try {
        const response = await this.fetcher(endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.config.LLM_API_KEY.trim()}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: combinedSignal,
        });

        if (!response.ok) {
          throw new LlmServiceError(
            `Внешний LLM-сервис вернул HTTP ${response.status}`,
            'upstream_http',
            response.status >= 500 || response.status === 429,
          );
        }

        const textBody = await readBoundedText(response, MAX_RESPONSE_BYTES);

        let json: unknown;
        try {
          json = JSON.parse(textBody);
        } catch {
          throw new LlmServiceError(
            'Внешний LLM-сервис вернул некорректный JSON.',
            'invalid_response',
            false,
          );
        }

        const content = extractText(json);
        if (!content) {
          throw new LlmServiceError('LLM вернула пустой ответ.', 'invalid_response', true);
        }
        return content;
      } catch (err) {
        if (externalSignal?.aborted) {
          throw new LlmServiceError('Запрос отменён.', 'timeout', false);
        }
        if (err instanceof LlmServiceError) {
          lastError = err;
          if (!err.retryable) throw err;
        } else if (err instanceof Error && err.name === 'TimeoutError') {
          lastError = new LlmServiceError('Таймаут обращения к внешнему LLM-сервису.', 'timeout', true);
        } else {
          lastError = new LlmServiceError(
            'Сетевая ошибка при обращении к внешнему LLM-сервису.',
            'network',
            true,
          );
        }
      }
    }

    throw lastError ?? new LlmServiceError('Не удалось получить ответ от LLM.', 'network', true);
  }

  async completeJson(
    systemPrompt: string,
    userInput: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const content = await this.completeChat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userInput },
      ],
      0.1,
      signal,
    );
    const cleaned = content
      .replace(/^```json\s*/iu, '')
      .replace(/^```\s*/iu, '')
      .replace(/\s*```$/u, '')
      .trim();
    try {
      return JSON.parse(cleaned);
    } catch {
      throw new LlmServiceError('Не удалось разобрать JSON из ответа LLM.', 'invalid_response', false);
    }
  }
}
