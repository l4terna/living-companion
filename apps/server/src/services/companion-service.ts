import type {
  AdaptationEvent,
  ChatMessage,
  CompanionStateSnapshot,
  FeedbackSignal,
  MemoryItem,
  NewsItem,
  UpdateAdaptationRequest,
} from '@companion/contracts';
import crypto from 'node:crypto';
import type { CompanionStore } from '../db/store.js';
import {
  applyFeedbackSignal,
  applyParameterChanges,
  createDefaultAdaptationState,
  detectConversationAdaptationSignals,
} from '../domain/adaptation-engine.js';
import { CHARACTER_IDENTITY, resolveIdentityWithStorylines } from '../domain/character-seed.js';
import { BadRequestError, NotFoundError, ReplyGenerationError } from '../domain/errors.js';
import {
  combineTurnDrafts,
  extractMemoriesDeterministically,
  extractMemoriesWithLlm,
  extractUserNameFromMemories,
  planMemoryMerge,
} from '../domain/memory-extractor.js';
import { analyzeUserMessageMoodImpact, applyMoodShift } from '../domain/mood-engine.js';
import {
  buildReplyProvenance,
  composeTurnContext,
  formatRecentHistoryForLlm,
} from '../domain/prompt-composer.js';
import { advanceNextStoryline } from '../domain/storyline-engine.js';
import { LlmServiceError, type LlmGateway } from '../integrations/llm-client.js';
import { generateLocalCompanionReply } from '../integrations/local-engine.js';
import type { NewsService } from '../integrations/news-service.js';

const AUTO_ADVANCE_INACTIVITY_MS = 6 * 3600_000;

export class CompanionService {
  constructor(
    private readonly store: CompanionStore,
    private readonly llmClient: LlmGateway,
    private readonly newsService: NewsService,
  ) {}

  async getSnapshot(refreshNews = false): Promise<CompanionStateSnapshot> {
    this.maybeAdvanceFromElapsedTime();
    const news = await this.newsService.getSnapshot(refreshNews);
    const storylines = this.store.listStorylines();
    const resolvedIdentity = resolveIdentityWithStorylines(CHARACTER_IDENTITY, storylines);

    return {
      dayNumber: this.store.getDayNumber(),
      engineInfo: this.llmClient.getEngineInfo(),
      identity: resolvedIdentity,
      mood: this.store.getMood(),
      moodHistory: this.store.listMoodEvents(20),
      memories: this.store.listMemories(),
      storylines,
      news,
      adaptation: this.store.getAdaptationState(),
      messages: this.store.listMessages(),
    };
  }

  /**
   * Naturally progresses one storyline if >= 6 hours of real time passed since the last interaction.
   * Ensures stories genuinely evolve between sessions even without clicking «Новый день».
   */
  private maybeAdvanceFromElapsedTime(): void {
    const lastActivity = this.store.getLastActivityAt();
    if (!lastActivity) return;
    const elapsed = Date.now() - Date.parse(lastActivity);
    if (Number.isNaN(elapsed) || elapsed < AUTO_ADVANCE_INACTIVITY_MS) return;

    const hasUnfinished = this.store
      .listStorylines()
      .some((s) => s.currentStage + 1 < s.totalStages);
    if (!hasUnfinished) {
      this.store.setLastActivityAt(new Date().toISOString());
      return;
    }

    this.advanceDayInStore();
  }

  /**
   * Persist-first user message flow:
   * 1. Persists ONLY the user's message before any external LLM call (history is never lost on failure).
   * 2. Computes memory/mood/adaptation updates purely in memory, calls LLM, then commits ALL derived
   *    state + assistant reply in ONE atomic SQLite transaction (zero double-mutation on retry!).
   */
  async sendMessage(params: {
    content: string;
    newsId?: string;
  }): Promise<{
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    snapshot: CompanionStateSnapshot;
  }> {
    const nowIso = new Date().toISOString();
    const attachedNews = this.resolveNewsAttachment(params.newsId);

    const userMessage: ChatMessage = {
      id: `msg-u-${crypto.randomUUID()}`,
      role: 'user',
      content: params.content,
      createdAt: nowIso,
      replyToMessageId: null,
      attachedNews,
      epistemicTag: attachedNews.length > 0 ? 'verified_news' : 'conversation',
      provenance: null,
      feedbackGiven: [],
    };

    // Persist user message BEFORE external LLM call so outages never lose conversation history.
    this.store.transaction(() => {
      this.store.insertMessage(userMessage);
      this.store.setLastActivityAt(nowIso);
    });

    return this.generateReplyForPersistedUserMessage(userMessage, attachedNews);
  }

  /**
   * Strictly idempotent retry:
   * - If the user message already has a persisted assistant reply, returns it immediately without
   *   calling LLM again or re-mutating mood/adaptation/memory.
   * - Otherwise executes the pure-compute -> LLM -> atomic-commit pipeline cleanly.
   */
  async retryMessage(params: {
    userMessageId: string;
    newsId?: string;
  }): Promise<{
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    snapshot: CompanionStateSnapshot;
  }> {
    const existing = this.store.getMessageById(params.userMessageId);
    if (!existing) {
      throw new NotFoundError('Исходное сообщение пользователя не найдено.');
    }
    if (existing.role !== 'user') {
      throw new BadRequestError('Повторить генерацию можно только для сообщения пользователя.');
    }

    const existingReply = this.store.findReplyByUserMessageId(existing.id);
    if (existingReply) {
      const snapshot = await this.getSnapshot(false);
      return { userMessage: existing, assistantMessage: existingReply, snapshot };
    }

    const attachedNews =
      existing.attachedNews.length > 0
        ? existing.attachedNews
        : this.resolveNewsAttachment(params.newsId);

    return this.generateReplyForPersistedUserMessage(existing, attachedNews);
  }

  private async generateReplyForPersistedUserMessage(
    userMessage: ChatMessage,
    attachedNews: NewsItem[],
  ): Promise<{
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    snapshot: CompanionStateSnapshot;
  }> {
    const nowIso = new Date().toISOString();

    // 1. Pure in-memory preparation (NO DB mutations until reply succeeds!)
    const existingMemories = this.store.listMemories();
    const fastDrafts = extractMemoriesDeterministically(userMessage.content);
    const previewMerge = planMemoryMerge(
      existingMemories,
      fastDrafts,
      userMessage.id,
      'user_chat',
      nowIso,
    );
    const previewMemories = [
      ...existingMemories.map((m) => {
        const sup = previewMerge.supersededUpdates.find((u) => u.oldId === m.id);
        return sup
          ? { ...m, supersededById: sup.supersededById, explanation: sup.explanation }
          : m;
      }),
      ...previewMerge.toInsert,
    ];

    const currentMood = this.store.getMood();
    const moodSignal =
      attachedNews.length > 0
        ? {
            valenceDelta: -2,
            energyDelta: 5,
            causeTitle: `Обсуждение новости: ${attachedNews[0]!.sourceName}`,
            causeDetail: `Собеседник принёс новость «${attachedNews[0]!.title}» — Илья переключился на вдумчивое обсуждение.`,
          }
        : analyzeUserMessageMoodImpact(userMessage.content);

    const moodShift = applyMoodShift(currentMood, {
      causeType: attachedNews.length > 0 ? 'news_reaction' : 'user_message',
      causeTitle: moodSignal.causeTitle,
      causeDetail: moodSignal.causeDetail,
      valenceDelta: moodSignal.valenceDelta,
      energyDelta: moodSignal.energyDelta,
      nowIso,
    });

    const currentAdaptation = this.store.getAdaptationState();
    const adapted = detectConversationAdaptationSignals(
      userMessage.content,
      currentAdaptation,
      attachedNews.length > 0,
      nowIso,
    );

    const storylines = this.store.listStorylines();
    const resolvedIdentity = resolveIdentityWithStorylines(CHARACTER_IDENTITY, storylines);
    const dayNumber = this.store.getDayNumber();

    const turnContext = composeTurnContext({
      identity: resolvedIdentity,
      mood: moodShift.nextMood,
      memories: previewMemories,
      storylines,
      adaptation: adapted.nextState,
      userText: userMessage.content,
      attachedNews,
      dayNumber,
    });

    // 2. External or local reply generation (with clean AbortController cancellation for parallel memory call)
    const engineInfo = this.llmClient.getEngineInfo();
    let replyText: string;
    let finalDrafts = fastDrafts;

    if (this.llmClient.isExternalEnabled()) {
      const history = formatRecentHistoryForLlm(this.store.listRecentMessages(14), 14);
      const memoryAbort = new AbortController();
      const llmMemoryPromise =
        userMessage.content.length >= 16
          ? extractMemoriesWithLlm(userMessage.content, this.llmClient, memoryAbort.signal)
          : Promise.resolve([]);

      try {
        replyText = await this.llmClient.completeChat([
          { role: 'system', content: turnContext.systemPrompt },
          ...history,
        ]);
      } catch (err) {
        memoryAbort.abort();
        if (err instanceof LlmServiceError) {
          throw new ReplyGenerationError(err.message, err.code, userMessage.id, err.retryable);
        }
        throw new ReplyGenerationError(
          'Не удалось получить ответ от внешнего сервиса. Ваше сообщение сохранено.',
          'upstream_error',
          userMessage.id,
          true,
        );
      }

      const llmDrafts = await llmMemoryPromise;
      finalDrafts = combineTurnDrafts(fastDrafts, llmDrafts);
    } else {
      replyText = generateLocalCompanionReply({
        userText: userMessage.content,
        identity: resolvedIdentity,
        mood: moodShift.nextMood,
        context: turnContext,
        storylines,
        adaptation: adapted.nextState,
        newlyExtractedFacts: previewMerge.toInsert,
        allMemories: previewMemories,
      });
    }

    // 3. Single atomic SQLite commit for ALL derived state + assistant reply
    const finalMerge = planMemoryMerge(
      existingMemories,
      finalDrafts,
      userMessage.id,
      'user_chat',
      nowIso,
    );

    const provenance = buildReplyProvenance({
      engine: engineInfo.mode,
      modelLabel: engineInfo.modelLabel,
      mood: moodShift.nextMood,
      context: turnContext,
      adaptation: adapted.nextState,
      newMemoriesCount: finalMerge.toInsert.length,
    });

    const assistantMessage: ChatMessage = {
      id: `msg-a-${crypto.randomUUID()}`,
      role: 'assistant',
      content: replyText,
      createdAt: new Date().toISOString(),
      replyToMessageId: userMessage.id,
      attachedNews,
      epistemicTag: turnContext.epistemicTag,
      provenance,
      feedbackGiven: [],
    };

    const persistedReply = this.store.transaction(() => {
      // Final idempotency check inside the transaction against concurrent retries
      const raceReply = this.store.findReplyByUserMessageId(userMessage.id);
      if (raceReply) {
        return raceReply;
      }

      for (const item of finalMerge.toInsert) {
        this.store.insertMemory(item);
      }
      for (const upd of finalMerge.supersededUpdates) {
        this.store.markMemorySuperseded(upd.oldId, upd.supersededById, upd.explanation, nowIso);
      }

      this.store.saveMood(moodShift.nextMood);
      this.store.insertMoodEvent(moodShift.event);

      if (adapted.events.length > 0) {
        this.store.saveAdaptationState(adapted.nextState, adapted.events);
      }

      if (turnContext.freshStoryBeat) {
        this.store.markStoryBeatShared(turnContext.freshStoryBeat.id);
      }

      this.store.insertMessage(assistantMessage);
      this.store.setLastActivityAt(assistantMessage.createdAt);
      return assistantMessage;
    });

    const snapshot = await this.getSnapshot(false);
    return { userMessage, assistantMessage: persistedReply, snapshot };
  }

  /**
   * Advances time by one day atomically: progresses a character/friend storyline,
   * logs continuity & memories, shifts mood, and posts a proactive update when initiative >= 0.45.
   */
  async advanceDay(preferredStorylineId?: string): Promise<{
    snapshot: CompanionStateSnapshot;
    proactiveMessage: ChatMessage | null;
    advancedBeatTitle: string | null;
  }> {
    const { proactiveMessage, advancedBeatTitle } = this.advanceDayInStore(preferredStorylineId);
    const snapshot = await this.getSnapshot(false);
    return { snapshot, proactiveMessage, advancedBeatTitle };
  }

  private advanceDayInStore(preferredStorylineId?: string): {
    proactiveMessage: ChatMessage | null;
    advancedBeatTitle: string | null;
  } {
    return this.store.transaction(() => {
      const nowIso = new Date().toISOString();
      const nextDay = this.store.getDayNumber() + 1;
      this.store.setDayNumber(nextDay, nowIso);
      this.store.setLastActivityAt(nowIso);

      const storylines = this.store.listStorylines();
      const memories = this.store.listMemories();
      const outcome = advanceNextStoryline(
        storylines,
        nextDay,
        memories,
        nowIso,
        preferredStorylineId,
      );

      let proactiveMessage: ChatMessage | null = null;
      let advancedBeatTitle: string | null = null;

      if (outcome) {
        advancedBeatTitle = outcome.newBeat.title;
        this.store.upsertStoryline(outcome.advancedStoryline);
        this.store.insertStoryBeat(outcome.newBeat);

        if (outcome.stageScript.memoryFact) {
          const mf = outcome.stageScript.memoryFact;
          const factItem: MemoryItem = {
            id: `mem-story-${crypto.randomUUID()}`,
            subject: mf.subject,
            entityName: mf.entityName,
            category: mf.category,
            fact: mf.fact,
            importance: mf.importance,
            provenance: 'storyline_event',
            sourceMessageId: null,
            supersededById: null,
            explanation: outcome.newBeat.continuityNote,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          this.store.insertMemory(factItem);
        }

        const currentMood = this.store.getMood();
        const shifted = applyMoodShift(currentMood, {
          causeType: 'life_event',
          causeTitle: `Событие жизни (День ${nextDay}): ${outcome.newBeat.title}`,
          causeDetail: outcome.newBeat.summary,
          valenceDelta: outcome.newBeat.valenceDelta,
          energyDelta: outcome.newBeat.energyDelta,
          nowIso,
        });
        this.store.saveMood(shifted.nextMood);
        this.store.insertMoodEvent(shifted.event);

        const adaptation = this.store.getAdaptationState();
        // Respect initiative parameter: when user prefers low initiative (< 0.45),
        // story still evolves silently in "Жизнь" without pushing an unsolicited chat message.
        if (adaptation.parameters.initiative >= 0.45) {
          const userName = extractUserNameFromMemories(memories);
          const greeting = userName ? `${userName}, привет!` : 'Привет!';
          const moodLine =
            outcome.newBeat.valenceDelta < 0
              ? 'День сегодня выдался нервный, решил написать и чуть выдохнуть.'
              : 'Хорошие новости из моей жизни — не удержался и решил сразу рассказать.';

          const body =
            adaptation.parameters.verbosity <= 0.35
              ? `${greeting} Прошёл ещё один день. У меня сдвиг по истории «${outcome.advancedStoryline.title}»: ${outcome.newBeat.title}.`
              : `${greeting} ${moodLine}\n\n${outcome.newBeat.summary}\n\nА у тебя что нового за это время?`;

          this.store.markStoryBeatShared(outcome.newBeat.id);

          proactiveMessage = {
            id: `msg-proactive-${crypto.randomUUID()}`,
            role: 'assistant',
            content: body,
            createdAt: nowIso,
            replyToMessageId: null,
            attachedNews: [],
            epistemicTag: 'fictional_life',
            provenance: {
              engine: 'local_companion',
              modelLabel: 'Инициативное сообщение между диалогами',
              moodAtReply: shifted.nextMood.label,
              moodEffectSummary: `${shifted.nextMood.labelRu}: ${shifted.nextMood.influenceOnReplies}`,
              appliedTraits: [
                CHARACTER_IDENTITY.stableTraits[0]!,
                CHARACTER_IDENTITY.stableTraits[4]!,
              ],
              usedMemoryIds: [],
              usedMemorySummaries: [outcome.newBeat.continuityNote],
              referencedStoryBeatTitle: outcome.newBeat.title,
              referencedNewsIds: [],
              adaptationSnapshot: adaptation.parameters,
              epistemicTag: 'fictional_life',
              newMemoriesCount: outcome.stageScript.memoryFact ? 1 : 0,
            },
            feedbackGiven: [],
          };
          this.store.insertMessage(proactiveMessage);
        }
      } else {
        const currentMood = this.store.getMood();
        const shifted = applyMoodShift(currentMood, {
          causeType: 'time_passage',
          causeTitle: `Новый день в Петербурге (День ${nextDay})`,
          causeDetail:
            'Спокойное утро на Петроградке, выспался и сварил свежий кофе — настроение выровнялось.',
          valenceDelta: currentMood.valence < 15 ? 8 : 0,
          energyDelta: currentMood.energy < 60 ? 15 : 0,
          nowIso,
        });
        this.store.saveMood(shifted.nextMood);
        this.store.insertMoodEvent(shifted.event);
      }

      return { proactiveMessage, advancedBeatTitle };
    });
  }

  /**
   * Idempotent feedback application: only assistant messages accept feedback,
   * and repeating the same signal on the same message is a safe no-op.
   */
  async submitFeedback(messageId: string, signal: FeedbackSignal): Promise<CompanionStateSnapshot> {
    this.store.transaction(() => {
      const nowIso = new Date().toISOString();
      const msg = this.store.getMessageById(messageId);
      if (!msg) throw new NotFoundError('Сообщение не найдено.');
      if (msg.role !== 'assistant') {
        throw new BadRequestError('Обратную связь можно оставить только на ответ Ильи.');
      }

      const added = this.store.appendMessageFeedback(messageId, signal);
      if (!added) return;

      const currentAdaptation = this.store.getAdaptationState();
      const { nextState, events } = applyFeedbackSignal(currentAdaptation, signal, nowIso);
      if (events.length > 0) {
        this.store.saveAdaptationState(nextState, events);
      }

      if (signal === 'like') {
        const shifted = applyMoodShift(this.store.getMood(), {
          causeType: 'feedback',
          causeTitle: 'Тёплый отклик на реплику',
          causeDetail: 'Собеседник отметил, что подача попала в точку.',
          valenceDelta: 5,
          energyDelta: 3,
          nowIso,
        });
        this.store.saveMood(shifted.nextMood);
        this.store.insertMoodEvent(shifted.event);
      }
    });

    return this.getSnapshot(false);
  }

  async updateAdaptation(input: UpdateAdaptationRequest): Promise<CompanionStateSnapshot> {
    this.store.transaction(() => {
      const nowIso = new Date().toISOString();
      const current = this.store.getAdaptationState();
      const { nextState, events } = applyParameterChanges(
        current,
        input.parameters ?? {},
        input.topicWeights ?? {},
        'manual_preference',
        input.reason ?? 'Ручная настройка параметров общения пользователем',
        nowIso,
      );
      if (events.length > 0) {
        this.store.saveAdaptationState(nextState, events);
      }
    });
    return this.getSnapshot(false);
  }

  async resetAdaptation(): Promise<CompanionStateSnapshot> {
    this.store.transaction(() => {
      const nowIso = new Date().toISOString();
      const current = this.store.getAdaptationState();
      const defaults = createDefaultAdaptationState(nowIso);
      const resetEvent: AdaptationEvent = {
        id: `adapt-reset-${crypto.randomUUID()}`,
        source: 'reset',
        signalSummary: 'Сброс параметров адаптации и весов тем к исходным значениям',
        parameter: 'all',
        previousValue: current.parameters.initiative,
        nextValue: defaults.parameters.initiative,
        clamped: false,
        createdAt: nowIso,
      };
      this.store.saveAdaptationState(defaults, [resetEvent]);
    });
    return this.getSnapshot(false);
  }

  private resolveNewsAttachment(newsId?: string): NewsItem[] {
    if (!newsId) return [];
    const found = this.store.listNews().find((n) => n.id === newsId);
    return found ? [found] : [];
  }
}
