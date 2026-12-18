import type {
  ChatMessage,
  CompanionStateSnapshot,
  FeedbackSignal,
  NewsFeedSnapshot,
  UpdateAdaptationRequest,
} from '@companion/contracts';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly persistedUserMessageId: string | null = null,
    public readonly snapshot: CompanionStateSnapshot | null = null,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new ApiRequestError(
      typeof payload.message === 'string'
        ? payload.message
        : `Ошибка запроса (HTTP ${response.status})`,
      response.status,
      typeof payload.error === 'string' ? payload.error : 'request_failed',
      typeof payload.persistedUserMessageId === 'string' ? payload.persistedUserMessageId : null,
      (payload.snapshot as CompanionStateSnapshot | undefined) ?? null,
    );
  }
  return payload as T;
}

export const api = {
  getState(refreshNews = false): Promise<CompanionStateSnapshot> {
    return requestJson<CompanionStateSnapshot>(`/api/state${refreshNews ? '?refreshNews=1' : ''}`);
  },

  refreshNews(): Promise<{ news: NewsFeedSnapshot }> {
    return requestJson<{ news: NewsFeedSnapshot }>('/api/news/refresh', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  sendMessage(body: {
    content: string;
    newsId?: string;
    simulateFailure?: boolean;
  }): Promise<{
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    snapshot: CompanionStateSnapshot;
  }> {
    return requestJson('/api/messages', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  retryMessage(body: {
    userMessageId: string;
    newsId?: string;
    simulateFailure?: boolean;
  }): Promise<{
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    snapshot: CompanionStateSnapshot;
  }> {
    return requestJson('/api/messages/retry', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  advanceDay(storylineId?: string): Promise<{
    snapshot: CompanionStateSnapshot;
    proactiveMessage: ChatMessage | null;
    advancedBeatTitle: string | null;
  }> {
    return requestJson('/api/storylines/advance', {
      method: 'POST',
      body: JSON.stringify(storylineId ? { storylineId } : {}),
    });
  },

  submitFeedback(messageId: string, signal: FeedbackSignal): Promise<{ snapshot: CompanionStateSnapshot }> {
    return requestJson('/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ messageId, signal }),
    });
  },

  updateAdaptation(body: UpdateAdaptationRequest): Promise<{ snapshot: CompanionStateSnapshot }> {
    return requestJson('/api/adaptation', {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  resetAdaptation(): Promise<{ snapshot: CompanionStateSnapshot }> {
    return requestJson('/api/adaptation/reset', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },
};
