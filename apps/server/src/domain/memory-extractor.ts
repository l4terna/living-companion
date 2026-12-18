import {
  MemoryExtractionResultSchema,
  type MemoryItem,
  type MemorySubject,
} from '@companion/contracts';
import crypto from 'node:crypto';
import type { LlmClient } from '../integrations/llm-client.js';

export interface MemoryFactDraft {
  subject: MemorySubject;
  entityName: string;
  category: string;
  fact: string;
  importance: number;
}

const MEMORY_EXTRACTION_PROMPT = `Ты извлекаешь устойчивые важные факты из сообщения собеседника в диалоге с персонажем Ильёй.
Верни строго валидный JSON без пояснений:
{"facts": [{"subject": "user"|"character"|"friend", "entityName": string, "category": string, "fact": string, "importance": 1..5}]}
Правила:
- Для фактов о собеседнике используй subject: "user", entityName: "Вы", короткий естественный факт на русском (например: "Зовут Саша.", "Живёт в Москве.", "Работает архитектором.", "Любит джаз.").
- Извлекай только явно сказанные факты (имя, город, занятие, хобби, питомцы, планы, важные события, предпочтения).
- Не выдумывай ничего и не записывай сиюминутные приветствия ("привет", "как дела").
- Если фактов нет, верни {"facts": []}.`;

/**
 * Deterministic Russian fact extractor — guarantees reliable memory capture
 * even in offline/no-API-key mode (inspired by ainet's structured memory seam).
 */
export function extractMemoriesDeterministically(text: string): MemoryFactDraft[] {
  const cleaned = text.trim();
  if (cleaned.length < 4) return [];

  const facts: MemoryFactDraft[] = [];

  // Name (case-insensitive prefix, capitalized proper name)
  const nameMatch = cleaned.match(
    /(?:[Мм]еня\s+зовут\s+|[Яя]\s+—\s*|[Яя]\s*-\s*|[Мм]о[её]\s+имя\s+)([А-ЯЁA-Z][а-яёa-z-]{1,24})/u,
  );
  if (nameMatch?.[1]) {
    facts.push({
      subject: 'user',
      entityName: 'Вы',
      category: 'имя',
      fact: `Зовут ${nameMatch[1]}.`,
      importance: 5,
    });
  }

  // City / Location
  const cityMatch = cleaned.match(
    /(?:[Жж]иву\s+в|[Яя]\s+из|[Пп]ереехал(?:а)?\s+в|[Нн]ахожусь\s+в)\s+([А-ЯЁA-Z][а-яёa-z-]{2,30}(?:\s+[А-ЯЁA-Z][а-яёa-z-]{2,20})?)/u,
  );
  if (cityMatch?.[1]) {
    facts.push({
      subject: 'user',
      entityName: 'Вы',
      category: 'город',
      fact: `Живёт в: ${cityMatch[1].replace(/[.,!?;:]+$/u, '')}.`,
      importance: 4,
    });
  }

  // Profession / Work / Study (stop at comma, clause conjunctions like "и люблю", or sentence end)
  const workMatch = cleaned.match(
    /(?:работаю|учусь\s+на|занимаюсь|моя\s+профессия\s*[-—]?\s*)\s*([^.,!?\n]{3,60})/iu,
  );
  if (workMatch?.[1]) {
    const val = workMatch[1]
      .replace(/\s+и\s+(?:люблю|обожаю|живу|увлекаюсь|слушаю|планирую).*$/iu, '')
      .trim()
      .replace(/[.,;]+$/u, '');
    if (val.length >= 3) {
      facts.push({
        subject: 'user',
        entityName: 'Вы',
        category: 'занятие',
        fact: `Занимается: ${val}.`,
        importance: 4,
      });
    }
  }

  // Likes / Hobbies
  const likeMatch = cleaned.match(
    /(?:люблю|обожаю|увлекаюсь|нравится|слушаю)\s+([^.!?\n]{3,75})/iu,
  );
  if (likeMatch?.[1]) {
    const val = likeMatch[1].trim().replace(/[.,;]+$/u, '');
    if (val.length >= 3 && !/^(тебя|это|когда|если)$/iu.test(val)) {
      facts.push({
        subject: 'user',
        entityName: 'Вы',
        category: 'интересы',
        fact: `Нравится: ${val}.`,
        importance: 3,
      });
    }
  }

  // Pets
  const petMatch = cleaned.match(
    /(?:у\s+меня\s+(?:есть\s+)?(?:кот|кошка|собака|пёс|пес|попугай|щенок)[^.!?\n]{0,50})/iu,
  );
  if (petMatch?.[0]) {
    facts.push({
      subject: 'user',
      entityName: 'Пользователь',
      category: 'питомец',
      fact: `${petMatch[0].trim().replace(/[.,;]+$/u, '')}.`,
      importance: 3,
    });
  }

  // Plans / Upcoming events
  const planMatch = cleaned.match(
    /(?:завтра|на\s+выходных|в\s+этом\s+месяце|скоро|планирую|готовлюсь\s+к)\s+([^.!?\n]{4,80})/iu,
  );
  if (planMatch?.[0]) {
    facts.push({
      subject: 'user',
      entityName: 'Пользователь',
      category: 'планы',
      fact: `План пользователя: ${planMatch[0].trim().replace(/[.,;]+$/u, '')}.`,
      importance: 4,
    });
  }

  return facts.slice(0, 5);
}

/**
 * Structured memory extractor: tries live LLM JSON extraction when configured,
 * and always falls back to deterministic extraction so facts are never lost.
 */
export async function extractMemoriesFromMessage(
  text: string,
  llmClient: LlmClient | null,
): Promise<MemoryFactDraft[]> {
  const deterministic = extractMemoriesDeterministically(text);

  if (!llmClient || !llmClient.isExternalEnabled()) {
    return deterministic;
  }

  try {
    const raw = await llmClient.completeJson(MEMORY_EXTRACTION_PROMPT, text);
    const parsed = MemoryExtractionResultSchema.safeParse(raw);
    if (parsed.success && parsed.data.facts.length > 0) {
      return parsed.data.facts;
    }
  } catch {
    // Graceful fallback to deterministic extraction; never fail the user turn because of memory extraction.
  }

  return deterministic;
}

export interface MemoryMergePlan {
  toInsert: MemoryItem[];
  supersededUpdates: Array<{ oldId: string; supersededById: string; explanation: string }>;
}

/**
 * Deduplicates and handles updates cleanly (e.g., if user changes city or name,
 * the old fact is marked superseded with an explicit explanation rather than silently contradicting).
 */
export function planMemoryMerge(
  existing: MemoryItem[],
  drafts: MemoryFactDraft[],
  sourceMessageId: string | null,
  provenance: MemoryItem['provenance'],
  nowIso: string,
): MemoryMergePlan {
  const active = existing.filter((m) => m.supersededById === null);
  const toInsert: MemoryItem[] = [];
  const supersededUpdates: Array<{ oldId: string; supersededById: string; explanation: string }> = [];

  const exclusiveCategories = new Set(['имя', 'город', 'занятие', 'работа']);

  for (const draft of drafts) {
    const normalizedFact = draft.fact.trim().toLowerCase();
    const duplicate = active.find(
      (m) =>
        m.subject === draft.subject &&
        m.entityName.toLowerCase() === draft.entityName.toLowerCase() &&
        m.fact.trim().toLowerCase() === normalizedFact,
    );
    if (duplicate) continue;

    const newId = `mem-${crypto.randomUUID().slice(0, 8)}`;

    let explanation: string | null = null;
    if (draft.subject === 'user' && exclusiveCategories.has(draft.category)) {
      const priorSameCategory = active.find(
        (m) => m.subject === 'user' && m.category === draft.category,
      );
      if (priorSameCategory) {
        explanation = `Обновлено по новому сообщению пользователя (ранее: «${priorSameCategory.fact}»).`;
        supersededUpdates.push({
          oldId: priorSameCategory.id,
          supersededById: newId,
          explanation,
        });
      }
    }

    const item: MemoryItem = {
      id: newId,
      subject: draft.subject,
      entityName: draft.entityName,
      category: draft.category,
      fact: draft.fact.trim(),
      importance: draft.importance,
      provenance,
      sourceMessageId,
      supersededById: null,
      explanation,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    toInsert.push(item);
    active.push(item);
  }

  return { toInsert, supersededUpdates };
}
