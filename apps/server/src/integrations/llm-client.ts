import type { AppConfig } from '../config.js';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export class LlmServiceError extends Error {
  constructor(
    message: string,
    public readonly code: 'timeout' | 'network' | 'upstream_http' | 'invalid_response' | 'simulated_failure',
    public readonly retryable = true,
  ) {
    super(message);
    this.name = 'LlmServiceError';
  }
}

const MAX_RESPONSE_BYTES = 512 * 1024;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Extracts text output from OpenAI Responses API payload (same seam as ainet). */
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

export class LlmClient {
  constructor(
    private readonly config: AppConfig,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  isExternalEnabled(): boolean {
    if (this.config.LLM_MODE === 'local') return false;
    return this.config.LLM_API_KEY.trim().length > 0;
  }

  getEngineInfo(): {
    mode: 'openai_compatible' | 'local_companion';
    modelLabel: string;
    externalKeyConfigured: boolean;
  } {
    const external = this.isExternalEnabled();
    return {
      mode: external ? 'openai_compatible' : 'local_companion',
      modelLabel: external ? this.config.LLM_MODEL : 'Встроенный движок Ильи (без ключа)',
      externalKeyConfigured: this.config.LLM_API_KEY.trim().length > 0,
    };
  }

  async completeChat(messages: LlmMessage[], temperature = 0.75): Promise<string> {
    if (!this.isExternalEnabled()) {
      throw new LlmServiceError('Внешний LLM-ключ не настроен.', 'network', false);
    }

    if (this.config.LLM_PROTOCOL === 'responses') {
      return this.completeViaResponsesApi(messages);
    }
    return this.completeViaChatCompletions(messages, temperature);
  }

  private async completeViaResponsesApi(messages: LlmMessage[]): Promise<string> {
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
    }

    return this.executeRequest(endpoint, body, (json) => extractResponsesOutputText(json));
  }

  private async completeViaChatCompletions(
    messages: LlmMessage[],
    temperature: number,
  ): Promise<string> {
    const base = this.config.LLM_BASE_URL.replace(/\/+$/u, '');
    const endpoint = `${base}/chat/completions`;
    const body = {
      model: this.config.LLM_MODEL,
      messages,
      temperature,
      max_tokens: 900,
    };

    return this.executeRequest(endpoint, body, (json) => {
      const parsed = json as { choices?: Array<{ message?: { content?: string } }> };
      return parsed.choices?.[0]?.message?.content?.trim();
    });
  }

  private async executeRequest(
    endpoint: string,
    body: unknown,
    extractText: (json: unknown) => string | undefined,
  ): Promise<string> {
    let lastError: LlmServiceError | null = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await this.fetcher(endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.config.LLM_API_KEY.trim()}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.config.LLM_TIMEOUT_MS),
        });

        if (!response.ok) {
          throw new LlmServiceError(
            `Внешний LLM-сервис вернул HTTP ${response.status}`,
            'upstream_http',
            response.status >= 500 || response.status === 429,
          );
        }

        const textBody = await response.text();
        if (Buffer.byteLength(textBody, 'utf8') > MAX_RESPONSE_BYTES) {
          throw new LlmServiceError('Ответ LLM превысил допустимый размер.', 'invalid_response', false);
        }

        const json: unknown = JSON.parse(textBody);
        const content = extractText(json);
        if (!content) {
          throw new LlmServiceError('LLM вернула пустой ответ.', 'invalid_response', true);
        }
        return content;
      } catch (err) {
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

  async completeJson(systemPrompt: string, userInput: string): Promise<unknown> {
    const content = await this.completeChat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userInput },
      ],
      0.1,
    );
    const cleaned = content
      .replace(/^```json\s*/iu, '')
      .replace(/^```\s*/iu, '')
      .replace(/\s*```$/u, '')
      .trim();
    return JSON.parse(cleaned);
  }
}
