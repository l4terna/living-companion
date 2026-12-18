import {
  MemoryExtractionResultSchema,
  type MemoryItem,
  type MemorySubject,
} from '@companion/contracts';
import crypto from 'node:crypto';
import type { LlmGateway } from '../integrations/llm-client.js';

export interface MemoryFactDraft {
  subject: MemorySubject;
  entityName: string;
  category: string;
  fact: string;
  importance: number;
}

const MEMORY_EXTRACTION_PROMPT = `Ты извлекаешь устойчивые важные факты из сообщения собеседника в диалоге с персонажем Ильёй.
Верни строго валидный JSON без пояснений:
{"facts": [{"subject": "user"|"character"|"friend", "entityName": string, "category": "имя"|"город"|"занятие"|"интересы"|"питомец"|"планы"|"событие", "fact": string, "importance": 1..5}]}
Правила:
- Для фактов о собеседнике используй subject: "user", entityName: "Вы", короткий естественный факт на русском (например: "Зовут Саша.", "Живёт в Москве.", "Занимается: архитектурой.", "Нравится: джаз.").
- Извлекай только явно сказанные факты (имя, город, занятие, хобби, питомцы, планы, важные события, предпочтения).
- Не выдумывай ничего и не записывай сиюминутные приветствия ("привет", "как дела").
- Если фактов нет, верни {"facts": []}.`;

const EXCLUSIVE_USER_CATEGORIES = new Set(['имя', 'город', 'занятие']);

function normalizeCategory(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === 'работа' || lower === 'профессия' || lower === 'учёба' || lower === 'учеба') {
    return 'занятие';
  }
  return lower;
}

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/[:;.,!?«»"()—-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function capitalizeWord(word: string): string {
  return word.length > 0 ? word[0]!.toUpperCase() + word.slice(1) : word;
}

/**
 * Shared single-source-of-truth helper to read the user's remembered name from active memories.
 */
export function extractUserNameFromMemories(memories: MemoryItem[]): string | null {
  const nameFact = memories.find(
    (m) => m.subject === 'user' && m.category === 'имя' && m.supersededById === null,
  );
  if (!nameFact) return null;
  const match = nameFact.fact.match(/(?:зовут|имя[:\s—-]+)\s*([А-ЯЁA-Zа-яёa-z-]{2,24})/iu);
  return match?.[1] ? capitalizeWord(match[1]) : null;
}

/**
 * Deterministic Russian fact extractor — guarantees reliable memory capture
 * even in offline/no-API-key mode. Anchored to word boundaries and guarded against negations.
 */
export function extractMemoriesDeterministically(text: string): MemoryFactDraft[] {
  const cleaned = text.trim();
  if (cleaned.length < 4) return [];

  const facts: MemoryFactDraft[] = [];

  // Name (word-boundary anchored so "история — Москва" never false-matches)
  const nameMatch = cleaned.match(
    /(?:^|[\s,;.!?])(?:меня\s+зовут\s+|мо[её]\s+имя\s+|я\s+—\s+)([А-ЯЁA-Zа-яёa-z][а-яёa-z-]{1,23})(?=$|[\s,;.!?])/iu,
  );
  if (nameMatch?.[1]) {
    const candidate = nameMatch[1];
    if (!/^(тут|здесь|тоже|очень|просто|из|не|уже)$/iu.test(candidate)) {
      facts.push({
        subject: 'user',
        entityName: 'Вы',
        category: 'имя',
        fact: `Зовут ${capitalizeWord(candidate)}.`,
        importance: 5,
      });
    }
  }

  // City / Location (anchored; avoids matching mid-word like "песня из Петербурга")
  const cityMatch = cleaned.match(
    /(?:^|[\s,;.!?])(?:живу\s+в|переехал(?:а)?\s+в|нахожусь\s+в|я\s+из)\s+([А-ЯЁA-Zа-яёa-z][а-яёa-z-]{2,30}(?:\s+[А-ЯЁA-Z][а-яёa-z-]{2,20})?)(?=$|[\s,;.!?])/iu,
  );
  if (cityMatch?.[1]) {
    const place = cityMatch[1].replace(/[.,!?;:]+$/u, '');
    facts.push({
      subject: 'user',
      entityName: 'Вы',
      category: 'город',
      fact: `Живёт в ${capitalizeWord(place)}.`,
      importance: 4,
    });
  }

  // Profession / Work / Study (stop at comma, clause conjunctions, or sentence end)
  const workMatch = cleaned.match(
    /(?:^|[\s,;.!?])(?:работаю|учусь\s+на|занимаюсь|моя\s+профессия\s*[-—]?\s*)\s*([^.,!?\n]{3,60})/iu,
  );
  if (workMatch?.[1]) {
    const val = workMatch[1]
      .replace(/\s+и\s+(?:люблю|обожаю|живу|увлекаюсь|слушаю|планирую|не\s+люблю).*$/iu, '')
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

  // Likes / Hobbies (explicitly ignores negations like "не люблю ...")
  const likeMatch = cleaned.match(
    /(?:^|[\s,;.!?])(не\s+)?(?:люблю|обожаю|увлекаюсь|нравится|слушаю)\s+([^.,!?\n]{3,70})/iu,
  );
  if (likeMatch?.[2] && !likeMatch[1]) {
    const val = likeMatch[2].trim().replace(/[.,;]+$/u, '');
    if (val.length >= 3 && !/^(тебя|это|когда|если|что|чтобы)$/iu.test(val)) {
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
    /(?:^|[\s,;.!?])(у\s+меня\s+(?:есть\s+)?(?:кот|кошка|собака|пёс|пес|попугай|щенок)[^.!?\n]{0,50})/iu,
  );
  if (petMatch?.[1]) {
    const pet = petMatch[1].trim().replace(/[.,;]+$/u, '');
    facts.push({
      subject: 'user',
      entityName: 'Вы',
      category: 'питомец',
      fact: `${capitalizeWord(pet)}.`,
      importance: 3,
    });
  }

  // Plans / Upcoming events
  const planMatch = cleaned.match(
    /(?:^|[\s,;.!?])((?:завтра|на\s+выходных|в\s+этом\s+месяце|скоро|планирую|готовлюсь\s+к)\s+[^.!?\n]{4,80})/iu,
  );
  if (planMatch?.[1]) {
    const plan = planMatch[1].trim().replace(/[.,;]+$/u, '');
    facts.push({
      subject: 'user',
      entityName: 'Вы',
      category: 'планы',
      fact: `План: ${plan}.`,
      importance: 4,
    });
  }

  return facts.slice(0, 5);
}

/**
 * Calls the external LLM for nuanced structured memory extraction, respecting cancellation.
 * Returns empty array on error or abort so it never fails the user turn.
 */
export async function extractMemoriesWithLlm(
  text: string,
  llmClient: LlmGateway | null,
  signal?: AbortSignal,
): Promise<MemoryFactDraft[]> {
  if (!llmClient || !llmClient.isExternalEnabled()) {
    return [];
  }

  try {
    const raw = await llmClient.completeJson(MEMORY_EXTRACTION_PROMPT, text, signal);
    const parsed = MemoryExtractionResultSchema.safeParse(raw);
    if (parsed.success && parsed.data.facts.length > 0) {
      return parsed.data.facts.map((f) => ({
        ...f,
        entityName: f.subject === 'user' ? 'Вы' : f.entityName.trim(),
        category: normalizeCategory(f.category),
      }));
    }
  } catch {
    // Graceful degradation: deterministic extraction already covers core user facts.
  }

  return [];
}

/**
 * Combines deterministic and LLM drafts from the same turn without letting them duplicate
 * or supersede each other.
 */
export function combineTurnDrafts(
  deterministic: MemoryFactDraft[],
  llmDrafts: MemoryFactDraft[],
): MemoryFactDraft[] {
  const combined = [...deterministic];
  const coveredExclusiveCategories = new Set(
    deterministic
      .filter((d) => d.subject === 'user' && EXCLUSIVE_USER_CATEGORIES.has(d.category))
      .map((d) => d.category),
  );
  const seenNormalized = new Set(
    deterministic.map((d) => `${d.subject}:${normalizeForComparison(d.fact)}`),
  );

  for (const draft of llmDrafts) {
    const cat = normalizeCategory(draft.category);
    // Avoid overwriting/duplicating an exclusive category already cleanly captured for this turn
    if (draft.subject === 'user' && EXCLUSIVE_USER_CATEGORIES.has(cat) && coveredExclusiveCategories.has(cat)) {
      continue;
    }
    const key = `${draft.subject}:${normalizeForComparison(draft.fact)}`;
    if (seenNormalized.has(key)) continue;
    seenNormalized.add(key);
    if (draft.subject === 'user' && EXCLUSIVE_USER_CATEGORIES.has(cat)) {
      coveredExclusiveCategories.add(cat);
    }
    combined.push({ ...draft, category: cat });
  }

  return combined.slice(0, 6);
}

export interface MemoryMergePlan {
  toInsert: MemoryItem[];
  supersededUpdates: Array<{ oldId: string; supersededById: string; explanation: string }>;
}

/**
 * Deduplicates and handles updates cleanly: if a user updates city/name/job across turns,
 * the old fact is marked superseded with an explicit explanation.
 * Never supersedes a memory originating from the same sourceMessageId.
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

  for (const draft of drafts) {
    const category = normalizeCategory(draft.category);
    const normalizedFact = normalizeForComparison(draft.fact);
    const duplicate = active.find(
      (m) =>
        m.subject === draft.subject &&
        normalizeForComparison(m.fact) === normalizedFact,
    );
    if (duplicate) continue;

    const newId = `mem-${crypto.randomUUID()}`;

    let explanation: string | null = null;
    if (draft.subject === 'user' && EXCLUSIVE_USER_CATEGORIES.has(category)) {
      const priorSameCategory = active.find(
        (m) =>
          m.subject === 'user' &&
          normalizeCategory(m.category) === category &&
          (sourceMessageId === null || m.sourceMessageId !== sourceMessageId),
      );
      if (priorSameCategory) {
        explanation = `Обновлено по новому сообщению (ранее: «${priorSameCategory.fact}»).`;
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
      entityName: draft.subject === 'user' ? 'Вы' : draft.entityName.trim(),
      category,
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
