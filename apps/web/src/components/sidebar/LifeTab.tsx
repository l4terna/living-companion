import type { MoodEvent, MoodLabel, MoodState, Storyline } from '@companion/contracts';
import { GroupedList, MOOD_DOT_CLASS, SectionHeader } from '../ui/primitives';

const MOOD_NAME_RU: Record<MoodLabel, string> = {
  inspired: 'Воодушевлён',
  warm: 'Тёплое спокойствие',
  calm: 'Собранный',
  thoughtful: 'Задумчивый',
  tired: 'Вымотан',
  irritated: 'На взводе',
};

function describeMoodShift(ev: MoodEvent): string {
  if (ev.previousLabel !== ev.nextLabel) {
    return `${MOOD_NAME_RU[ev.previousLabel]} → ${MOOD_NAME_RU[ev.nextLabel]}`;
  }
  if (ev.valenceDelta >= 8) return 'настроение поднялось';
  if (ev.valenceDelta <= -8) return 'настроение упало';
  if (ev.energyDelta <= -8) return 'устал';
  if (ev.energyDelta >= 8) return 'прилив сил';
  return 'ровнее';
}

export function LifeTab({
  dayNumber,
  mood,
  moodHistory,
  storylines,
  advancing,
  onAdvanceDay,
}: {
  dayNumber: number;
  mood: MoodState;
  moodHistory: MoodEvent[];
  storylines: Storyline[];
  advancing: boolean;
  onAdvanceDay: (storylineId?: string) => void;
}) {
  const valencePercent = Math.round(((mood.valence + 100) / 200) * 100);

  return (
    <div className="space-y-5 stagger-children">
      <div>
        <SectionHeader title={`Настроение · День ${dayNumber}`} />
        <div className="rounded-3xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
          <div className="flex items-center gap-2">
            <span className={`size-2.5 rounded-full ${MOOD_DOT_CLASS[mood.label]}`} />
            <span className="text-[15.5px] font-semibold text-main">{mood.labelRu}</span>
          </div>

          <p className="mt-2 text-[14px] leading-relaxed text-muted">{mood.summary}</p>
          <p className="mt-2.5 border-t border-line pt-2.5 text-[13px] leading-relaxed text-main">
            {mood.influenceOnReplies}
          </p>

          <div className="mt-3.5 grid grid-cols-2 gap-4">
            <div>
              <div className="mb-1.5 flex justify-between text-[12px] text-muted">
                <span>Настрой</span>
                <span>
                  {valencePercent >= 60 ? 'светлый' : valencePercent <= 40 ? 'пасмурный' : 'ровный'}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-raised">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-300"
                  style={{ width: `${valencePercent}%` }}
                />
              </div>
            </div>
            <div>
              <div className="mb-1.5 flex justify-between text-[12px] text-muted">
                <span>Силы</span>
                <span>{mood.energy >= 65 ? 'бодр' : mood.energy <= 35 ? 'устал' : 'в норме'}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-raised">
                <div
                  className="h-full rounded-full bg-pine transition-all duration-300"
                  style={{ width: `${mood.energy}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div>
        <SectionHeader
          title="Личные истории"
          action={
            <button
              type="button"
              disabled={advancing}
              onClick={() => onAdvanceDay()}
              className="shrink-0 whitespace-nowrap text-[12.5px] font-semibold text-accent hover:underline"
            >
              Новый день
            </button>
          }
        />
        <GroupedList>
          {storylines.map((line) => {
            const canAdvance = line.currentStage + 1 < line.totalStages;
            return (
              <div key={line.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h4 className="text-[15px] font-semibold text-main">{line.title}</h4>
                    {line.status === 'resolved' ? (
                      <p className="mt-0.5 text-[12px] text-pine">История завершилась</p>
                    ) : null}
                  </div>
                  {canAdvance ? (
                    <button
                      type="button"
                      disabled={advancing}
                      onClick={() => onAdvanceDay(line.id)}
                      className="shrink-0 whitespace-nowrap text-[12.5px] font-medium text-accent hover:underline"
                    >
                      Дальше →
                    </button>
                  ) : null}
                </div>

                <div className="mt-3 space-y-2.5 border-l-2 border-story/30 pl-3.5">
                  {line.beats.map((beat) => (
                    <div key={beat.id} className="text-[13.5px]">
                      <p className="font-medium text-main">
                        <span className="text-story">День {beat.dayNumber}. </span>
                        {beat.title}
                      </p>
                      <p className="mt-0.5 leading-relaxed text-muted">{beat.summary}</p>
                      <p className="mt-1 text-[12px] text-subtle">{beat.continuityNote}</p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </GroupedList>
      </div>

      <div>
        <SectionHeader title="Что меняло настроение" />
        <GroupedList>
          {moodHistory.slice(0, 10).map((ev) => (
            <div key={ev.id} className="p-3.5 text-[13.5px]">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium text-main">{ev.causeTitle}</span>
                <span className="shrink-0 text-[12px] text-subtle">{describeMoodShift(ev)}</span>
              </div>
              <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{ev.causeDetail}</p>
            </div>
          ))}
        </GroupedList>
      </div>
    </div>
  );
}
