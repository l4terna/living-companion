import type {
  AdaptationParameterKey,
  AdaptationState,
  TopicKey,
  UpdateAdaptationRequest,
} from '@companion/contracts';
import { useState } from 'react';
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
  updating,
  onUpdate,
  onReset,
}: {
  adaptation: AdaptationState;
  updating: boolean;
  onUpdate: (patch: UpdateAdaptationRequest) => void;
  onReset: () => void;
}) {
  const [confirmReset, setConfirmReset] = useState(false);

  return (
    <div className="space-y-5 stagger-children">
      <div>
        <SectionHeader
          title="Манера общения"
          action={
            !confirmReset ? (
              <button
                type="button"
                disabled={updating}
                onClick={() => setConfirmReset(true)}
                className="text-[12.5px] font-medium text-muted hover:text-danger"
              >
                Сбросить
              </button>
            ) : (
              <span className="flex items-center gap-2 text-[12.5px]">
                <button
                  type="button"
                  disabled={updating}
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
            const value = adaptation.parameters[bound.key as AdaptationParameterKey];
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
                  disabled={updating}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onUpdate({
                      parameters: { [bound.key]: next },
                      reason: `${bound.labelRu} изменена на ${Math.round(next * 100)}%`,
                    });
                  }}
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
            const weight = adaptation.topicWeights[key];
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
                  disabled={updating}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onUpdate({
                      topicWeights: { [key]: next },
                      reason: `Интерес к теме «${TOPIC_LABELS[key]}» — ${Math.round(next * 100)}%`,
                    });
                  }}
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
