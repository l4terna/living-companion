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
import type { AppConfig } from '../config.js';
import { LlmServiceError } from '../integrations/llm-client.js';
import type { CompanionService } from '../services/companion-service.js';

const AdvanceDaySchema = z.object({
  storylineId: z.string().min(1).optional(),
});

export async function buildHttpApp(params: {
  config: AppConfig;
  service: CompanionService;
}): Promise<FastifyInstance> {
  const { service } = params;
  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  app.get('/api/health', async () => ({
    ok: true,
    timestamp: new Date().toISOString(),
  }));

  app.get('/api/state', async (req) => {
    const query = req.query as { refreshNews?: string };
    return service.getSnapshot(query.refreshNews === '1' || query.refreshNews === 'true');
  });

  app.post('/api/news/refresh', async () => {
    const snapshot = await service.getSnapshot(true);
    return { news: snapshot.news };
  });

  app.post('/api/messages', async (req, reply) => {
    const parsed = SendMessageRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'validation_error',
        message: 'Проверьте текст сообщения (от 1 до 3000 символов).',
      });
    }

    try {
      const result = await service.sendMessage(parsed.data);
      return reply.code(200).send(result);
    } catch (err) {
      if (err instanceof LlmServiceError) {
        const snapshot = await service.getSnapshot(false);
        const lastUserMessage = [...snapshot.messages].reverse().find((m) => m.role === 'user');
        return reply.code(503).send({
          error: err.code,
          message: err.message,
          retryable: err.retryable,
          persistedUserMessageId: lastUserMessage?.id ?? null,
          snapshot,
        });
      }
      return reply.code(500).send({
        error: 'internal_error',
        message: 'Внутренняя ошибка сервера. Сохранённая переписка не потеряна.',
      });
    }
  });

  app.post('/api/messages/retry', async (req, reply) => {
    const parsed = RetryMessageRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'validation_error',
        message: 'Некорректный идентификатор сообщения для повтора.',
      });
    }

    try {
      const result = await service.retryMessage(parsed.data);
      return reply.code(200).send(result);
    } catch (err) {
      if (err instanceof LlmServiceError) {
        const snapshot = await service.getSnapshot(false);
        return reply.code(503).send({
          error: err.code,
          message: err.message,
          retryable: err.retryable,
          persistedUserMessageId: parsed.data.userMessageId,
          snapshot,
        });
      }
      return reply.code(404).send({
        error: 'not_found',
        message: err instanceof Error ? err.message : 'Сообщение не найдено.',
      });
    }
  });

  app.post('/api/storylines/advance', async (req, reply) => {
    const parsed = AdvanceDaySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'validation_error',
        message: 'Некорректные параметры развития истории.',
      });
    }
    const result = await service.advanceDay(parsed.data.storylineId);
    return reply.code(200).send(result);
  });

  app.post('/api/feedback', async (req, reply) => {
    const parsed = SubmitFeedbackRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'validation_error',
        message: 'Некорректный сигнал обратной связи.',
      });
    }
    try {
      const snapshot = await service.submitFeedback(parsed.data.messageId, parsed.data.signal);
      return reply.code(200).send({ snapshot });
    } catch (err) {
      return reply.code(404).send({
        error: 'not_found',
        message: err instanceof Error ? err.message : 'Сообщение не найдено.',
      });
    }
  });

  app.patch('/api/adaptation', async (req, reply) => {
    const parsed = UpdateAdaptationRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'validation_error',
        message: 'Некорректные параметры адаптации.',
      });
    }
    const snapshot = await service.updateAdaptation(parsed.data);
    return reply.code(200).send({ snapshot });
  });

  app.post('/api/adaptation/reset', async (_req, reply) => {
    const snapshot = await service.resetAdaptation();
    return reply.code(200).send({ snapshot });
  });

  // Serve built frontend when present
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const webDistDir = path.resolve(currentDir, '../../../web/dist');
  if (fs.existsSync(webDistDir)) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'not_found', message: 'API route not found.' });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
