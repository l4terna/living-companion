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

const MAX_RESPONSE_BYTES = 256 * 1024;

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

    const endpoint = `${this.config.LLM_BASE_URL.replace(/\/+$/u, '')}/chat/completions`;
    let lastError: LlmServiceError | null = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await this.fetcher(endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.config.LLM_API_KEY.trim()}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: this.config.LLM_MODEL,
            messages,
            temperature,
            max_tokens: 700,
          }),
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

        const json = JSON.parse(textBody) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = json.choices?.[0]?.message?.content?.trim();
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
