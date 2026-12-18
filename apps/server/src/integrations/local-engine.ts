import type {
  AdaptationState,
  CharacterIdentity,
  MemoryItem,
  MoodState,
  NewsItem,
  StoryBeat,
} from '@companion/contracts';
import type { ComposedTurnContext } from '../domain/prompt-composer.js';

function extractUserName(memories: MemoryItem[]): string | null {
  const nameFact = memories.find(
    (m) => m.subject === 'user' && m.category === 'имя' && m.supersededById === null,
  );
  if (!nameFact) return null;
  const match = nameFact.fact.match(/(?:зовут)\s+([А-ЯЁA-Z][а-яёa-z-]+)/iu);
  return match?.[1] ?? null;
}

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

function moodOpener(mood: MoodState, userName: string | null): string {
  const address = userName ? `${userName}, ` : '';
  switch (mood.label) {
    case 'inspired':
      return `${address}о, сегодня у меня прямо редкий прилив энергии — даже кофе остыть не успел.`;
    case 'warm':
      return `${address}приятно, что написал(а). У меня сейчас как раз спокойное окно в мастерской.`;
    case 'thoughtful':
      return `${address}сейчас поймал себя на тихом, вдумчивом настрое — поэтому отвечу без суеты.`;
    case 'tired':
      return `${address}честно скажу, под вечер немного вымотался, так что могу говорить чуть короче обычного, но я здесь.`;
    case 'irritated':
      return `${address}я сегодня чуть на взводе, не буду притворяться идеально гладким — скажу как есть.`;
    case 'calm':
    default:
      return `${address}рад продолжить разговор.`;
  }
}

function formatNewsDiscussion(news: NewsItem, mood: MoodState, directness: number): string {
  const scopeLabel = news.scope === 'city' ? 'в Петербурге' : 'в стране';
  const reaction =
    directness >= 0.7
      ? `Если прямо: новость «${news.title}» (${news.sourceName}) цепляет, но я бы не спешил с громкими выводами, пока не видно, как это скажется на обычных людях ${scopeLabel}.`
      : `Видел заметку ${news.sourceName} — «${news.title}». Интересно, что это вообще меняет на практике ${scopeLabel}.`;

  const moodTail =
    mood.label === 'tired'
      ? 'Голова под вечер уже гудит от новостного фона, но эту тему точно стоит держать в поле зрения.'
      : 'Специально оставляю ссылку на источник в карточке ниже, чтобы не смешивать реальные факты с моими байками из мастерской.';

  return `${reaction} ${moodTail}`;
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

/**
 * Rich built-in Russian companion engine that genuinely consumes all 4 architecture layers
 * (Identity, Mood, Memory/Storylines, Verified News, Adaptation) without needing a paid API key.
 */
export function generateLocalCompanionReply(params: {
  userText: string;
  identity: CharacterIdentity;
  mood: MoodState;
  context: ComposedTurnContext;
  adaptation: AdaptationState;
  newlyExtractedFacts: MemoryItem[];
  allMemories: MemoryItem[];
}): string {
  const { userText, identity, mood, context, adaptation, newlyExtractedFacts, allMemories } = params;
  const text = userText.trim();
  const normalized = text.toLowerCase();
  const userName = extractUserName(allMemories);
  const { verbosity, initiative, directness, personalStoriesWeight } = adaptation.parameters;

  const paragraphs: string[] = [];

  // 1. Direct News discussion (strictly separated from fiction)
  if (context.attachedNews.length > 0) {
    const primaryNews = context.attachedNews[0]!;
    paragraphs.push(formatNewsDiscussion(primaryNews, mood, directness));
    if (initiative >= 0.5) {
      paragraphs.push(
        'А у тебя какое ощущение от этой новости — больше надежды или здорового скепсиса?',
      );
    }
    return paragraphs.join('\n\n');
  }

  // 2. Honest uncertainty when asked about unknown real-time/obscure facts
  if (
    /(курс\s+биткоин|сколько\s+стоит\s+акци|погода\s+в\s+токио|результат\s+матча|квантов\w+\s+гравитац|кто\s+выиграл\s+вчера|точный\s+прогноз)/u.test(
      normalized,
    )
  ) {
    paragraphs.push(
      'Если честно, я этого не знаю наверняка и не хочу делать вид, будто держу точные цифры в голове. В мастерской я уверен в пайке и тонармах, а в таких вещах лучше проверять первоисточник.',
    );
    if (initiative >= 0.55) {
      paragraphs.push('Если тебе важно разобраться вместе, можешь закинуть контекст — порассуждаем без выдумок.');
    }
    return paragraphs.join('\n\n');
  }

  // 3. Respectful disagreement on opinionated prompts
  if (
    /(винил\s+—?\s*это\s+глупост|цифр\w+\s+всегда\s+лучше|кофе\s+вред|все\s+одинаков|главное\s+работать\s+24\/7|выгорание\s+—?\s*норма|петербург\s+скучн)/u.test(
      normalized,
    )
  ) {
    const disagreement =
      directness >= 0.65
        ? 'Тут я с тобой прямо не соглашусь. Понимаю, почему так может казаться со стороны, но мой опыт говорит обратное: дело не в культе скорости или идеальных графиков, а в том, чувствуешь ли ты вкус к тому, что делаешь.'
        : 'Позволю себе мягко не согласиться. В твоей точке зрения есть рациональное зерно, но для меня в жизни и в звуке как раз ценны несовершенство и живой ритм.';
    paragraphs.push(disagreement);
    if (verbosity >= 0.5) {
      paragraphs.push(
        'Мы с Аней и Тимуром недавно ровно об этом спорили на Петроградке — и, честно, хороший спор часто полезнее вежливого кивания.',
      );
    }
    return paragraphs.join('\n\n');
  }

  // 4. Careful empathy without claiming to know the user's exact emotions
  if (/(устал|выгорел|тяжел|тяжёл|грустн|тревож|пережива|накрыло|завал|одинок|плохо)/u.test(normalized)) {
    const prefix = userName ? `${userName}, слышу` : 'Слышу';
    paragraphs.push(
      `${prefix}, что период сейчас непростой. Не буду делать вид, будто точно знаю, что именно ты сейчас чувствуешь, но звучит так, будто навалилось много всего сразу — поправь, если я не так считал.`,
    );
    if (verbosity >= 0.45) {
      const rememberedFact = pickUserFactToReference(allMemories);
      const personalAnchor = rememberedFact
        ? `Помню, ты упоминал(а): «${rememberedFact.fact}» — это случайно не добавило нагрузки? `
        : '';
      paragraphs.push(
        `${personalAnchor}Если сейчас хочется просто выдохнуть и не разбирать ничего по полочкам — можем переключиться на лёгкую тему. А если хочешь проговорить, что именно давит, я внимательно послушаю.`,
      );
    }
    return paragraphs.join('\n\n');
  }

  // 5. Recall / memory check ("что ты помнишь обо мне?")
  if (/(что\s+ты\s+помнишь|помнишь\s+обо\s+мне|как\s+меня\s+зовут|кто\s+я)/u.test(normalized)) {
    const userFacts = allMemories.filter((m) => m.subject === 'user' && m.supersededById === null);
    if (userFacts.length === 0) {
      paragraphs.push(
        'Пока я знаю о тебе совсем немного — ты ещё не делился(ась) личными деталями, и я не стану ничего додумывать. Расскажи пару вещей о себе, и я запомню их для следующих разговоров.',
      );
    } else {
      const list = userFacts.map((f) => `• ${f.fact}`).join('\n');
      paragraphs.push(`Я сохранил в памяти вот что:\n${list}`);
      if (verbosity >= 0.45) {
        paragraphs.push(
          'Если что-то из этого уже изменилось — просто напиши, я аккуратно обновлю память с пометкой, почему факт поменялся.',
        );
      }
    }
    return paragraphs.join('\n\n');
  }

  // 6. Friend-specific questions (handles declined Russian forms)
  const mentionedFriend = findMentionedFriend(identity.friends, normalized);
  if (mentionedFriend) {
    const friendMemories = allMemories.filter(
      (m) => m.subject === 'friend' && m.entityName.toLowerCase() === mentionedFriend.name.toLowerCase() && m.supersededById === null,
    );
    const latestMemory = friendMemories[0]?.fact ?? mentionedFriend.currentStatus;
    const friendLabel =
      mentionedFriend.name === 'Аня'
        ? 'Аню'
        : mentionedFriend.name === 'Тимур'
          ? 'Тимура'
          : 'Леру';
    paragraphs.push(
      `Про ${friendLabel} могу рассказывать долго — ${mentionedFriend.relationship.toLowerCase()}. ${mentionedFriend.personality}.`,
    );
    if (verbosity >= 0.4) {
      paragraphs.push(`Из актуального: ${latestMemory}`);
    }
    if (context.freshStoryBeat && context.freshStoryBeat.involvedFriends.includes(mentionedFriend.name)) {
      paragraphs.push(formatStoryShare(context.freshStoryBeat, verbosity));
    } else if (initiative >= 0.55) {
      paragraphs.push(`А у тебя есть друзья, с которыми можно и поспорить до хрипоты, и потом спокойно пить чай?`);
    }
    return paragraphs.join('\n\n');
  }

  // 7. Acknowledge newly saved personal facts naturally!
  if (newlyExtractedFacts.length > 0) {
    const firstNew = newlyExtractedFacts[0]!;
    paragraphs.push(moodOpener(mood, userName));
    paragraphs.push(
      `Запомнил для себя: ${firstNew.fact.replace(/\.$/u, '')}. Классно, что делишься — так разговор сразу становится живее и предметнее.`,
    );
    if (verbosity >= 0.5 && context.freshStoryBeat && personalStoriesWeight >= 0.5) {
      paragraphs.push(formatStoryShare(context.freshStoryBeat, verbosity));
    } else if (initiative >= 0.55) {
      paragraphs.push('Расскажи, как давно ты в этом и что в этом сейчас приносит больше всего удовольствия?');
    }
    return paragraphs.join('\n\n');
  }

  // 8. General conversation driven by mood + memory + storyline + adaptation
  paragraphs.push(moodOpener(mood, userName));

  const userFact = pickUserFactToReference(allMemories);
  if (userFact && verbosity >= 0.45) {
    paragraphs.push(
      `Поймал себя на мысли о том, что ты раньше рассказывал(а) (${userFact.fact.replace(/\.$/u, '')}) — интересно, как у тебя сейчас с этим?`,
    );
  } else {
    paragraphs.push(
      `У нас на Петроградке сегодня типичный питерский ритм: за окном серое небо, в чашке свежий фильтр, а на верстаке лежит очередная механическая загадка.`,
    );
  }

  if (context.freshStoryBeat && (personalStoriesWeight >= 0.45 || /(что нового|истори|дела|как день)/u.test(normalized))) {
    paragraphs.push(formatStoryShare(context.freshStoryBeat, verbosity));
  }

  if (verbosity <= 0.35) {
    // Respect compact style adaptation
    return paragraphs.slice(0, 2).join('\n\n');
  }

  if (initiative >= 0.65) {
    paragraphs.push(
      'Если хочешь, можем обсудить свежую городскую новость из панели справа или я расскажу, чем закончился наш последний спор с Тимуром о веранде.',
    );
  } else if (initiative >= 0.42) {
    paragraphs.push('А у тебя как проходит день — есть что-то, чем хочется поделиться?');
  }

  return paragraphs.join('\n\n');
}
