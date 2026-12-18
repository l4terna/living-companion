import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { CompanionStore } from '../db/store.js';
import { buildHttpApp } from '../http/app.js';
import { LlmClient } from '../integrations/llm-client.js';
import { NewsService, parseRssItems } from '../integrations/news-service.js';
import { CompanionService } from '../services/companion-service.js';

function createTestHarness(dbPath = ':memory:') {
  const config = loadConfig({
    DATABASE_PATH: dbPath,
    LLM_MODE: 'local',
    NEWS_OFFLINE_ONLY: 'true',
  });
  const store = new CompanionStore(config.resolvedDatabasePath);
  const llmClient = new LlmClient(config);
  const newsService = new NewsService(config, store);
  const service = new CompanionService(store, llmClient, newsService);
  return { config, store, service };
}

describe('Living Companion core requirements', () => {
  it('extracts and persists user memories across restarts and explains updates', async () => {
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

    // Update city — old fact must be marked superseded with explanation rather than silently contradicting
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

  it('tracks mood shifts caused by conversation and life events, and exposes cause log', async () => {
    const { store, service } = createTestHarness();
    const initial = await service.getSnapshot();
    const initialValence = initial.mood.valence;

    await service.sendMessage({
      content: 'Меня сегодня всё бесит, полная чушь и раздражение на работе.',
    });
    const afterNegative = await service.getSnapshot();
    expect(afterNegative.mood.valence).toBeLessThan(initialValence);
    expect(afterNegative.moodHistory[0]?.causeType).toBe('user_message');

    // Advance day: triggers a storyline beat that shifts mood with explicit cause
    const advanced = await service.advanceDay('story-micro-seiki');
    expect(advanced.advancedBeatTitle).toBeTruthy();
    expect(advanced.proactiveMessage?.epistemicTag).toBe('fictional_life');
    expect(advanced.snapshot.moodHistory[0]?.causeType).toBe('life_event');
    expect(advanced.snapshot.dayNumber).toBe(2);

    store.close();
  });

  it('keeps adaptation strictly bounded by identity guards and supports clean reset', async () => {
    const { store, service } = createTestHarness();

    // Try pushing directness to 0 — Identity Guard must clamp it to >= 0.35
    const clamped = await service.updateAdaptation({
      parameters: { directness: 0.0, initiative: 1.0 },
      reason: 'Проверка жёстких границ адаптации',
    });

    expect(clamped.adaptation.parameters.directness).toBe(0.35);
    expect(clamped.adaptation.parameters.initiative).toBe(0.85);
    expect(clamped.adaptation.recentEvents.some((e) => e.clamped)).toBe(true);

    // Feedback adjusts verbosity and records event
    const lastMsg = clamped.messages[clamped.messages.length - 1]!;
    const afterFeedback = await service.submitFeedback(lastMsg.id, 'shorter');
    expect(afterFeedback.adaptation.parameters.verbosity).toBeLessThan(0.55);

    // Reset restores exact defaults
    const afterReset = await service.resetAdaptation();
    expect(afterReset.adaptation.parameters.directness).toBe(0.6);
    expect(afterReset.adaptation.parameters.verbosity).toBe(0.55);
    expect(afterReset.adaptation.recentEvents[0]?.source).toBe('reset');

    store.close();
  });

  it('preserves conversation history on external service failure and recovers on retry', async () => {
    const { config, store, service } = createTestHarness();
    const app = await buildHttpApp({ config, service });

    const failRes = await app.inject({
      method: 'POST',
      url: '/api/messages',
      payload: {
        content: 'Расскажи про Тимура и его кофейню.',
        simulateFailure: true,
      },
    });

    expect(failRes.statusCode).toBe(503);
    const failBody = failRes.json() as {
      error: string;
      persistedUserMessageId: string;
      snapshot: { messages: Array<{ id: string; content: string }> };
    };
    expect(failBody.error).toBe('simulated_failure');
    expect(failBody.persistedUserMessageId).toBeTruthy();
    expect(
      failBody.snapshot.messages.some((m) => m.id === failBody.persistedUserMessageId),
    ).toBe(true);

    const retryRes = await app.inject({
      method: 'POST',
      url: '/api/messages/retry',
      payload: {
        userMessageId: failBody.persistedUserMessageId,
      },
    });
    expect(retryRes.statusCode).toBe(200);
    const retryBody = retryRes.json() as { assistantMessage: { content: string } };
    expect(retryBody.assistantMessage.content).toContain('Тимур');

    await app.close();
    store.close();
  });

  it('parses real RSS XML cleanly and separates verified news from fictional stories', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <title><![CDATA[В Петербурге открыли новую выставку винила]]></title>
          <link>https://example.org/spb-vinyl</link>
          <description><![CDATA[Экспозиция посвящена истории советских и японских проигрывателей.]]></description>
          <pubDate>Thu, 18 Dec 2026 08:00:00 GMT</pubDate>
        </item>
      </channel></rss>`;

    const items = parseRssItems(
      xml,
      { name: 'Тест СПб', url: 'https://example.org/rss', scope: 'city' },
      new Date().toISOString(),
    );
    expect(items).toHaveLength(1);
    expect(items[0]?.verified).toBe(true);
    expect(items[0]?.origin).toBe('live_rss');

    const { store, service } = createTestHarness();
    const snap = await service.getSnapshot();
    const firstNews = snap.news.items[0]!;
    const reply = await service.sendMessage({
      content: 'Что думаешь об этой новости?',
      newsId: firstNews.id,
    });
    expect(reply.assistantMessage.epistemicTag).toBe('verified_news');
    expect(reply.assistantMessage.attachedNews[0]?.url).toBe(firstNews.url);

    store.close();
  });
});
