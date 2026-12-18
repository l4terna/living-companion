import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const HttpUrlSchema = z
  .string()
  .url()
  .refine((val) => {
    try {
      const protocol = new URL(val).protocol;
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  }, 'LLM_BASE_URL must use http:// or https://');

const EnvSchema = z
  .object({
    PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(3080)),
    HOST: z.preprocess(emptyToUndefined, z.string().min(1).default('127.0.0.1')),
    DATABASE_PATH: z.preprocess(emptyToUndefined, z.string().min(1).default('./data/companion.sqlite')),
    LLM_MODE: z.preprocess(emptyToUndefined, z.enum(['auto', 'openai', 'local']).default('auto')),
    LLM_PROTOCOL: z.preprocess(
      emptyToUndefined,
      z.enum(['responses', 'chat_completions']).default('chat_completions'),
    ),
    LLM_BASE_URL: z.preprocess(
      emptyToUndefined,
      HttpUrlSchema.default('https://openrouter.ai/api/v1'),
    ),
    LLM_API_KEY: z.string().default(''),
    LLM_MODEL: z.preprocess(
      emptyToUndefined,
      z.string().min(1).default('google/gemini-2.0-flash-exp:free'),
    ),
    LLM_REASONING_EFFORT: z.preprocess(
      emptyToUndefined,
      z.enum(['none', 'low', 'medium', 'high']).default('none'),
    ),
    LLM_TIMEOUT_MS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(2000).max(120000).default(45000),
    ),
    NEWS_CACHE_TTL_MS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(10000).max(86400000).default(900000),
    ),
    NEWS_FETCH_TIMEOUT_MS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1000).max(30000).default(8000),
    ),
    NEWS_OFFLINE_ONLY: z
      .preprocess(emptyToUndefined, z.enum(['true', 'false']).default('false'))
      .transform((v) => v === 'true'),
  })
  .superRefine((data, ctx) => {
    if (data.LLM_MODE === 'openai' && data.LLM_API_KEY.trim().length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['LLM_API_KEY'],
        message: 'LLM_API_KEY is required when LLM_MODE=openai',
      });
    }
  });

export type AppConfig = z.infer<typeof EnvSchema> & {
  resolvedDatabasePath: string;
};

// Anchor relative paths to the repository root so DB location never depends on process.cwd()
const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(CURRENT_DIR, '../../..');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.parse(env);
  const resolvedDatabasePath =
    parsed.DATABASE_PATH === ':memory:'
      ? ':memory:'
      : path.isAbsolute(parsed.DATABASE_PATH)
        ? parsed.DATABASE_PATH
        : path.resolve(PROJECT_ROOT, parsed.DATABASE_PATH);

  return {
    ...parsed,
    resolvedDatabasePath,
  };
}
