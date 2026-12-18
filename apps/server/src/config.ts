import path from 'node:path';
import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3080),
  HOST: z.string().min(1).default('127.0.0.1'),
  DATABASE_PATH: z.string().min(1).default('./data/companion.sqlite'),
  LLM_MODE: z.enum(['auto', 'openai', 'local']).default('auto'),
  LLM_PROTOCOL: z.enum(['responses', 'chat_completions']).default('chat_completions'),
  LLM_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1'),
  LLM_API_KEY: z.string().default(''),
  LLM_MODEL: z.string().min(1).default('google/gemini-2.0-flash-exp:free'),
  LLM_REASONING_EFFORT: z.enum(['none', 'low', 'medium', 'high']).default('low'),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(2000).max(120000).default(45000),
  NEWS_CACHE_TTL_MS: z.coerce.number().int().min(10000).max(86400000).default(900000),
  NEWS_FETCH_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  NEWS_OFFLINE_ONLY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export type AppConfig = z.infer<typeof EnvSchema> & {
  resolvedDatabasePath: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.parse(env);
  const resolvedDatabasePath =
    parsed.DATABASE_PATH === ':memory:'
      ? ':memory:'
      : path.resolve(process.cwd(), parsed.DATABASE_PATH);
  return {
    ...parsed,
    resolvedDatabasePath,
  };
}
