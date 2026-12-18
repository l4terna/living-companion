import type {
  ChatMessage,
  CompanionStateSnapshot,
  FeedbackSignal,
  NewsItem,
  UpdateAdaptationRequest,
} from '@companion/contracts';
import {
  Brain,
  CalendarPlus,
  ChatCircleDots,
  CircleNotch,
  Moon,
  Newspaper,
  Pulse,
  SlidersHorizontal,
  Sun,
  UserCircle,
} from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiRequestError } from './api/client';
import { ChatPane } from './components/chat/ChatPane';
import { AdaptationTab } from './components/sidebar/AdaptationTab';
import { LifeTab } from './components/sidebar/LifeTab';
import { MemoryTab } from './components/sidebar/MemoryTab';
import { NewsTab } from './components/sidebar/NewsTab';
import { ProfileTab } from './components/sidebar/ProfileTab';
import { MOOD_DOT_CLASS, ToastBanner } from './components/ui/primitives';

type InspectorTab = 'profile' | 'life' | 'memory' | 'news' | 'adaptation';
type MobileTab = 'chat' | InspectorTab;

const INSPECTOR_TABS: Array<{ id: InspectorTab; label: string; icon: typeof UserCircle }> = [
  { id: 'profile', label: 'Профиль', icon: UserCircle },
  { id: 'life', label: 'Жизнь', icon: Pulse },
  { id: 'memory', label: 'Память', icon: Brain },
  { id: 'news', label: 'Новости', icon: Newspaper },
  { id: 'adaptation', label: 'Стиль', icon: SlidersHorizontal },
];

export function App() {
  const queryClient = useQueryClient();
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = window.localStorage.getItem('companion-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('life');
  const [mobileTab, setMobileTab] = useState<MobileTab>('chat');
  const [attachedNews, setAttachedNews] = useState<NewsItem | null>(null);
  const [focusTrigger, setFocusTrigger] = useState(0);
  const [errorState, setErrorState] = useState<{
    message: string;
    persistedUserMessageId: string | null;
    failedPayload?: { content: string; newsId?: string };
  } | null>(null);
  const [toast, setToast] = useState<{ id: number; tone: 'success' | 'error'; text: string } | null>(
    null,
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    window.localStorage.setItem('companion-theme', theme);
  }, [theme]);

  const showToast = useCallback((tone: 'success' | 'error', text: string) => {
    const id = Date.now();
    setToast({ id, tone, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  }, []);

  const stateQuery = useQuery({
    queryKey: ['companion-state'],
    queryFn: () => api.getState(false),
    staleTime: 30_000,
  });

  const applySnapshot = useCallback(
    (snapshot: CompanionStateSnapshot) => {
      queryClient.setQueryData(['companion-state'], snapshot);
    },
    [queryClient],
  );

  const sendMutation = useMutation({
    mutationFn: (payload: { content: string; newsId?: string; newsItem?: NewsItem | null }) =>
      api.sendMessage({ content: payload.content, newsId: payload.newsId }),
    onMutate: async (payload) => {
      setErrorState(null);
      setAttachedNews(null);
      const previous = queryClient.getQueryData<CompanionStateSnapshot>(['companion-state']);
      if (previous) {
        const optimisticMessage: ChatMessage = {
          id: `optimistic-${Date.now()}`,
          role: 'user',
          content: payload.content,
          createdAt: new Date().toISOString(),
          attachedNews: payload.newsItem ? [payload.newsItem] : [],
          epistemicTag: payload.newsItem ? 'verified_news' : 'conversation',
          provenance: null,
          feedbackGiven: [],
        };
        queryClient.setQueryData<CompanionStateSnapshot>(['companion-state'], {
          ...previous,
          messages: [...previous.messages, optimisticMessage],
        });
      }
      return { previous, payload };
    },
    onSuccess: (res) => {
      setErrorState(null);
      applySnapshot(res.snapshot);
      const newMem = res.assistantMessage.provenance?.newMemoriesCount ?? 0;
      if (newMem > 0) {
        showToast('success', 'Илья запомнил новое о вас');
      }
    },
    onError: (err, payload) => {
      if (err instanceof ApiRequestError) {
        if (err.snapshot) applySnapshot(err.snapshot);
        setErrorState({
          message: err.message,
          persistedUserMessageId: err.persistedUserMessageId,
          failedPayload: err.persistedUserMessageId
            ? undefined
            : { content: payload.content, newsId: payload.newsId },
        });
      } else {
        setErrorState({
          message: 'Нет связи с сервером. Попробуйте ещё раз.',
          persistedUserMessageId: null,
          failedPayload: { content: payload.content, newsId: payload.newsId },
        });
      }
    },
  });

  const retryMutation = useMutation({
    mutationFn: (userMessageId: string) => api.retryMessage({ userMessageId }),
    onMutate: () => {
      setErrorState(null);
    },
    onSuccess: (res) => {
      setErrorState(null);
      applySnapshot(res.snapshot);
    },
    onError: (err, userMessageId) => {
      if (err instanceof ApiRequestError) {
        if (err.snapshot) applySnapshot(err.snapshot);
        setErrorState({
          message: err.message,
          persistedUserMessageId: err.persistedUserMessageId ?? userMessageId,
        });
      } else {
        setErrorState({
          message: 'Нет связи с сервером. Попробуйте ещё раз.',
          persistedUserMessageId: userMessageId,
        });
      }
    },
  });

  const advanceDayMutation = useMutation({
    mutationFn: (storylineId?: string) => api.advanceDay(storylineId),
    onSuccess: (res) => {
      applySnapshot(res.snapshot);
      showToast(
        'success',
        res.advancedBeatTitle
          ? `День ${res.snapshot.dayNumber}: ${res.advancedBeatTitle}`
          : `Наступил День ${res.snapshot.dayNumber}`,
      );
    },
  });

  const refreshNewsMutation = useMutation({
    mutationFn: () => api.refreshNews(),
    onSuccess: (res) => {
      queryClient.setQueryData<CompanionStateSnapshot>(['companion-state'], (prev) =>
        prev ? { ...prev, news: res.news } : prev,
      );
      showToast('success', 'Новости обновлены');
    },
    onError: () => showToast('error', 'Не удалось обновить новости'),
  });

  const feedbackMutation = useMutation({
    mutationFn: ({ messageId, signal }: { messageId: string; signal: FeedbackSignal }) =>
      api.submitFeedback(messageId, signal),
    onMutate: ({ messageId, signal }) => {
      queryClient.setQueryData<CompanionStateSnapshot>(['companion-state'], (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === messageId && !m.feedbackGiven.includes(signal)
              ? { ...m, feedbackGiven: [...m.feedbackGiven, signal] }
              : m,
          ),
        };
      });
    },
    onSuccess: (res) => {
      applySnapshot(res.snapshot);
      showToast('success', 'Илья учёл пожелание');
    },
  });

  const updateAdaptationMutation = useMutation({
    mutationFn: (patch: UpdateAdaptationRequest) => api.updateAdaptation(patch),
    onSuccess: (res) => {
      applySnapshot(res.snapshot);
    },
  });

  const resetAdaptationMutation = useMutation({
    mutationFn: () => api.resetAdaptation(),
    onSuccess: (res) => {
      applySnapshot(res.snapshot);
      showToast('success', 'Настройки стиля сброшены');
    },
  });

  const snapshot = stateQuery.data;

  const openInspectorTab = (tab: InspectorTab) => {
    setInspectorTab(tab);
    setMobileTab(tab);
  };

  const handleDiscussNews = (item: NewsItem) => {
    setAttachedNews(item);
    setMobileTab('chat');
    setFocusTrigger((n) => n + 1);
  };

  const handleRetry = () => {
    if (!errorState) return;
    if (errorState.persistedUserMessageId) {
      retryMutation.mutate(errorState.persistedUserMessageId);
      return;
    }
    if (errorState.failedPayload) {
      // Remove stale optimistic duplicate before resending
      queryClient.setQueryData<CompanionStateSnapshot>(['companion-state'], (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          messages: prev.messages.filter((m) => !m.id.startsWith('optimistic-')),
        };
      });
      sendMutation.mutate({
        content: errorState.failedPayload.content,
        newsId: errorState.failedPayload.newsId,
      });
    }
  };

  if (stateQuery.isLoading || !snapshot) {
    return (
      <div className="grid h-full place-items-center bg-canvas p-6 text-center">
        <p className="text-[14px] text-muted">Загрузка…</p>
      </div>
    );
  }

  if (stateQuery.isError) {
    return (
      <div className="grid h-full place-items-center bg-canvas p-6 text-center">
        <div className="max-w-sm rounded-3xl border border-line bg-surface p-6 shadow-[var(--shadow-card)]">
          <p className="font-semibold text-main">Не удалось подключиться</p>
          <button
            type="button"
            onClick={() => stateQuery.refetch()}
            className="mt-4 rounded-full bg-accent px-5 py-2 text-[13px] font-semibold text-accent-text"
          >
            Повторить
          </button>
        </div>
      </div>
    );
  }

  const renderInspectorContent = (tab: InspectorTab) => {
    switch (tab) {
      case 'profile':
        return <ProfileTab identity={snapshot.identity} />;
      case 'life':
        return (
          <LifeTab
            dayNumber={snapshot.dayNumber}
            mood={snapshot.mood}
            moodHistory={snapshot.moodHistory}
            storylines={snapshot.storylines}
            advancing={advanceDayMutation.isPending}
            onAdvanceDay={(id) => advanceDayMutation.mutate(id)}
          />
        );
      case 'memory':
        return <MemoryTab memories={snapshot.memories} />;
      case 'news':
        return (
          <NewsTab
            news={snapshot.news}
            refreshing={refreshNewsMutation.isPending}
            onRefresh={() => refreshNewsMutation.mutate()}
            onDiscuss={handleDiscussNews}
          />
        );
      case 'adaptation':
        return (
          <AdaptationTab
            adaptation={snapshot.adaptation}
            resetting={resetAdaptationMutation.isPending}
            onUpdate={(patch) => updateAdaptationMutation.mutate(patch)}
            onReset={() => resetAdaptationMutation.mutate()}
          />
        );
    }
  };

  return (
    <div className="flex h-dvh flex-col bg-canvas text-main">
      <ToastBanner notice={toast} onDismiss={() => setToast(null)} />

      {/* Clean Minimal Header */}
      <header className="shrink-0 border-b border-line bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1360px] items-center justify-between gap-2 px-3.5 sm:px-5">
          <button
            type="button"
            onClick={() => openInspectorTab('profile')}
            className="flex min-w-0 items-center gap-2.5 text-left transition-opacity hover:opacity-85"
          >
            <img
              src={snapshot.identity.avatarUrl}
              alt={snapshot.identity.fullName}
              className="size-9 shrink-0 rounded-full border border-line object-cover"
            />
            <div className="min-w-0">
              <h1 className="truncate text-[16px] font-semibold leading-tight text-main">
                {snapshot.identity.fullName}
              </h1>
              <p className="flex items-center gap-1.5 truncate text-[12.5px] text-muted">
                <span
                  className={`size-1.5 shrink-0 rounded-full ${MOOD_DOT_CLASS[snapshot.mood.label]}`}
                  aria-hidden="true"
                />
                <span className="truncate">
                  {snapshot.mood.labelRu} · {snapshot.identity.city}
                </span>
              </p>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={advanceDayMutation.isPending}
              onClick={() => advanceDayMutation.mutate(undefined)}
              className="inline-flex items-center gap-1.5 rounded-full bg-raised px-3.5 py-1.5 text-[13px] font-medium text-main transition-colors hover:bg-pressed active:scale-95"
              title="Посмотреть, что изменилось на следующий день"
            >
              {advanceDayMutation.isPending ? (
                <CircleNotch size={15} className="animate-spin" />
              ) : (
                <CalendarPlus size={15} />
              )}
              <span>Новый день</span>
            </button>

            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              className="grid size-9 place-items-center rounded-full bg-raised text-muted transition-colors hover:bg-pressed hover:text-main"
              aria-label="Переключить тему"
            >
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Responsive Workspace */}
      <main className="mx-auto flex min-h-0 w-full max-w-[1360px] flex-1 overflow-hidden">
        <div
          className={`min-h-0 flex-1 flex-col lg:flex ${
            mobileTab === 'chat' ? 'flex' : 'hidden'
          }`}
        >
          <ChatPane
            identity={snapshot.identity}
            messages={snapshot.messages}
            sending={sendMutation.isPending || retryMutation.isPending}
            errorState={errorState}
            attachedNews={attachedNews}
            focusTrigger={focusTrigger}
            onClearAttachedNews={() => setAttachedNews(null)}
            onSend={(content) =>
              sendMutation.mutate({
                content,
                newsId: attachedNews?.id,
                newsItem: attachedNews,
              })
            }
            onRetry={handleRetry}
            onFeedback={(messageId, signal) => feedbackMutation.mutate({ messageId, signal })}
          />
        </div>

        <aside
          aria-label="О персонаже"
          className="hidden min-h-0 w-[420px] shrink-0 flex-col border-l border-line bg-canvas/60 lg:flex xl:w-[448px]"
        >
          <div className="shrink-0 border-b border-line bg-surface/60 px-3 py-2.5">
            <div className="grid grid-cols-5 gap-1 rounded-2xl bg-raised p-1">
              {INSPECTOR_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = inspectorTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setInspectorTab(tab.id)}
                    className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[11.5px] font-medium transition-all ${
                      active
                        ? 'bg-surface text-main shadow-[var(--shadow-card)]'
                        : 'text-muted hover:text-main'
                    }`}
                  >
                    <Icon size={15} weight={active ? 'fill' : 'regular'} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {renderInspectorContent(inspectorTab)}
          </div>
        </aside>

        {mobileTab !== 'chat' ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-6 lg:hidden">
            {renderInspectorContent(mobileTab)}
          </div>
        ) : null}
      </main>

      {/* Mobile Bottom Dock */}
      <nav
        aria-label="Разделы"
        className="shrink-0 border-t border-line bg-surface/95 px-2 pt-1.5 pb-[calc(6px+env(safe-area-inset-bottom,0px))] backdrop-blur-md lg:hidden"
      >
        <div className="grid grid-cols-5 gap-1">
          {[
            { id: 'chat' as const, label: 'Чат', icon: ChatCircleDots },
            { id: 'life' as const, label: 'Жизнь', icon: Pulse },
            { id: 'memory' as const, label: 'Память', icon: Brain },
            { id: 'news' as const, label: 'Новости', icon: Newspaper },
            { id: 'adaptation' as const, label: 'Стиль', icon: SlidersHorizontal },
          ].map((item) => {
            const Icon = item.icon;
            const active = mobileTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMobileTab(item.id);
                  if (item.id !== 'chat') setInspectorTab(item.id);
                }}
                className={`flex flex-col items-center gap-0.5 rounded-2xl py-1.5 text-[11.5px] font-medium transition-colors ${
                  active ? 'text-accent' : 'text-muted'
                }`}
              >
                <Icon size={20} weight={active ? 'fill' : 'regular'} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
