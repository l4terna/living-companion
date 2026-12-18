import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig, PROJECT_ROOT } from '../config.js';
import { CompanionStore } from '../db/store.js';
import { buildHttpApp } from '../http/app.js';
import {
  extractResponsesOutputText,
  LlmClient,
  LlmServiceError,
  type EngineInfo,
  type LlmGateway,
  type LlmMessage,
} from '../integrations/llm-client.js';
import { decodeXmlEntities, NewsService, parseRssItems } from '../integrations/news-service.js';
import { CompanionService } from '../services/companion-service.js';
import {
  combineTurnDrafts,
  extractMemoriesDeterministically,
} from './memory-extractor.js';
import { analyzeUserMessageMoodImpact } from './mood-engine.js';

function createTestHarness(dbPath = ':memory:', customLlm?: LlmGateway) {
  const config = loadConfig({
    DATABASE_PATH: dbPath,
    LLM_MODE: 'local',
    NEWS_OFFLINE_ONLY: 'true',
  });
  const store = new CompanionStore(config.resolvedDatabasePath);
  const llmClient: LlmGateway = customLlm ?? new LlmClient(config);
  const newsService = new NewsService(config, store);
  const service = new CompanionService(store, llmClient, newsService);
  return { config, store, service, newsService };
}

describe('Living Companion — architecture, domain & resilience invariants', () => {
  it('extracts and persists user memories across restarts, explains updates, and avoids false positives', async () => {
    // Regression guards for word boundaries & negations
    expect(extractMemoriesDeterministically('Классная история — Москва красивая.')).toHaveLength(0);
    expect(extractMemoriesDeterministically('Эта песня из Петербурга мне знакома.')).toHaveLength(0);
    expect(extractMemoriesDeterministically('Я совсем не люблю шумные вечеринки.')).toHaveLength(0);

    // Parallel deterministic + LLM drafts must never self-supersede on the same turn
    const det = extractMemoriesDeterministically('Я живу в Москве.');
    const llm = [{ subject: 'user' as const, entityName: 'Вы', category: 'город', fact: 'Живёт в Москве.', importance: 4 }];
    expect(combineTurnDrafts(det, llm)).toHaveLength(1);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'companion-test-'));
    const dbFile = path.join(tmpDir, 'test.sqlite');

    const first = createTestHarness(dbFile);
    await first.service.sendMessage({
      content: 'Привет! Меня зовут Артём, я живу в Казани, работаю продуктовым дизайнером и люблю джаз.',
    });
    first.store.close();

    // Simulate returning later after server restart
    const second = createTestHarness(dbFile);
    const recall = await second.service.sendMessage({
      content: 'Что ты помнишь обо мне?',
    });

    expect(recall.assistantMessage.content).toContain('Артём');
    expect(recall.assistantMessage.content).toContain('Казани');
    expect(recall.assistantMessage.provenance?.usedMemoryIds.length).toBeGreaterThan(0);

    // Update city across turns — old fact is superseded with explanation
    const updated = await second.service.sendMessage({
      content: 'Кстати, я переехал в Новосибирск.',
    });
    const cityMemories = updated.snapshot.memories.filter(
      (m) => m.subject === 'user' && m.category === 'город',
    );
    expect(cityMemories.length).toBe(2);
    expect(cityMemories.some((m) => m.supersededById !== null && m.explanation !== null)).toBe(true);
    expect(cityMemories.some((m) => m.supersededById === null && m.fact.includes('Новосибирск'))).toBe(
      true,
    );

    second.store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('handles mixed-sentiment mood priority, avoids short-stem false matches, and syncs friend statuses with storylines', async () => {
    // Mixed sentence must trigger empathy, NOT joy from "спасибо"
    const mixed = analyzeUserMessageMoodImpact('Спасибо, что выслушал, я сегодня очень устал.');
    expect(mixed.valenceDelta).toBeLessThan(0);

    // Short stems "рад"/"ура" must NOT false-match inside "Петроградка" or "архитектура"
    const neutral = analyzeUserMessageMoodImpact('Архитектура и культура мне любопытны.');
    expect(neutral.valenceDelta).toBe(2);

    const { store, service } = createTestHarness();
    // Advance Timur's veranda arc all the way to resolution (stages 1 and 2)
    await service.advanceDay('story-timur-veranda');
    const resolved = await service.advanceDay('story-timur-veranda');
    const timur = resolved.snapshot.identity.friends.find((f) => f.name === 'Тимур');
    expect(timur?.currentStatus).toContain('пробный месяц');
    expect(resolved.snapshot.moodHistory[0]?.causeType).toBe('life_event');

    // Low initiative suppresses unsolicited proactive chat messages while still advancing the storyline
    await service.updateAdaptation({ parameters: { initiative: 0.25 } });
    const quietAdvance = await service.advanceDay('story-micro-seiki');
    expect(quietAdvance.advancedBeatTitle).toBeTruthy();
    expect(quietAdvance.proactiveMessage).toBeNull();

    store.close();
  });

  it('persists user message on real LLM outage, never double-mutates on retry, and makes retry strictly idempotent', async () => {
    let callCount = 0;
    const flakyGateway: LlmGateway = {
      isExternalEnabled: () => true,
      getEngineInfo: (): EngineInfo => ({
        mode: 'openai_compatible',
        modelLabel: 'mock-llm',
        externalKeyConfigured: true,
      }),
      async completeChat(_messages: LlmMessage[]): Promise<string> {
        callCount += 1;
        if (callCount === 1) {
          throw new LlmServiceError('Upstream 503', 'upstream_http', true);
        }
        return 'Привет! Про Тимура и «Сквозняк» могу рассказать подробнее.';
      },
      async completeJson(): Promise<unknown> {
        return { facts: [] };
      },
    };

    const { store, service } = createTestHarness(':memory:', flakyGateway);
    const app = await buildHttpApp({ service });
    const before = await service.getSnapshot();
    const initialMoodEventsCount = before.moodHistory.length;

    // 1. First attempt hits real 503 inside LLM gateway
    const failRes = await app.inject({
      method: 'POST',
      url: '/api/messages',
      payload: { content: 'Расскажи про Тимура, я очень рад слышать про его кофейню!' },
    });
    expect(failRes.statusCode).toBe(503);
    const failBody = failRes.json() as {
      persistedUserMessageId: string;
      snapshot: { moodHistory: unknown[]; messages: Array<{ id: string }> };
    };
    expect(failBody.persistedUserMessageId).toBeTruthy();
    expect(
      failBody.snapshot.messages.some((m) => m.id === failBody.persistedUserMessageId),
    ).toBe(true);
    // Crucial: mood was NOT mutated before the failed LLM call!
    expect(failBody.snapshot.moodHistory.length).toBe(initialMoodEventsCount);

    // 2. Retry succeeds and commits mood/reply atomically ONCE
    const retryRes = await app.inject({
      method: 'POST',
      url: '/api/messages/retry',
      payload: { userMessageId: failBody.persistedUserMessageId },
    });
    expect(retryRes.statusCode).toBe(200);
    const retryBody = retryRes.json() as {
      assistantMessage: { id: string; content: string };
      snapshot: { moodHistory: unknown[]; messages: unknown[] };
    };
    expect(retryBody.assistantMessage.content).toContain('Тимур');
    expect(retryBody.snapshot.moodHistory.length).toBe(initialMoodEventsCount + 1);
    const messageCountAfterSuccess = retryBody.snapshot.messages.length;

    // 3. Repeating retry on an already-replied message is strictly idempotent (no 2nd LLM call or duplicate reply)
    const duplicateRetry = await app.inject({
      method: 'POST',
      url: '/api/messages/retry',
      payload: { userMessageId: failBody.persistedUserMessageId },
    });
    expect(duplicateRetry.statusCode).toBe(200);
    const dupBody = duplicateRetry.json() as {
      assistantMessage: { id: string };
      snapshot: { messages: unknown[]; moodHistory: unknown[] };
    };
    expect(dupBody.assistantMessage.id).toBe(retryBody.assistantMessage.id);
    expect(dupBody.snapshot.messages.length).toBe(messageCountAfterSuccess);
    expect(dupBody.snapshot.moodHistory.length).toBe(initialMoodEventsCount + 1);
    expect(callCount).toBe(2);

    await app.close();
    store.close();
  });

  it('enforces bounded adaptation, idempotent feedback, reset, and clean HTTP status codes', async () => {
    const { store, service } = createTestHarness();
    const app = await buildHttpApp({ service });

    // Bounds clamp directness >= 0.35 and initiative <= 0.85
    const clamped = await service.updateAdaptation({
      parameters: { directness: 0.0, initiative: 1.0 },
      reason: 'Проверка границ адаптации',
    });
    expect(clamped.adaptation.parameters.directness).toBe(0.35);
    expect(clamped.adaptation.parameters.initiative).toBe(0.85);
    expect(clamped.adaptation.recentEvents.some((e) => e.clamped)).toBe(true);

    // Duplicate feedback on same assistant message is a strict no-op
    const welcomeId = clamped.messages[0]!.id;
    const fb1 = await service.submitFeedback(welcomeId, 'shorter');
    const verbosityAfterFirst = fb1.adaptation.parameters.verbosity;
    const fb2 = await service.submitFeedback(welcomeId, 'shorter');
    expect(fb2.adaptation.parameters.verbosity).toBe(verbosityAfterFirst);

    // Feedback on a user message returns 400 (not 200 or 404)
    const sent = await service.sendMessage({ content: 'Привет!' });
    const badFb = await app.inject({
      method: 'POST',
      url: '/api/feedback',
      payload: { messageId: sent.userMessage.id, signal: 'like' },
    });
    expect(badFb.statusCode).toBe(400);

    // Unknown message returns 404; unknown API route returns JSON 404
    const missingFb = await app.inject({
      method: 'POST',
      url: '/api/feedback',
      payload: { messageId: 'does-not-exist', signal: 'like' },
    });
    expect(missingFb.statusCode).toBe(404);

    const missingRoute = await app.inject({ method: 'GET', url: '/api/nonexistent' });
    expect(missingRoute.statusCode).toBe(404);

    // Reset restores defaults
    const afterReset = await service.resetAdaptation();
    expect(afterReset.adaptation.parameters.directness).toBe(0.6);
    expect(afterReset.adaptation.parameters.verbosity).toBe(0.55);
    expect(afterReset.adaptation.recentEvents[0]?.source).toBe('reset');

    await app.close();
    store.close();
  });

  it('handles RSS parsing safely, deduplicates identical URLs, and never marks sample fallback as verified or cached_rss', async () => {
    // Safe decoding of out-of-range numeric entities and escaped HTML tags
    expect(decodeXmlEntities('&lt;a href=&quot;x&quot;&gt;Текст&lt;/a&gt; &#999999999; &#124;')).toBe(
      'Текст |',
    );

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <title><![CDATA[В Петербурге открыли выставку винила]]></title>
          <link>https://example.org/spb-vinyl</link>
          <description><![CDATA[Экспозиция посвящена истории проигрывателей.]]></description>
          <pubDate>Thu, 18 Dec 2026 08:00:00 GMT</pubDate>
        </item>
        <item>
          <title><![CDATA[Опасная ссылка]]></title>
          <link>javascript:alert(1)</link>
          <description><![CDATA[Должна быть отброшена.]]></description>
        </item>
      </channel></rss>`;

    const parsed = parseRssItems(
      xml,
      { name: 'Тест СПб', url: 'https://example.org/rss', scope: 'city' },
      new Date().toISOString(),
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.verified).toBe(true);

    // Duplicate URL across two sources with different titles must NOT throw PK error in replaceNews
    const config = loadConfig({ DATABASE_PATH: ':memory:', LLM_MODE: 'local', NEWS_OFFLINE_ONLY: 'false' });
    const store = new CompanionStore(':memory:');
    let callIdx = 0;
    const dupFetcher: typeof fetch = async () => {
      callIdx += 1;
      const body = `<rss><channel><item>
        <title>Заголовок вариант ${callIdx}</title>
        <link>https://example.org/same-article</link>
        <description>Описание новости для проверки дедупликации по URL.</description>
      </item></channel></rss>`;
      return new Response(body, { status: 200 });
    };
    const newsSvc = new NewsService(config, store, dupFetcher);
    const liveSnap = await newsSvc.getSnapshot(true);
    expect(liveSnap.origin).toBe('live_rss');
    expect(liveSnap.items).toHaveLength(1);
    expect(liveSnap.items[0]?.verified).toBe(true);

    // Offline fallback must have verified: false and NEVER be promoted to cached_rss on refresh failure
    const offlineStore = new CompanionStore(':memory:');
    const failingFetcher: typeof fetch = async () => {
      throw new Error('offline');
    };
    const offlineNewsSvc = new NewsService(config, offlineStore, failingFetcher);
    const snap1 = await offlineNewsSvc.getSnapshot(true);
    expect(snap1.origin).toBe('sample_fallback');
    expect(snap1.items.every((i) => i.verified === false)).toBe(true);

    const snap2 = await offlineNewsSvc.getSnapshot(true);
    expect(snap2.origin).toBe('sample_fallback');
    expect(snap2.items.every((i) => i.verified === false)).toBe(true);

    store.close();
    offlineStore.close();
  });

  it('validates config invariants and LlmClient Responses/ChatCompletions parsing', async () => {
    // Relative DATABASE_PATH is anchored to repository root regardless of cwd
    const cfg = loadConfig({ DATABASE_PATH: './data/companion.sqlite', LLM_MODE: 'local' });
    expect(cfg.resolvedDatabasePath).toBe(path.resolve(PROJECT_ROOT, './data/companion.sqlite'));

    // LLM_MODE=openai without API key must fail fast
    expect(() => loadConfig({ LLM_MODE: 'openai', LLM_API_KEY: '' })).toThrow();

    // Responses API output extractor
    expect(
      extractResponsesOutputText({
        output: [{ content: [{ type: 'output_text', text: 'Привет с Петроградки!' }] }],
      }),
    ).toBe('Привет с Петроградки!');

    // Malformed JSON is classified as invalid_response (never network)
    const apiCfg = loadConfig({
      LLM_MODE: 'openai',
      LLM_API_KEY: 'test-key',
      LLM_PROTOCOL: 'responses',
    });
    const badJsonClient = new LlmClient(apiCfg, async () => new Response('not-json', { status: 200 }));
    await expect(
      badJsonClient.completeChat([{ role: 'user', content: 'hi' }]),
    ).rejects.toMatchObject({ code: 'invalid_response' });
  });
});
