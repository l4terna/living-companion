import type { MoodLabel } from '@companion/contracts';
import type { ReactNode } from 'react';

export function GroupedList({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`overflow-hidden rounded-3xl border border-line bg-surface shadow-[var(--shadow-card)] [&>*+*]:border-t [&>*+*]:border-line ${className}`}
    >
      {children}
    </div>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2 px-1">
      <h3 className="text-[12px] font-semibold tracking-wide text-subtle uppercase">{title}</h3>
      {action}
    </div>
  );
}

export const MOOD_DOT_CLASS: Record<MoodLabel, string> = {
  inspired: 'bg-accent',
  warm: 'bg-pine',
  calm: 'bg-news',
  thoughtful: 'bg-plum',
  tired: 'bg-subtle',
  irritated: 'bg-danger',
};

export function ToastBanner({
  notice,
  onDismiss,
}: {
  notice: { id: number; tone: 'success' | 'error'; text: string } | null;
  onDismiss: () => void;
}) {
  if (!notice) return null;
  const isSuccess = notice.tone === 'success';
  return (
    <div
      role={isSuccess ? 'status' : 'alert'}
      className="fixed inset-x-0 top-[68px] z-50 flex justify-center px-4 pointer-events-none"
    >
      <div className="pointer-events-auto flex max-w-[440px] items-center gap-2.5 rounded-2xl border border-line-strong bg-surface/95 px-3.5 py-2.5 text-[13px] text-main shadow-[var(--shadow-float)] backdrop-blur-md message-enter">
        <span
          className={`size-2 shrink-0 rounded-full ${isSuccess ? 'bg-pine' : 'bg-danger'}`}
          aria-hidden="true"
        />
        <span className="leading-snug">{notice.text}</span>
        <button
          type="button"
          onClick={onDismiss}
          className="ml-1 px-1 text-xs text-subtle hover:text-main"
          aria-label="Закрыть"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
