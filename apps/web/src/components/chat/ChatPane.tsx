import type {
  ChatMessage,
  CharacterIdentity,
  FeedbackSignal,
  NewsItem,
} from '@companion/contracts';
import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  CaretDown,
  CaretUp,
  Newspaper,
  PaperPlaneTilt,
  ThumbsUp,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function describeStyleSummary(snap: {
  initiative: number;
  verbosity: number;
  directness: number;
}): string {
  const parts: string[] = [];
  if (snap.verbosity <= 0.4) parts.push('короче обычного');
  else if (snap.verbosity >= 0.68) parts.push('подробно');
  else parts.push('средняя длина');

  if (snap.initiative >= 0.68) parts.push('высокая инициатива');
  else if (snap.initiative <= 0.4) parts.push('спокойный темп');

  if (snap.directness >= 0.72) parts.push('прямолинейно');
  else if (snap.directness <= 0.45) parts.push('мягкая подача');

  return parts.join(', ');
}

function NewsAttachmentCard({ news }: { news: NewsItem }) {
  return (
    <div className="relative mt-3 overflow-hidden rounded-2xl border border-line bg-canvas/80 py-2.5 pr-3.5 pl-4">
      <div className="absolute inset-y-0 left-0 w-[3px] bg-news" aria-hidden="true" />
      <div className="flex items-center justify-between gap-2 text-[12px] text-muted">
        <span className="font-medium text-news">
          {news.sourceName}
          {!news.verified ? ' · офлайн-пример' : ''}
        </span>
        <span className="text-subtle">
          {new Date(news.publishedAt).toLocaleDateString('ru-RU', {
            day: 'numeric',
            month: 'short',
          })}
        </span>
      </div>
      <p className="mt-1 text-[14.5px] font-medium leading-snug text-main">{news.title}</p>
      <a
        href={news.url}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-1.5 inline-flex items-center gap-1 text-[12.5px] font-medium text-news hover:underline"
      >
        Открыть источник
        <ArrowSquareOut size={13} />
      </a>
    </div>
  );
}

function MessageRow({
  message,
  identity,
  isLatestAssistant,
  onFeedback,
}: {
  message: ChatMessage;
  identity: CharacterIdentity;
  isLatestAssistant: boolean;
  onFeedback: (messageId: string, signal: FeedbackSignal) => void;
}) {
  const [whyOpen, setWhyOpen] = useState(false);
  const whyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (whyOpen && isLatestAssistant) {
      const raf = window.requestAnimationFrame(() => {
        whyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [whyOpen, isLatestAssistant]);

  if (message.role === 'user') {
    const isOptimistic = message.id.startsWith('optimistic-');
    return (
      <div className="flex justify-end message-enter">
        <div className="max-w-[84%] sm:max-w-[74%]">
          <div
            className={`rounded-3xl rounded-br-lg px-4 py-3 text-[15.5px] leading-relaxed transition-opacity ${
              isOptimistic ? 'opacity-90' : 'opacity-100'
            }`}
            style={{ background: 'var(--user-bubble)', color: 'var(--user-bubble-text)' }}
          >
            <p className="whitespace-pre-wrap break-words">{message.content}</p>
            {message.attachedNews.map((n) => (
              <div
                key={n.id}
                className="mt-2.5 border-l-2 border-current/30 pl-2.5 text-[12.5px] opacity-90"
              >
                <div className="opacity-75">{n.sourceName}</div>
                <p className="mt-0.5 font-medium leading-snug">{n.title}</p>
              </div>
            ))}
          </div>
          <div className="mt-1 flex justify-end px-1 text-[11.5px] text-subtle">
            {formatTime(message.createdAt)}
          </div>
        </div>
      </div>
    );
  }

  const prov = message.provenance;
  const kindLabel =
    message.epistemicTag === 'fictional_life'
      ? 'из его жизни'
      : message.epistemicTag === 'verified_news'
        ? 'о новости'
        : null;

  return (
    <div className="group flex items-start gap-2.5 message-enter">
      <img
        src={identity.avatarUrl}
        alt={identity.fullName}
        className="mt-0.5 size-8 shrink-0 rounded-full border border-line object-cover"
      />
      <div className="min-w-0 max-w-[86%] sm:max-w-[78%]">
        <div className="rounded-3xl rounded-tl-lg border border-line bg-surface px-4 py-3.5 shadow-[var(--shadow-card)]">
          <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px]">
            <span className="font-semibold text-main">{identity.name}</span>
            {kindLabel ? (
              <>
                <span className="text-subtle">·</span>
                <span
                  className={
                    message.epistemicTag === 'verified_news' ? 'text-news' : 'text-story'
                  }
                >
                  {kindLabel}
                </span>
              </>
            ) : null}
            <span className="ml-auto text-[11.5px] text-subtle">{formatTime(message.createdAt)}</span>
          </div>

          <div className="whitespace-pre-wrap break-words text-[15.5px] leading-[1.62] text-main">
            {message.content}
          </div>

          {message.attachedNews.map((n) => (
            <NewsAttachmentCard key={n.id} news={n} />
          ))}

          {prov ? (
            <div className="mt-3 border-t border-line pt-2">
              <div className="flex items-center justify-between gap-3 text-[12px] text-subtle">
                <button
                  type="button"
                  aria-expanded={whyOpen}
                  onClick={() => setWhyOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1 transition-colors hover:text-main"
                >
                  <span>О чём он подумал</span>
                  {whyOpen ? <CaretUp size={12} /> : <CaretDown size={12} />}
                </button>

                <div
                  className={`flex items-center gap-3 transition-opacity ${
                    isLatestAssistant ? 'opacity-100' : 'opacity-70 group-hover:opacity-100'
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={message.feedbackGiven.includes('shorter')}
                    onClick={() => onFeedback(message.id, 'shorter')}
                    className={`transition-colors hover:text-main ${
                      message.feedbackGiven.includes('shorter') ? 'font-medium text-accent' : ''
                    }`}
                  >
                    Короче
                  </button>
                  <button
                    type="button"
                    aria-pressed={message.feedbackGiven.includes('deeper')}
                    onClick={() => onFeedback(message.id, 'deeper')}
                    className={`transition-colors hover:text-main ${
                      message.feedbackGiven.includes('deeper') ? 'font-medium text-accent' : ''
                    }`}
                  >
                    Подробней
                  </button>
                  <button
                    type="button"
                    aria-label="Нравится ответ"
                    aria-pressed={message.feedbackGiven.includes('like')}
                    onClick={() => onFeedback(message.id, 'like')}
                    className={`inline-flex items-center transition-colors hover:text-main ${
                      message.feedbackGiven.includes('like') ? 'text-pine' : ''
                    }`}
                  >
                    <ThumbsUp
                      size={14}
                      weight={message.feedbackGiven.includes('like') ? 'fill' : 'regular'}
                    />
                  </button>
                </div>
              </div>

              {whyOpen ? (
                <div
                  ref={whyRef}
                  className="mt-2.5 space-y-1.5 rounded-2xl bg-canvas px-3.5 py-2.5 text-[12.5px] leading-relaxed text-muted panel-enter"
                >
                  <p>
                    <span className="font-medium text-main">Настроение: </span>
                    {prov.moodEffectSummary}
                  </p>
                  {prov.appliedTraits.length > 0 ? (
                    <p>
                      <span className="font-medium text-main">Черты характера: </span>
                      {prov.appliedTraits.join('; ')}
                    </p>
                  ) : null}
                  {prov.usedMemorySummaries.length > 0 ? (
                    <p>
                      <span className="font-medium text-main">Вспомнил: </span>
                      {prov.usedMemorySummaries.join(' ')}
                    </p>
                  ) : null}
                  {prov.referencedStoryBeatTitle ? (
                    <p>
                      <span className="font-medium text-main">Личная история: </span>
                      {prov.referencedStoryBeatTitle}
                    </p>
                  ) : null}
                  <p className="text-[12px] text-subtle">
                    Стиль: {describeStyleSummary(prov.adaptationSnapshot)}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function ChatPane({
  identity,
  messages,
  sending,
  errorState,
  attachedNews,
  focusTrigger,
  onClearAttachedNews,
  onSend,
  onRetry,
  onFeedback,
}: {
  identity: CharacterIdentity;
  messages: ChatMessage[];
  sending: boolean;
  errorState: {
    message: string;
    persistedUserMessageId: string | null;
    failedPayload?: { content: string; newsId?: string; newsItem?: NewsItem | null };
  } | null;
  attachedNews: NewsItem | null;
  focusTrigger: number;
  onClearAttachedNews: () => void;
  onSend: (text: string) => void;
  onRetry: () => void;
  onFeedback: (messageId: string, signal: FeedbackSignal) => void;
}) {
  const [draft, setDraft] = useState('');
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const hasInitialScrolledRef = useRef(false);

  const lastMessageId = messages[messages.length - 1]?.id;
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    if (!hasInitialScrolledRef.current) {
      hasInitialScrolledRef.current = true;
      bottomRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
      return;
    }

    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    const isNearBottom = distanceFromBottom < 260;

    if (isNearBottom || sending || errorState) {
      const raf = window.requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [lastMessageId, messages.length, sending, errorState]);

  useEffect(() => {
    if (focusTrigger > 0) {
      textareaRef.current?.focus();
    }
  }, [focusTrigger]);

  // Smooth auto-resize textarea up to 144px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [draft]);

  const handleSubmit = () => {
    const trimmed = draft.trim();
    if (!trimmed || sending) return;
    setDraft('');
    onSend(trimmed);
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  return (
    <section aria-label="Переписка" className="flex h-full min-h-0 flex-col bg-canvas">
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-[720px] flex-col gap-4">
          {messages.map((msg) => (
            <MessageRow
              key={msg.id}
              message={msg}
              identity={identity}
              isLatestAssistant={msg.id === lastAssistantId}
              onFeedback={onFeedback}
            />
          ))}

          {sending ? (
            <div className="flex items-start gap-2.5 message-enter" role="status" aria-live="polite">
              <img
                src={identity.avatarUrl}
                alt={identity.fullName}
                className="mt-0.5 size-8 shrink-0 rounded-full border border-line object-cover"
              />
              <div className="rounded-3xl rounded-tl-lg border border-line bg-surface px-4 py-3 shadow-[var(--shadow-card)]">
                <div className="flex items-center gap-2 text-[13.5px] text-muted">
                  <span>Илья печатает</span>
                  <span className="inline-flex gap-1" aria-hidden="true">
                    <span className="typing-dot size-1.5 rounded-full bg-muted" />
                    <span className="typing-dot size-1.5 rounded-full bg-muted" />
                    <span className="typing-dot size-1.5 rounded-full bg-muted" />
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          {errorState ? (
            <div
              role="alert"
              className="rounded-3xl border border-danger/25 bg-surface p-4 text-[14px] text-main shadow-[var(--shadow-card)] message-enter"
            >
              <div className="flex items-start gap-2.5">
                <WarningCircle size={20} weight="fill" className="mt-0.5 shrink-0 text-danger" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-main">Не удалось получить ответ</p>
                  <p className="mt-0.5 text-[13px] text-muted">{errorState.message}</p>
                  {errorState.persistedUserMessageId ? (
                    <p className="mt-1 text-[12.5px] text-subtle">
                      Ваше сообщение и вся переписка сохранены.
                    </p>
                  ) : null}
                  {errorState.persistedUserMessageId || errorState.failedPayload ? (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={onRetry}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-danger px-4 py-2 text-[13px] font-medium text-white transition-transform active:scale-[0.98]"
                    >
                      <ArrowCounterClockwise size={14} weight="bold" />
                      Повторить
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          <div ref={bottomRef} className="h-2" />
        </div>
      </div>

      {/* Minimal Composer */}
      <div className="border-t border-line bg-canvas/95 px-3 pt-2.5 pb-3 backdrop-blur-md sm:px-6 sm:pb-4">
        <div className="mx-auto max-w-[720px]">
          {attachedNews ? (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-3.5 py-2 text-[13px] text-main message-enter">
              <div className="flex min-w-0 items-center gap-2">
                <Newspaper size={15} className="shrink-0 text-news" />
                <span className="truncate">{attachedNews.title}</span>
              </div>
              <button
                type="button"
                onClick={onClearAttachedNews}
                className="shrink-0 p-1 text-subtle hover:text-main"
                aria-label="Убрать новость"
              >
                <X size={14} />
              </button>
            </div>
          ) : null}

          <div className="flex items-end gap-2 rounded-3xl border border-line-strong bg-surface p-1.5 pl-4 shadow-[var(--shadow-card)] focus-within:border-accent/50">
            <textarea
              ref={textareaRef}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={attachedNews ? 'Что думаете об этой новости?' : 'Напишите Илье…'}
              className="max-h-36 min-h-[38px] flex-1 resize-none bg-transparent py-2 text-[15.5px] leading-snug text-main placeholder:text-subtle focus:outline-none"
            />
            <button
              type="button"
              disabled={sending || draft.trim().length === 0}
              onClick={handleSubmit}
              aria-label="Отправить"
              className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-accent-text transition-transform hover:bg-[var(--accent-hover)] active:scale-95 disabled:bg-raised disabled:text-subtle disabled:opacity-100"
            >
              <PaperPlaneTilt size={18} weight="fill" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
