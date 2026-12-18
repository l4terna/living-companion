import type {
  AdaptationEvent,
  AdaptationParameterKey,
  AdaptationParameters,
  AdaptationState,
  FeedbackSignal,
  ParameterBounds,
  TopicKey,
  TopicWeights,
} from '@companion/contracts';
import crypto from 'node:crypto';

export const PARAMETER_BOUNDS: ParameterBounds[] = [
  {
    key: 'initiative',
    labelRu: 'Инициатива в разговоре',
    lowLabelRu: 'Больше слушает',
    highLabelRu: 'Сам поднимает темы',
    min: 0.25,
    max: 0.85,
    defaultValue: 0.6,
    identityGuardRule: 'Даже на минимуме (0.25) Илья остаётся живым собеседником, а не пассивным справочником.',
  },
  {
    key: 'verbosity',
    labelRu: 'Глубина и длина ответов',
    lowLabelRu: 'Компактно',
    highLabelRu: 'Развёрнуто',
    min: 0.25,
    max: 0.8,
    defaultValue: 0.55,
    identityGuardRule: 'Ниже 0.25 ответы потеряют интонацию; выше 0.80 превратятся в монологи.',
  },
  {
    key: 'directness',
    labelRu: 'Прямолинейность в спорах',
    lowLabelRu: 'Мягче',
    highLabelRu: 'Прямее',
    min: 0.35,
    max: 0.85,
    defaultValue: 0.6,
    identityGuardRule: 'Нижняя граница 0.35 защищает характер: Илья не становится угодливым и сохраняет право не соглашаться.',
  },
  {
    key: 'newsInterest',
    labelRu: 'Важность городских новостей',
    lowLabelRu: 'Редко',
    highLabelRu: 'Часто обсуждать',
    min: 0.15,
    max: 0.9,
    defaultValue: 0.5,
    identityGuardRule: 'Ограничено диапазоном 0.15–0.90, чтобы новости дополняли общение, а не подменяли живой диалог.',
  },
  {
    key: 'personalStoriesWeight',
    labelRu: 'Доля личных историй и друзей',
    lowLabelRu: 'Реже делиться',
    highLabelRu: 'Чаще рассказывать',
    min: 0.25,
    max: 0.9,
    defaultValue: 0.65,
    identityGuardRule: 'Минимум 0.25 сохраняет ощущение собственной жизни персонажа между диалогами.',
  },
];

export const DEFAULT_ADAPTATION_PARAMETERS: AdaptationParameters = {
  initiative: 0.6,
  verbosity: 0.55,
  directness: 0.6,
  newsInterest: 0.5,
  personalStoriesWeight: 0.65,
};

export const DEFAULT_TOPIC_WEIGHTS: TopicWeights = {
  music_vinyl: 0.7,
  city_news: 0.5,
  work_projects: 0.55,
  friends_life: 0.65,
  culture_books: 0.6,
};

export const TOPIC_LABELS_RU: Record<TopicKey, string> = {
  music_vinyl: 'Музыка и винил',
  city_news: 'Петербург и новости',
  work_projects: 'Работа и дела',
  friends_life: 'Друзья и отношения',
  culture_books: 'Кино, книги и кофе',
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function clampParameter(key: AdaptationParameterKey, value: number): { value: number; clamped: boolean } {
  const bound = PARAMETER_BOUNDS.find((b) => b.key === key);
  if (!bound) return { value: round2(value), clamped: false };
  const clampedValue = Math.max(bound.min, Math.min(bound.max, value));
  return {
    value: round2(clampedValue),
    clamped: Math.abs(clampedValue - value) > 0.001,
  };
}

export function clampTopicWeight(value: number): { value: number; clamped: boolean } {
  const clampedValue = Math.max(0.1, Math.min(1, value));
  return {
    value: round2(clampedValue),
    clamped: Math.abs(clampedValue - value) > 0.001,
  };
}

export function createDefaultAdaptationState(nowIso: string): AdaptationState {
  return {
    parameters: { ...DEFAULT_ADAPTATION_PARAMETERS },
    topicWeights: { ...DEFAULT_TOPIC_WEIGHTS },
    bounds: PARAMETER_BOUNDS,
    recentEvents: [],
    updatedAt: nowIso,
  };
}

export function applyParameterChanges(
  current: AdaptationState,
  changes: Partial<Record<AdaptationParameterKey, number>>,
  topicChanges: Partial<Record<TopicKey, number>>,
  source: AdaptationEvent['source'],
  signalSummary: string,
  nowIso: string,
): { nextState: AdaptationState; events: AdaptationEvent[] } {
  const nextParams: AdaptationParameters = { ...current.parameters };
  const nextTopics: TopicWeights = { ...current.topicWeights };
  const events: AdaptationEvent[] = [];

  for (const [rawKey, targetValue] of Object.entries(changes)) {
    if (typeof targetValue !== 'number') continue;
    const key = rawKey as AdaptationParameterKey;
    const prev = nextParams[key];
    const { value, clamped } = clampParameter(key, targetValue);
    if (Math.abs(value - prev) < 0.005 && !clamped) continue;
    nextParams[key] = value;
    events.push({
      id: `adapt-${crypto.randomUUID().slice(0, 8)}`,
      source,
      signalSummary,
      parameter: key,
      previousValue: prev,
      nextValue: value,
      clamped,
      createdAt: nowIso,
    });
  }

  for (const [rawKey, targetValue] of Object.entries(topicChanges)) {
    if (typeof targetValue !== 'number') continue;
    const key = rawKey as TopicKey;
    const prev = nextTopics[key];
    const { value, clamped } = clampTopicWeight(targetValue);
    if (Math.abs(value - prev) < 0.005 && !clamped) continue;
    nextTopics[key] = value;
    events.push({
      id: `adapt-${crypto.randomUUID().slice(0, 8)}`,
      source,
      signalSummary,
      parameter: `topic:${key}`,
      previousValue: prev,
      nextValue: value,
      clamped,
      createdAt: nowIso,
    });
  }

  return {
    nextState: {
      ...current,
      parameters: nextParams,
      topicWeights: nextTopics,
      recentEvents: [...events, ...current.recentEvents].slice(0, 30),
      updatedAt: events.length > 0 ? nowIso : current.updatedAt,
    },
    events,
  };
}

/**
 * Extracts subtle style & topic adaptation signals directly from conversation text.
 */
export function detectConversationAdaptationSignals(
  text: string,
  current: AdaptationState,
  attachedNews: boolean,
  nowIso: string,
): { nextState: AdaptationState; events: AdaptationEvent[] } {
  const normalized = text.toLowerCase();
  const paramTargets: Partial<Record<AdaptationParameterKey, number>> = {};
  const topicTargets: Partial<Record<TopicKey, number>> = {};
  const reasons: string[] = [];

  if (/(покороче|короче|кратко|без воды|в двух словах|сжато)/u.test(normalized)) {
    paramTargets.verbosity = current.parameters.verbosity - 0.14;
    reasons.push('запрос на более краткие ответы');
  } else if (/(подробнее|развернут|развёрнут|расскажи больше|детальнее)/u.test(normalized)) {
    paramTargets.verbosity = current.parameters.verbosity + 0.14;
    reasons.push('запрос на более развёрнутые ответы');
  }

  if (/(меньше вопросов|не расспрашивай|просто послушай|не перебивай)/u.test(normalized)) {
    paramTargets.initiative = current.parameters.initiative - 0.15;
    reasons.push('запрос снизить инициативу');
  } else if (/(расскажи о себе|что у тебя нового|предложи тему|сам расскажи|как дела у)/u.test(normalized)) {
    paramTargets.initiative = current.parameters.initiative + 0.1;
    paramTargets.personalStoriesWeight = current.parameters.personalStoriesWeight + 0.1;
    reasons.push('интерес к инициативе и личным историям');
  }

  if (/(мягче|помягче|не спорь|поделикатнее)/u.test(normalized)) {
    paramTargets.directness = current.parameters.directness - 0.12;
    reasons.push('запрос на более мягкую подачу (в пределах характера)');
  } else if (/(прямо говори|без прикрас|честно и жестко|честно и жёстко|не сглаживай)/u.test(normalized)) {
    paramTargets.directness = current.parameters.directness + 0.12;
    reasons.push('запрос на большую прямоту');
  }

  if (attachedNews || /(новост|петербург|питер|в городе|в стране)/u.test(normalized)) {
    paramTargets.newsInterest = current.parameters.newsInterest + 0.08;
    topicTargets.city_news = current.topicWeights.city_news + 0.1;
    reasons.push('обсуждение реальных новостей города');
  }

  if (/(винил|пластинк|музык|джаз|звук|альбом|проигрывател)/u.test(normalized)) {
    topicTargets.music_vinyl = current.topicWeights.music_vinyl + 0.08;
    reasons.push('интерес к музыке и винилу');
  }

  if (/(тимур|аня|лера|друг|друзья|подруг)/u.test(normalized)) {
    topicTargets.friends_life = current.topicWeights.friends_life + 0.08;
    paramTargets.personalStoriesWeight =
      (paramTargets.personalStoriesWeight ?? current.parameters.personalStoriesWeight) + 0.06;
    reasons.push('интерес к историям о друзьях');
  }

  if (/(работ|проект|код|дизайн|учеб|учёб|дедлайн|команд)/u.test(normalized)) {
    topicTargets.work_projects = current.topicWeights.work_projects + 0.08;
    reasons.push('разговор о работе и проектах');
  }

  if (/(кино|фильм|книг|кофе|кофейн|театр)/u.test(normalized)) {
    topicTargets.culture_books = current.topicWeights.culture_books + 0.08;
    reasons.push('интерес к кино, книгам или кофе');
  }

  if (reasons.length === 0) {
    return { nextState: current, events: [] };
  }

  return applyParameterChanges(
    current,
    paramTargets,
    topicTargets,
    'conversation_signal',
    `Сигнал из диалога: ${reasons.join(', ')}`,
    nowIso,
  );
}

export function applyFeedbackSignal(
  current: AdaptationState,
  signal: FeedbackSignal,
  nowIso: string,
): { nextState: AdaptationState; events: AdaptationEvent[] } {
  switch (signal) {
    case 'shorter':
      return applyParameterChanges(
        current,
        { verbosity: current.parameters.verbosity - 0.15 },
        {},
        'message_feedback',
        'Обратная связь на ответ: «Короче»',
        nowIso,
      );
    case 'deeper':
      return applyParameterChanges(
        current,
        { verbosity: current.parameters.verbosity + 0.15 },
        {},
        'message_feedback',
        'Обратная связь на ответ: «Глубже»',
        nowIso,
      );
    case 'less_initiative':
      return applyParameterChanges(
        current,
        { initiative: current.parameters.initiative - 0.15 },
        {},
        'message_feedback',
        'Обратная связь на ответ: «Меньше инициативы»',
        nowIso,
      );
    case 'more_initiative':
      return applyParameterChanges(
        current,
        { initiative: current.parameters.initiative + 0.15 },
        {},
        'message_feedback',
        'Обратная связь на ответ: «Больше инициативы»',
        nowIso,
      );
    case 'more_stories':
      return applyParameterChanges(
        current,
        { personalStoriesWeight: current.parameters.personalStoriesWeight + 0.15 },
        { friends_life: current.topicWeights.friends_life + 0.08 },
        'message_feedback',
        'Обратная связь на ответ: «Больше личных историй»',
        nowIso,
      );
    case 'more_news':
      return applyParameterChanges(
        current,
        { newsInterest: current.parameters.newsInterest + 0.15 },
        { city_news: current.topicWeights.city_news + 0.1 },
        'message_feedback',
        'Обратная связь на ответ: «Больше новостей города»',
        nowIso,
      );
    case 'gentler':
      return applyParameterChanges(
        current,
        { directness: current.parameters.directness - 0.15 },
        {},
        'message_feedback',
        'Обратная связь на ответ: «Помягче» (ядро характера сохранено)',
        nowIso,
      );
    case 'more_direct':
      return applyParameterChanges(
        current,
        { directness: current.parameters.directness + 0.15 },
        {},
        'message_feedback',
        'Обратная связь на ответ: «Прямее»',
        nowIso,
      );
    case 'like':
      return applyParameterChanges(
        current,
        { initiative: current.parameters.initiative + 0.04 },
        {},
        'message_feedback',
        'Положительная реакция на стиль ответа',
        nowIso,
      );
  }
}
