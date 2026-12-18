import type { MemoryItem, MemorySubject } from '@companion/contracts';
import { useState } from 'react';
import { GroupedList, SectionHeader } from '../ui/primitives';

const SUBJECT_LABELS: Record<MemorySubject, string> = {
  user: 'О вас',
  character: 'Илья',
  friend: 'Друзья',
};

export function MemoryTab({ memories }: { memories: MemoryItem[] }) {
  const [filter, setFilter] = useState<'all' | MemorySubject>('all');

  const active = memories.filter((m) => m.supersededById === null);
  const superseded = memories.filter((m) => m.supersededById !== null);
  const visible = filter === 'all' ? active : active.filter((m) => m.subject === filter);
  const visibleSuperseded =
    filter === 'all' ? superseded : superseded.filter((m) => m.subject === filter);

  return (
    <div className="space-y-4 stagger-children">
      <div role="tablist" aria-label="Категории памяти" className="grid grid-cols-4 gap-1 rounded-2xl bg-raised p-1">
        {(['all', 'user', 'character', 'friend'] as const).map((key) => {
          const selected = filter === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setFilter(key)}
              className={`rounded-xl py-1.5 text-[12px] font-medium transition-all ${
                selected
                  ? 'bg-surface text-main shadow-[var(--shadow-card)]'
                  : 'text-muted hover:text-main'
              }`}
            >
              {key === 'all' ? 'Все' : SUBJECT_LABELS[key]}
            </button>
          );
        })}
      </div>

      <div>
        <SectionHeader title={`Сохранённые факты (${visible.length})`} />
        {visible.length === 0 ? (
          <div className="rounded-3xl border border-line bg-surface p-5 text-center text-[13px] text-muted">
            Пока ничего не сохранено. Расскажите Илье о себе в чате.
          </div>
        ) : (
          <GroupedList>
            {visible.map((item) => (
              <div key={item.id} className="p-3.5">
                <div className="flex items-center justify-between gap-2 text-[11.5px] text-subtle">
                  <span>
                    {item.entityName} · {item.category}
                  </span>
                </div>
                <p className="mt-1 text-[13.5px] leading-snug text-main">{item.fact}</p>
                {item.explanation ? (
                  <p className="mt-1 text-[12px] text-muted">{item.explanation}</p>
                ) : null}
              </div>
            ))}
          </GroupedList>
        )}
      </div>

      {visibleSuperseded.length > 0 ? (
        <div>
          <SectionHeader title="Прежние версии" />
          <GroupedList>
            {visibleSuperseded.map((item) => (
              <div key={item.id} className="p-3.5 text-[12.5px]">
                <p className="line-through text-subtle">{item.fact}</p>
                {item.explanation ? (
                  <p className="mt-1 text-muted">{item.explanation}</p>
                ) : null}
              </div>
            ))}
          </GroupedList>
        </div>
      ) : null}
    </div>
  );
}
