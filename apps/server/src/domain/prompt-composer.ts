import {
  TOPIC_LABELS_RU,
  type AdaptationState,
  type CharacterIdentity,
  type ChatMessage,
  type ContentEpistemicTag,
  type MemoryItem,
  type MoodState,
  type NewsItem,
  type ReplyProvenance,
  type StoryBeat,
  type Storyline,
} from '@companion/contracts';

export interface ComposedTurnContext {
  systemPrompt: string;
  selectedMemories: MemoryItem[];
  freshStoryBeat: StoryBeat | null;
  activeStorylineTitle: string | null;
  attachedNews: NewsItem[];
  appliedTraits: string[];
  epistemicTag: ContentEpistemicTag;
}

export function selectRelevantMemories(
  memories: MemoryItem[],
  userText: string,
  limit = 8,
): MemoryItem[] {
  const active = memories.filter((m) => m.supersededById === null);
  const words = userText
    .toLowerCase()
    .split(/[^а-яёa-z0-9]+/iu)
    .filter((w) => w.length >= 3);

  const scored = active.map((m) => {
    const haystack = `${m.entityName} ${m.category} ${m.fact}`.toLowerCase();
    let score = m.importance * 3;
    if (m.subject === 'user') score += 6;
    for (const w of words) {
      if (haystack.includes(w)) score += 5;
    }
    return { item: m, score };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.item);
}

export function pickUnsharedStoryBeat(
  storylines: Storyline[],
  adaptation: AdaptationState,
  userText: string,
): { beat: StoryBeat; storylineTitle: string } | null {
  const normalized = userText.toLowerCase();
  const explicitlyAsked =
    /(как дела|что нового|расскажи о себе|как там|тимур|ан[яюеией]|лер[ауеыой]|мастерск|проигрывател|веранд|киноклуб|истори)/u.test(
      normalized,
    );

  if (
    !explicitlyAsked &&
    adaptation.parameters.personalStoriesWeight < 0.45 &&
    adaptation.parameters.initiative < 0.5
  ) {
    return null;
  }

  for (const line of storylines) {
    const latest = line.beats[line.beats.length - 1];
    if (latest && !latest.sharedInChat) {
      if (explicitlyAsked) return { beat: latest, storylineTitle: line.title };
      if (latest.stageIndex > 0 || adaptation.parameters.initiative >= 0.55) {
        return { beat: latest, storylineTitle: line.title };
      }
    }
  }
  return null;
}

function selectAppliedTraits(
  identity: CharacterIdentity,
  userText: string,
  attachedNews: NewsItem[],
): string[] {
  const normalized = userText.toLowerCase();
  const traits: string[] = [identity.stableTraits[0]!];

  if (/(устал|выгорел|тяжел|тяжёл|грустн|тревож|пережива|накрыло|завал|плохо)/u.test(normalized)) {
    traits.push(identity.stableTraits[3]!);
  }
  if (/(курс|сколько стоит|прогноз|квантов|кто выиграл|точно знаешь|\?)/u.test(normalized) || attachedNews.length > 0) {
    traits.push(identity.stableTraits[2]!);
  }
  if (/(всегда лучше|глупост|бред|спор|не прав|чушь|переоцен|24\/7|скучн)/u.test(normalized)) {
    traits.push(identity.stableTraits[1]!);
  }
  if (traits.length < 2) {
    traits.push(identity.stableTraits[1]!);
  }
  if (traits.length < 3 && /(винил|пластинк|кофе|мастерск|звук|кино|архитектур)/u.test(normalized)) {
    traits.push(identity.stableTraits[4]!);
  }
  return [...new Set(traits)].slice(0, 3);
}

export function composeTurnContext(params: {
  identity: CharacterIdentity;
  mood: MoodState;
  memories: MemoryItem[];
  storylines: Storyline[];
  adaptation: AdaptationState;
  userText: string;
  attachedNews: NewsItem[];
  dayNumber: number;
}): ComposedTurnContext {
  const { identity, mood, memories, storylines, adaptation, userText, attachedNews, dayNumber } =
    params;

  const selectedMemories = selectRelevantMemories(memories, userText, 8);
  // Keep verified news discussions strictly separated from fictional personal storylines
  const pickedStory =
    attachedNews.length > 0 ? null : pickUnsharedStoryBeat(storylines, adaptation, userText);

  const appliedTraits = selectAppliedTraits(identity, userText, attachedNews);
  const epistemicTag: ContentEpistemicTag =
    attachedNews.length > 0
      ? 'verified_news'
      : pickedStory !== null
        ? 'fictional_life'
        : 'conversation';

  const topTopics = Object.entries(adaptation.topicWeights)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(
      ([key, weight]) =>
        `${TOPIC_LABELS_RU[key as keyof typeof TOPIC_LABELS_RU]} (${Math.round(weight * 100)}%)`,
    )
    .join(', ');

  const friendsSummary = identity.friends
    .map((f) => `- ${f.name} (${f.role}): ${f.relationship}. Сейчас: ${f.currentStatus}`)
    .join('\n');

  const memoriesBlock =
    selectedMemories.length > 0
      ? selectedMemories.map((m) => `- [${m.subject}/${m.entityName}] ${m.fact}`).join('\n')
      : '- Пока нет сохранённых личных фактов о пользователе.';

  const newsBlock =
    attachedNews.length > 0
      ? attachedNews
          .map((n) => {
            const label = n.verified
              ? `ПРОВЕРЯЕМАЯ НОВОСТЬ (${n.sourceName}, ${n.publishedAt.slice(0, 10)})`
              : `ДЕМО-ПРИМЕР НОВОСТИ (${n.sourceName}, офлайн-резерв, не живая лента)`;
            return `- ${label}: «${n.title}». ${n.summary} (Источник: ${n.url})`;
          })
          .join('\n')
      : '- В этом сообщении нет прикреплённых реальных новостей.';

  const storyBlock = pickedStory
    ? `Актуальное вымышленное событие из жизни Ильи (День ${pickedStory.beat.dayNumber}, ветка «${pickedStory.storylineTitle}»): ${pickedStory.beat.title}. ${pickedStory.beat.summary}`
    : 'Новых нерассказанных событий в сюжетных ветках сейчас нет.';

  const systemPrompt = [
    `Ты — ${identity.fullName}, ${identity.age} лет. Живёшь в городе ${identity.city} (${identity.district}), ${identity.country}.`,
    `Профессия: ${identity.occupation}.`,
    `Биография: ${identity.biography}`,
    '',
    '=== СЛОЙ 1: УСТОЙЧИВАЯ ЛИЧНОСТЬ (не стирается адаптацией) ===',
    ...identity.stableTraits.map((t) => `- ${t}`),
    'Привычки:',
    ...identity.habits.map((h) => `- ${h}`),
    'Друзья:',
    friendsSummary,
    'Жёсткие границы общения:',
    ...identity.communicationBoundaries.map((b) => `- ${b}`),
    '- Никогда не утверждай, что точно знаешь чувства собеседника; формулируй бережно («похоже...», «звучит так, будто...», «поправь, если я ошибаюсь»).',
    '- Чётко отделяй свои вымышленные личные истории от проверяемых новостей с источниками. Не придумывай реальные новости.',
    '- Если чего-то не знаешь наверняка — скажи об этом честно и прямо.',
    '- Если позиция собеседника расходится с твоим опытом — можешь вежливо не согласиться.',
    '',
    `=== СЛОЙ 2: ТЕКУЩЕЕ НАСТРОЕНИЕ (День ${dayNumber}) ===`,
    `Состояние: ${mood.labelRu} (валентность ${mood.valence}, энергия ${mood.energy}).`,
    `Суть: ${mood.summary}`,
    `Влияние на ответ: ${mood.influenceOnReplies}`,
    '',
    '=== СЛОЙ 3: ПАМЯТЬ И СОБСТВЕННЫЕ ИСТОРИИ ===',
    memoriesBlock,
    storyBlock,
    '',
    '=== СЛОЙ 4: НОВОСТИ ===',
    newsBlock,
    '',
    '=== СЛОЙ 5: АДАПТАЦИЯ ПОДАЧИ (в границах личности) ===',
    `- Инициатива: ${adaptation.parameters.initiative} (0.25..0.85)`,
    `- Длина/глубина: ${adaptation.parameters.verbosity} (0.25..0.80)`,
    `- Прямолинейность: ${adaptation.parameters.directness} (0.35..0.85)`,
    `- Интерес к новостям: ${adaptation.parameters.newsInterest} (0.15..0.90)`,
    `- Личные истории: ${adaptation.parameters.personalStoriesWeight} (0.25..0.90)`,
    `- Приоритетные темы: ${topTopics}`,
    '',
    'Отвечай на русском языке, естественно, от первого лица, без канцелярита и без клише AI-ассистента.',
  ].join('\n');

  return {
    systemPrompt,
    selectedMemories,
    freshStoryBeat: pickedStory?.beat ?? null,
    activeStorylineTitle: pickedStory?.storylineTitle ?? null,
    attachedNews,
    appliedTraits,
    epistemicTag,
  };
}

export function buildReplyProvenance(params: {
  engine: 'openai_compatible' | 'local_companion';
  modelLabel: string;
  mood: MoodState;
  context: ComposedTurnContext;
  adaptation: AdaptationState;
  newMemoriesCount: number;
}): ReplyProvenance {
  const { engine, modelLabel, mood, context, adaptation, newMemoriesCount } = params;
  return {
    engine,
    modelLabel,
    moodAtReply: mood.label,
    moodEffectSummary: `${mood.labelRu}: ${mood.influenceOnReplies}`,
    appliedTraits: context.appliedTraits,
    usedMemoryIds: context.selectedMemories.map((m) => m.id),
    usedMemorySummaries: context.selectedMemories.slice(0, 4).map((m) => m.fact),
    referencedStoryBeatTitle: context.freshStoryBeat?.title ?? null,
    referencedNewsIds: context.attachedNews.map((n) => n.id),
    adaptationSnapshot: { ...adaptation.parameters },
    epistemicTag: context.epistemicTag,
    newMemoriesCount,
  };
}

export function formatRecentHistoryForLlm(
  messages: ChatMessage[],
  limit = 14,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  return messages.slice(-limit).map((m) => ({
    role: m.role,
    content: m.content,
  }));
}
