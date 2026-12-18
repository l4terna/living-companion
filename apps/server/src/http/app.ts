import {
  RetryMessageRequestSchema,
  SendMessageRequestSchema,
  SubmitFeedbackRequestSchema,
  UpdateAdaptationRequestSchema,
} from '@companion/contracts';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ReplyGenerationError,
} from '../domain/errors.js';
import type { CompanionService } from '../services/companion-service.js';

const StateQuerySchema = z.object({
  refreshNews: z.enum(['1', 'true', '0', 'false']).optional(),
});

const AdvanceDaySchema = z.object({
  storylineId: z.string().min(1).optional(),
});

const LOCALHOST_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/u;

export async function buildHttpApp(params: {
  service: CompanionService;
}): Promise<FastifyInstance> {
  const { service } = params;
  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || LOCALHOST_ORIGIN_RE.test(origin)) {
        cb(null, true);
      } else {
        cb(null, false);
      }
    },
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  app.setErrorHandler(async (err, _req, reply) => {
    if (err instanceof ReplyGenerationError) {
      const snapshot = await service.getSnapshot(false);
      return reply.code(503).send({
        error: err.code,
        message: err.message,
        retryable: err.retryable,
        persistedUserMessageId: err.persistedUserMessageId,
        snapshot,
      });
    }
    if (err instanceof BadRequestError) {
      return reply.code(400).send({ error: err.code, message: err.message });
    }
    if (err instanceof NotFoundError) {
      return reply.code(404).send({ error: err.code, message: err.message });
    }
    if (err instanceof ConflictError) {
      return reply.code(409).send({ error: err.code, message: err.message });
    }
    console.error('[http] Unhandled error:', err);
    return reply.code(500).send({
      error: 'internal_error',
      message: 'Внутренняя ошибка сервера. Сохранённая переписка не потеряна.',
    });
  });

  app.get('/api/health', async () => ({
    ok: true,
    timestamp: new Date().toISOString(),
  }));

  app.get('/api/state', async (req) => {
    const parsed = StateQuerySchema.safeParse(req.query ?? {});
    const refreshNews =
      parsed.success && (parsed.data.refreshNews === '1' || parsed.data.refreshNews === 'true');
    return service.getSnapshot(refreshNews);
  });

  app.post('/api/news/refresh', async () => {
    const snapshot = await service.getSnapshot(true);
    return { news: snapshot.news };
  });

  app.post('/api/messages', async (req, reply) => {
    const parsed = SendMessageRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError('Проверьте текст сообщения (от 1 до 3000 символов).');
    }
    const result = await service.sendMessage(parsed.data);
    return reply.code(200).send(result);
  });

  app.post('/api/messages/retry', async (req, reply) => {
    const parsed = RetryMessageRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError('Некорректный идентификатор сообщения для повтора.');
    }
    const result = await service.retryMessage(parsed.data);
    return reply.code(200).send(result);
  });

  app.post('/api/storylines/advance', async (req, reply) => {
    const parsed = AdvanceDaySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new BadRequestError('Некорректные параметры развития истории.');
    }
    const result = await service.advanceDay(parsed.data.storylineId);
    return reply.code(200).send(result);
  });

  app.post('/api/feedback', async (req, reply) => {
    const parsed = SubmitFeedbackRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError('Некорректный сигнал обратной связи.');
    }
    const snapshot = await service.submitFeedback(parsed.data.messageId, parsed.data.signal);
    return reply.code(200).send({ snapshot });
  });

  app.patch('/api/adaptation', async (req, reply) => {
    const parsed = UpdateAdaptationRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError('Некорректные параметры адаптации.');
    }
    const snapshot = await service.updateAdaptation(parsed.data);
    return reply.code(200).send({ snapshot });
  });

  app.post('/api/adaptation/reset', async (_req, reply) => {
    const snapshot = await service.resetAdaptation();
    return reply.code(200).send({ snapshot });
  });

  // Serve built frontend when present, while keeping consistent JSON 404 for /api/* everywhere
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const webDistDir = path.resolve(currentDir, '../../../web/dist');
  const hasWebDist = fs.existsSync(webDistDir);

  if (hasWebDist) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
    });
  }

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) {
      return reply.code(404).send({ error: 'not_found', message: 'API route not found.' });
    }
    if (hasWebDist) {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({ error: 'not_found', message: 'Not found.' });
  });

  return app;
}
