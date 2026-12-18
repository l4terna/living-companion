import type { MoodCauseType, MoodEvent, MoodLabel, MoodState } from '@companion/contracts';
import crypto from 'node:crypto';

export interface MoodMeta {
  labelRu: string;
  summary: string;
  influenceOnReplies: string;
}

export const MOOD_META: Record<MoodLabel, MoodMeta> = {
  inspired: {
    labelRu: 'Воодушевлён',
    summary: 'Подъём и живой интерес к деталям — хочется делиться находками и задавать смелые вопросы.',
    influenceOnReplies: 'Отвечает живее, чаще подкидывает идеи и охотнее делится свежими историями из мастерской.',
  },
  warm: {
    labelRu: 'Тёплое спокойствие',
    summary: 'Хороший контакт, мягкий ритм и доверительное расположение.',
    influenceOnReplies: 'Говорит мягко и внимательно, с лёгкой самоиронией и бережной поддержкой.',
  },
  calm: {
    labelRu: 'Собранный',
    summary: 'Ровный рабочий настрой без лишней суеты.',
    influenceOnReplies: 'Держит ясную, спокойную интонацию, рассуждает взвешенно и по делу.',
  },
  thoughtful: {
    labelRu: 'Задумчивый',
    summary: 'Внутреннее осмысление: меньше болтовни, больше внимания к нюансам.',
    influenceOnReplies: 'Отвечает чуть тише и глубже, чаще задаёт уточняющие вопросы вместо быстрых советов.',
  },
  tired: {
    labelRu: 'Вымотан',
    summary: 'После плотного дня или мелкого форс-мажора сил меньше, чем обычно.',
    influenceOnReplies: 'Пишет чуть лаконичнее, честно признаётся в усталости, но сохраняет уважительность и тепло.',
  },
  irritated: {
    labelRu: 'На взводе',
    summary: 'Что-то задело или пошло наперекосяк — терпения меньше, прямоты больше.',
    influenceOnReplies: 'Отвечает суше и прямолинейнее, не сглаживает углы, но не переходит на грубость.',
  },
};

export function clampValence(v: number): number {
  return Math.max(-100, Math.min(100, Math.round(v)));
}

export function clampEnergy(e: number): number {
  return Math.max(0, Math.min(100, Math.round(e)));
}

export function resolveMoodLabel(valence: number, energy: number): MoodLabel {
  if (valence >= 35 && energy >= 60) return 'inspired';
  if (valence >= 15 && energy >= 35) return 'warm';
  if (valence <= -25 && energy >= 45) return 'irritated';
  if (energy <= 32) return 'tired';
  if (valence <= -8) return 'thoughtful';
  return 'calm';
}

export function buildMoodState(valence: number, energy: number, updatedAt: string): MoodState {
  const safeValence = clampValence(valence);
  const safeEnergy = clampEnergy(energy);
  const label = resolveMoodLabel(safeValence, safeEnergy);
  const meta = MOOD_META[label];
  return {
    label,
    labelRu: meta.labelRu,
    valence: safeValence,
    energy: safeEnergy,
    summary: meta.summary,
    influenceOnReplies: meta.influenceOnReplies,
    updatedAt,
  };
}

export function applyMoodShift(
  current: MoodState,
  input: {
    causeType: MoodCauseType;
    causeTitle: string;
    causeDetail: string;
    valenceDelta: number;
    energyDelta: number;
    nowIso: string;
  },
): { nextMood: MoodState; event: MoodEvent } {
  const nextValence = clampValence(current.valence + input.valenceDelta);
  const nextEnergy = clampEnergy(current.energy + input.energyDelta);
  const nextMood = buildMoodState(nextValence, nextEnergy, input.nowIso);

  const event: MoodEvent = {
    id: `mood-${crypto.randomUUID().slice(0, 8)}`,
    causeType: input.causeType,
    causeTitle: input.causeTitle,
    causeDetail: input.causeDetail,
    previousLabel: current.label,
    nextLabel: nextMood.label,
    valenceDelta: nextValence - current.valence,
    energyDelta: nextEnergy - current.energy,
    valenceAfter: nextValence,
    energyAfter: nextEnergy,
    createdAt: input.nowIso,
  };

  return { nextMood, event };
}

export interface MessageMoodSignal {
  valenceDelta: number;
  energyDelta: number;
  causeTitle: string;
  causeDetail: string;
}

/**
 * Deterministic emotional-context detector for incoming user messages.
 * Keeps mood transitions explainable and reproducible even without external LLM calls.
 */
export function analyzeUserMessageMoodImpact(text: string): MessageMoodSignal | null {
  const normalized = text.toLowerCase();

  if (/(спасибо|круто|классн|обожа|рад|ура|отлично|здорово|получилось|выиграл|сдал|крутая история)/u.test(normalized)) {
    return {
      valenceDelta: 12,
      energyDelta: 8,
      causeTitle: 'Тёплый и воодушевляющий тон разговора',
      causeDetail: 'Собеседник поделился хорошей новостью или тёплой реакцией — это подняло настроение и энергию.',
    };
  }

  if (/(устал|выгорел|тяжел|тяжёл|плохо|грустн|тревож|страшн|пережива|одинок|сорвал|накрыло|завал)/u.test(normalized)) {
    return {
      valenceDelta: -8,
      energyDelta: -6,
      causeTitle: 'Эмпатический отклик на непростой разговор',
      causeDetail: 'Собеседник упомянул усталость или тревогу — Илья переключился в более тихий, вдумчивый режим.',
    };
  }

  if (/(бесит|дурак|бред|ерунда|достал|ненавиж|раздраж|глупост|отстань|чушь)/u.test(normalized)) {
    return {
      valenceDelta: -18,
      energyDelta: 10,
      causeTitle: 'Резкая или конфликтная реплика',
      causeDetail: 'Резкий тон задел Илью: он стал сдержаннее и прямолинейнее, но без грубости.',
    };
  }

  if (/(винил|пластинк|музык|джаз|кино|кофе|петербург|питер|мастерск|тимур|аня|лера)/u.test(normalized)) {
    return {
      valenceDelta: 8,
      energyDelta: 6,
      causeTitle: 'Разговор зацепил близкую тему',
      causeDetail: 'Тема пересеклась с интересами Ильи или его друзьями — появился дополнительный энтузиазм.',
    };
  }

  if (/(новост|произош|случилось в городе|повестк)/u.test(normalized)) {
    return {
      valenceDelta: -2,
      energyDelta: 4,
      causeTitle: 'Обсуждение городских новостей',
      causeDetail: 'Переход к реальным новостям собрал внимание и слегка приглушил беззаботность.',
    };
  }

  return {
    valenceDelta: 2,
    energyDelta: 1,
    causeTitle: 'Живой диалог',
    causeDetail: 'Спокойное продолжение беседы слегка выровняло настроение.',
  };
}
