import type { NewsFeedSnapshot, NewsItem } from '@companion/contracts';
import { ArrowsClockwise, ArrowSquareOut } from '@phosphor-icons/react';
import { GroupedList, SectionHeader } from '../ui/primitives';

export function NewsTab({
  news,
  refreshing,
  onRefresh,
  onDiscuss,
}: {
  news: NewsFeedSnapshot;
  refreshing: boolean;
  onRefresh: () => void;
  onDiscuss: (item: NewsItem) => void;
}) {
  return (
    <div className="space-y-4 stagger-children">
      <SectionHeader
        title={`${news.city} и ${news.country}`}
        action={
          <button
            type="button"
            disabled={refreshing}
            onClick={onRefresh}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-muted hover:text-main"
          >
            <ArrowsClockwise size={13} className={refreshing ? 'animate-spin' : ''} />
            Обновить
          </button>
        }
      />

      {news.warning ? (
        <p className="rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[12.5px] text-muted">
          {news.warning}
        </p>
      ) : null}

      <GroupedList>
        {news.items.map((item) => (
          <article key={item.id} className="p-4">
            <div className="flex items-center justify-between gap-2 text-[11.5px] text-subtle">
              <span className="font-medium text-news">{item.sourceName}</span>
              <time dateTime={item.publishedAt}>
                {new Date(item.publishedAt).toLocaleString('ru-RU', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
            </div>

            <h4 className="mt-1.5 text-[15px] font-semibold leading-snug text-main">
              {item.title}
            </h4>
            <p className="mt-1 text-[13px] leading-relaxed text-muted">{item.summary}</p>

            <div className="mt-3 flex items-center gap-4 text-[12.5px] font-medium">
              <button
                type="button"
                onClick={() => onDiscuss(item)}
                className="text-accent hover:underline"
              >
                Обсудить с Ильёй
              </button>
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-muted hover:text-main"
              >
                Источник
                <ArrowSquareOut size={13} />
              </a>
            </div>
          </article>
        ))}
      </GroupedList>
    </div>
  );
}
