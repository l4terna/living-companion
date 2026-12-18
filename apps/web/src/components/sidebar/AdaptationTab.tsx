import type {
  AdaptationParameterKey,
  AdaptationParameters,
  AdaptationState,
  TopicKey,
  TopicWeights,
  UpdateAdaptationRequest,
} from '@companion/contracts';
import { useEffect, useState } from 'react';
import { GroupedList, SectionHeader } from '../ui/primitives';

const TOPIC_LABELS: Record<TopicKey, string> = {
  music_vinyl: 'Музыка и винил',
  city_news: 'Петербург и новости',
  work_projects: 'Работа и дела',
  friends_life: 'Друзья и отношения',
  culture_books: 'Кино, книги и кофе',
};

const PARAM_NAMES_RU: Record<string, string> = {
  initiative: 'Инициатива',
  verbosity: 'Длина ответов',
  directness: 'Прямолинейность',
  newsInterest: 'Интерес к новостям',
  personalStoriesWeight: 'Личные истории',
  all: 'Все настройки',
  'topic:music_vinyl': 'Музыка и винил',
  'topic:city_news': 'Петербург и новости',
  'topic:work_projects': 'Работа и дела',
  'topic:friends_life': 'Друзья и отношения',
  'topic:culture_books': 'Кино, книги и кофе',
};

export function AdaptationTab({
  adaptation,
  resetting,
  onUpdate,
  onReset,
}: {
  adaptation: AdaptationState;
  resetting: boolean;
  onUpdate: (patch: UpdateAdaptationRequest) => void;
  onReset: () => void;
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [localParams, setLocalParams] = useState<AdaptationParameters>(adaptation.parameters);
  const [localTopics, setLocalTopics] = useState<TopicWeights>(adaptation.topicWeights);

  useEffect(() => {
    setLocalParams(adaptation.parameters);
  }, [adaptation.parameters]);

  useEffect(() => {
    setLocalTopics(adaptation.topicWeights);
  }, [adaptation.topicWeights]);

  const commitParameter = (key: AdaptationParameterKey, labelRu: string, value: number) => {
    if (Math.abs(value - adaptation.parameters[key]) < 0.005) return;
    onUpdate({
      parameters: { [key]: value },
      reason: `${labelRu} изменена на ${Math.round(value * 100)}%`,
    });
  };

  const commitTopic = (key: TopicKey, value: number) => {
    if (Math.abs(value - adaptation.topicWeights[key]) < 0.005) return;
    onUpdate({
      topicWeights: { [key]: value },
      reason: `Интерес к теме «${TOPIC_LABELS[key]}» — ${Math.round(value * 100)}%`,
    });
  };

  return (
    <div className="space-y-5 stagger-children">
      <div>
        <SectionHeader
          title="Манера общения"
          action={
            !confirmReset ? (
              <button
                type="button"
                disabled={resetting}
                onClick={() => setConfirmReset(true)}
                className="text-[12.5px] font-medium text-muted hover:text-danger"
              >
                Сбросить
              </button>
            ) : (
              <span className="flex items-center gap-2 text-[12.5px]">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => {
                    setConfirmReset(false);
                    onReset();
                  }}
                  className="font-semibold text-danger hover:underline"
                >
                  Сбросить всё
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="text-muted hover:text-main"
                >
                  Отмена
                </button>
              </span>
            )
          }
        />
        <GroupedList>
          {adaptation.bounds.map((bound) => {
            const key = bound.key as AdaptationParameterKey;
            const value = localParams[key];
            return (
              <div key={bound.key} className="p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor={`slider-${bound.key}`}
                    className="text-[14px] font-medium text-main"
                  >
                    {bound.labelRu}
                  </label>
                  <span className="text-[12.5px] text-muted">{Math.round(value * 100)}%</span>
                </div>
                <input
                  id={`slider-${bound.key}`}
                  type="range"
                  className="editorial-slider mt-2.5"
                  min={bound.min}
                  max={bound.max}
                  step={0.05}
                  value={value}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setLocalParams((prev) => ({ ...prev, [key]: next }));
                  }}
                  onPointerUp={(e) =>
                    commitParameter(key, bound.labelRu, Number((e.target as HTMLInputElement).value))
                  }
                  onKeyUp={(e) =>
                    commitParameter(key, bound.labelRu, Number((e.target as HTMLInputElement).value))
                  }
                  onBlur={(e) => commitParameter(key, bound.labelRu, Number(e.target.value))}
                />
                <div className="mt-1.5 flex justify-between text-[12px] text-subtle">
                  <span>{bound.lowLabelRu}</span>
                  <span>{bound.highLabelRu}</span>
                </div>
              </div>
            );
          })}
        </GroupedList>
      </div>

      <div>
        <SectionHeader title="Интересные темы" />
        <GroupedList>
          {(Object.keys(TOPIC_LABELS) as TopicKey[]).map((key) => {
            const weight = localTopics[key];
            return (
              <div key={key} className="p-3.5">
                <div className="flex items-center justify-between text-[13.5px]">
                  <span className="text-main">{TOPIC_LABELS[key]}</span>
                  <span className="text-[12.5px] text-subtle">{Math.round(weight * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label={TOPIC_LABELS[key]}
                  className="editorial-slider mt-2"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={weight}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setLocalTopics((prev) => ({ ...prev, [key]: next }));
                  }}
                  onPointerUp={(e) =>
                    commitTopic(key, Number((e.target as HTMLInputElement).value))
                  }
                  onKeyUp={(e) => commitTopic(key, Number((e.target as HTMLInputElement).value))}
                  onBlur={(e) => commitTopic(key, Number(e.target.value))}
                />
              </div>
            );
          })}
        </GroupedList>
      </div>

      {adaptation.recentEvents.length > 0 ? (
        <div>
          <SectionHeader title="Недавние изменения" />
          <GroupedList>
            {adaptation.recentEvents.slice(0, 8).map((ev) => (
              <div key={ev.id} className="p-3.5 text-[13px]">
                <p className="text-main">{ev.signalSummary}</p>
                {ev.parameter !== 'all' ? (
                  <p className="mt-0.5 text-[12px] text-subtle">
                    {PARAM_NAMES_RU[ev.parameter] ?? ev.parameter}:{' '}
                    {Math.round(ev.previousValue * 100)}% → {Math.round(ev.nextValue * 100)}%
                  </p>
                ) : null}
              </div>
            ))}
          </GroupedList>
        </div>
      ) : null}
    </div>
  );
}
