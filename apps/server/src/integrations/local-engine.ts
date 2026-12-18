import {
  TOPIC_LABELS_RU,
  type AdaptationState,
  type CharacterIdentity,
  type MemoryItem,
  type MoodState,
  type NewsItem,
  type StoryBeat,
  type Storyline,
  type TopicKey,
} from '@companion/contracts';
import { extractUserNameFromMemories } from '../domain/memory-extractor.js';
import type { ComposedTurnContext } from '../domain/prompt-composer.js';

function pickUserFactToReference(memories: MemoryItem[], excludeCategory?: string): MemoryItem | null {
  return (
    memories.find(
      (m) =>
        m.subject === 'user' &&
        m.supersededById === null &&
        m.category !== 'имя' &&
        m.category !== excludeCategory,
    ) ?? null
  );
}

function moodPrefix(mood: MoodState): string {
  switch (mood.label) {
    case 'inspired':
      return 'Сегодня у меня редкий прилив энергии, так что отвечу с запалом. ';
    case 'tired':
      return 'Под вечер немного вымотался, поэтому скажу короче обычного. ';
    case 'irritated':
      return 'Я сейчас чуть на взводе, так что отвечу прямо, без сглаживания. ';
    case 'thoughtful':
      return 'Сейчас настроен скорее поразмышлять спокойно, без спешки. ';
    default:
      return '';
  }
}

function moodOpener(mood: MoodState, userName: string | null): string {
  const address = userName ? `${userName}, ` : '';
  switch (mood.label) {
    case 'inspired':
      return `${address}сегодня у меня редкий прилив энергии — даже кофе остыть не успел.`;
    case 'warm':
      return `${address}приятно, что написал(а). У меня сейчас спокойное окно в мастерской.`;
    case 'thoughtful':
      return `${address}поймал себя на тихом, вдумчивом настрое — отвечу без суеты.`;
    case 'tired':
      return `${address}честно скажу, немного вымотался, могу говорить короче обычного, но я здесь.`;
    case 'irritated':
      return `${address}я сейчас немного на взводе, не буду притворяться идеально гладким — скажу как есть.`;
    case 'calm':
    default:
      return `${address}рад продолжить разговор.`;
  }
}

function formatNewsDiscussion(news: NewsItem, mood: MoodState, directness: number): string {
  const scopeLabel = news.scope === 'city' ? 'в Петербурге' : 'в стране';
  const sourceNote = news.verified
    ? `Видел заметку «${news.title}» (${news.sourceName}).`
    : `Смотрю на демо-заметку «${news.title}» (${news.sourceName} — это офлайн-пример, не живая лента).`;

  const angle =
    directness >= 0.7
      ? `Если прямо: тема важная, но я не спешил бы с резкими выводами, пока не понятно, как это реально отразится на повседневной жизни ${scopeLabel}.`
      : `Интересно, как это на практике скажется на жизни ${scopeLabel}.`;

  const moodTail =
    mood.label === 'tired'
      ? 'Устал немного от плотного новостного фона, но эту историю стоит держать в поле зрения.'
      : mood.label === 'irritated'
        ? 'Такие новости лишний раз напоминают, почему важно сверяться с первоисточником.'
        : 'Ссылку на источник оставил в карточке ниже, чтобы реальные факты всегда были отдельно от моих личных историй.';

  return `${sourceNote} ${angle} ${moodTail}`;
}

function formatStoryShare(beat: StoryBeat, verbosity: number): string {
  if (verbosity <= 0.38) {
    return `Из моих новостей: ${beat.title}.`;
  }
  return `Кстати, из моих дел на Петроградке — ${beat.title}: ${beat.summary}`;
}

function findMentionedFriend(
  friends: CharacterIdentity['friends'],
  normalizedText: string,
) {
  const stems: Record<string, RegExp> = {
    Тимур: /(?:^|[^а-яё])тимур[а-яё]*/u,
    Аня: /(?:^|[^а-яё])(?:ан[яюеией]|анн[а-яё]*)(?=$|[^а-яё])/u,
    Лера: /(?:^|[^а-яё])лер[ауеыой]+(?=$|[^а-яё])/u,
  };
  return friends.find((f) => {
    const stem = stems[f.name];
    return stem ? stem.test(normalizedText) : normalizedText.includes(f.name.toLowerCase());
  });
}

function buildTopicDrivenHook(
  adaptation: AdaptationState,
  storylines: Storyline[],
): string {
  const { initiative, newsInterest } = adaptation.parameters;
  if (initiative < 0.42) {
    return 'Если захочешь продолжить — я рядом.';
  }

  const topTopic = (Object.entries(adaptation.topicWeights) as Array<[TopicKey, number]>).sort(
    (a, b) => b[1] - a[1],
  )[0]?.[0];

  if (newsInterest >= 0.7 || topTopic === 'city_news') {
    return 'Если интересно, можем заглянуть во вкладку новостей и обсудить, что сегодня происходит в Петербурге.';
  }

  if (topTopic === 'friends_life') {
    const timurLine = storylines.find((s) => s.id === 'story-timur-veranda');
    if (timurLine && timurLine.currentStage >= 1) {
      return 'Если захочешь, расскажу подробнее, как сейчас развивается история с верандой у Тимура.';
    }
    return 'Как у тебя самого сейчас с друзьями — часто удаётся выбираться просто поговорить без спешки?';
  }

  if (topTopic === 'music_vinyl') {
    return 'Что у тебя сейчас чаще всего играет в наушниках или на колонках?';
  }

  if (topTopic === 'work_projects') {
    return 'Как сейчас двигаются твои дела и проекты — есть что-то, чем доволен(а)?';
  }

  if (topTopic === 'culture_books') {
    return 'Попалось ли за последнее время кино или книга, которые реально зацепили?';
  }

  return `А у тебя как проходит день? Можно затронуть тему «${TOPIC_LABELS_RU[topTopic ?? 'music_vinyl']}» или любую другую.`;
}

/**
 * Built-in Russian companion engine used when no external LLM key is configured.
 * Consumes all layers: Identity, Mood, Memory, Storylines, News, Adaptation (including topicWeights & newsInterest).
 */
export function generateLocalCompanionReply(params: {
  userText: string;
  identity: CharacterIdentity;
  mood: MoodState;
  context: ComposedTurnContext;
  storylines: Storyline[];
  adaptation: AdaptationState;
  newlyExtractedFacts: MemoryItem[];
  allMemories: MemoryItem[];
}): string {
  const {
    userText,
    identity,
    mood,
    context,
    storylines,
    adaptation,
    newlyExtractedFacts,
    allMemories,
  } = params;
  const text = userText.trim();
  const normalized = text.toLowerCase();
  const userName = extractUserNameFromMemories(allMemories);
  const { verbosity, initiative, directness, personalStoriesWeight } = adaptation.parameters;

  const paragraphs: string[] = [];

  // 1. News discussion (strictly separated from fictional personal life)
  if (context.attachedNews.length > 0) {
    const primaryNews = context.attachedNews[0]!;
    paragraphs.push(formatNewsDiscussion(primaryNews, mood, directness));
    if (initiative >= 0.5) {
      paragraphs.push('А как ты смотришь на эту новость — считаешь её важной для себя?');
    }
    return paragraphs.join('\n\n');
  }

  // 2. Honest uncertainty on unknown real-time / specialized facts
  if (
    /(курс\s+(?:биткоин|доллар|евро)|сколько\s+стоит\s+акци|погода\s+в\s+|результат\s+матча|квантов\w+\s+гравитац|кто\s+выиграл|точный\s+прогноз|точное\s+население|сколько\s+сейчас\s+градусов)/u.test(
      normalized,
    )
  ) {
    paragraphs.push(
      `${moodPrefix(mood)}Если честно, я этого не знаю наверняка и не хочу делать вид, будто держу точные цифры в голове. В мастерской я уверен в пайке и тонармах, а в таких вопросах лучше свериться с надёжным источником.`,
    );
    if (initiative >= 0.55 && verbosity >= 0.4) {
      paragraphs.push('Если тебе важно разобрать саму тему вместе — скинь контекст, порассуждаем без выдумок.');
    }
    return paragraphs.join('\n\n');
  }

  // 3. Respectful disagreement on opinionated prompts
  if (
    /(винил\s+—?\s*это\s+глупост|цифр\w+\s+всегда\s+лучше|кофе\s+вред|все\s+одинаков|главное\s+работать\s+24\/7|выгорание\s+—?\s*норма|петербург\s+скучн|книги\s+не\s+нужны|музыка\s+раньше\s+была\s+лучше)/u.test(
      normalized,
    )
  ) {
    const disagreement =
      directness >= 0.65
        ? `${moodPrefix(mood)}Тут я с тобой прямо не соглашусь. Понимаю, почему так может казаться со стороны, но мой опыт говорит обратное: дело не в идеальных цифрах и гонке на износ, а в том, чувствуешь ли ты живой вкус к делу.`
        : `${moodPrefix(mood)}Позволю себе мягко не согласиться. В твоей точке зрения есть рациональное зерно, но для меня и в звуке, и в жизни ценны живые детали и свой ритм.`;
    paragraphs.push(disagreement);
    if (verbosity >= 0.5) {
      paragraphs.push(
        'Мы с Аней и Тимуром не раз спорили ровно на похожие темы — и, честно, живой спор куда полезнее дежурного согласия.',
      );
    }
    return paragraphs.join('\n\n');
  }

  // 4. Careful empathy without claiming to know the user's exact emotions
  if (
    /(?:^|[^а-яё])(устал|выгорел|тяжел|тяжёл|грустн|тревож|пережива|накрыло|завал|одинок|плохо|ужасн)/u.test(
      normalized,
    )
  ) {
    const prefix = userName ? `${userName}, слышу` : 'Слышу';
    paragraphs.push(
      `${prefix}, что период сейчас непростой. Не буду делать вид, будто точно знаю, что именно ты сейчас чувствуешь, но звучит так, будто навалилось много всего сразу — поправь, если я не так считал.`,
    );
    if (verbosity >= 0.45) {
      const rememberedFact = pickUserFactToReference(allMemories);
      const personalAnchor = rememberedFact
        ? `Помню, ты упоминал(а): «${rememberedFact.fact}» — это случайно не добавило нагрузки? `
        : '';
      const moodLine =
        mood.label === 'tired'
          ? 'Сам сегодня подсел по силам, так что хорошо понимаю желание просто притормозить. '
          : '';
      paragraphs.push(
        `${moodLine}${personalAnchor}Если сейчас хочется просто выдохнуть — можем переключиться на лёгкую тему. А если хочешь проговорить, что давит, я внимательно послушаю.`,
      );
    }
    return paragraphs.join('\n\n');
  }

  // 5. Recall / memory check
  if (/(что\s+ты\s+помнишь|помнишь\s+обо\s+мне|как\s+меня\s+зовут|кто\s+я)/u.test(normalized)) {
    const userFacts = allMemories.filter((m) => m.subject === 'user' && m.supersededById === null);
    if (userFacts.length === 0) {
      paragraphs.push(
        `${moodPrefix(mood)}Пока я знаю о тебе совсем немного — ты ещё не делился(ась) личными деталями, и я не стану ничего додумывать. Расскажи пару вещей о себе, и я запомню их для следующих разговоров.`,
      );
    } else {
      const list = userFacts.map((f) => `• ${f.fact}`).join('\n');
      paragraphs.push(`${moodPrefix(mood)}Вот что я сохранил о тебе:\n${list}`);
      if (verbosity >= 0.45) {
        paragraphs.push(
          'Если что-то из этого уже изменилось — просто напиши, я аккуратно обновлю запись с пометкой, почему факт поменялся.',
        );
      }
    }
    return paragraphs.join('\n\n');
  }

  // 6. Friend-specific questions (declined Russian forms)
  const mentionedFriend = findMentionedFriend(identity.friends, normalized);
  if (mentionedFriend) {
    const friendLabel =
      mentionedFriend.name === 'Аня'
        ? 'Аню'
        : mentionedFriend.name === 'Тимур'
          ? 'Тимура'
          : 'Леру';
    paragraphs.push(
      `${moodPrefix(mood)}Про ${friendLabel} могу рассказывать долго — ${mentionedFriend.relationship.toLowerCase()}. ${mentionedFriend.personality}.`,
    );
    if (verbosity >= 0.4) {
      paragraphs.push(`Из актуального: ${mentionedFriend.currentStatus}`);
    }
    if (context.freshStoryBeat && context.freshStoryBeat.involvedFriends.includes(mentionedFriend.name)) {
      paragraphs.push(formatStoryShare(context.freshStoryBeat, verbosity));
    } else if (initiative >= 0.55) {
      paragraphs.push('А у тебя есть друзья, с которыми можно и поспорить до хрипоты, и потом спокойно пить чай?');
    }
    return paragraphs.join('\n\n');
  }

  // 7. Acknowledge newly saved personal facts
  if (newlyExtractedFacts.length > 0) {
    const firstNew = newlyExtractedFacts[0]!;
    paragraphs.push(moodOpener(mood, userName));
    paragraphs.push(
      `Запомнил для себя: ${firstNew.fact.replace(/\.$/u, '')}. Классно, что делишься — так разговор сразу становится живее.`,
    );
    if (verbosity >= 0.5 && context.freshStoryBeat && personalStoriesWeight >= 0.5) {
      paragraphs.push(formatStoryShare(context.freshStoryBeat, verbosity));
    } else if (initiative >= 0.5) {
      paragraphs.push(buildTopicDrivenHook(adaptation, storylines));
    }
    return paragraphs.join('\n\n');
  }

  // 8. General conversation driven by mood + memory + storyline + adaptation (including topicWeights & newsInterest)
  paragraphs.push(moodOpener(mood, userName));

  const userFact = pickUserFactToReference(allMemories);
  if (userFact && verbosity >= 0.45) {
    paragraphs.push(
      `Поймал себя на мысли о том, что ты раньше рассказывал(а) (${userFact.fact.replace(/\.$/u, '')}) — интересно, как у тебя сейчас с этим?`,
    );
  } else {
    paragraphs.push(
      'У нас на Петроградке сегодня типичный питерский ритм: за окном спокойное небо, в чашке свежий фильтр, а на верстаке лежит очередная механическая загадка.',
    );
  }

  if (
    context.freshStoryBeat &&
    (personalStoriesWeight >= 0.45 || /(что нового|истори|дела|как день)/u.test(normalized))
  ) {
    paragraphs.push(formatStoryShare(context.freshStoryBeat, verbosity));
  }

  if (verbosity <= 0.35) {
    return paragraphs.slice(0, 2).join('\n\n');
  }

  paragraphs.push(buildTopicDrivenHook(adaptation, storylines));
  return paragraphs.join('\n\n');
}
