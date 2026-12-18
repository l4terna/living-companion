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
import { CHARACTER_IDENTITY } from '../domain/character-seed.js';
import {
  extractMemoriesDeterministically,
  extractMemoriesFromMessage,
  planMemoryMerge,
} from '../domain/memory-extractor.js';
import { analyzeUserMessageMoodImpact, applyMoodShift } from '../domain/mood-engine.js';
import {
  buildReplyProvenance,
  composeTurnContext,
  formatRecentHistoryForLlm,
} from '../domain/prompt-composer.js';
import { advanceNextStoryline } from '../domain/storyline-engine.js';
import { LlmClient, LlmServiceError } from '../integrations/llm-client.js';
import { generateLocalCompanionReply } from '../integrations/local-engine.js';
import type { NewsService } from '../integrations/news-service.js';

export class CompanionService {
  constructor(
    private readonly store: CompanionStore,
    private readonly llmClient: LlmClient,
    private readonly newsService: NewsService,
  ) {}

  async getSnapshot(refreshNews = false): Promise<CompanionStateSnapshot> {
    const news = await this.newsService.getSnapshot(refreshNews);
    return {
      dayNumber: this.store.getDayNumber(),
      engineInfo: this.llmClient.getEngineInfo(),
      identity: CHARACTER_IDENTITY,
      mood: this.store.getMood(),
      moodHistory: this.store.listMoodEvents(20),
      memories: this.store.listMemories(),
      storylines: this.store.listStorylines(),
      news,
      adaptation: this.store.getAdaptationState(),
      messages: this.store.listMessages(),
    };
  }

  /**
   * Sends a user message safely:
   * 1. Persists the user's message in SQLite FIRST so external LLM failures NEVER lose conversation history.
   * 2. Runs memory extraction, mood transition, and conversation-driven adaptation.
   * 3. Generates Ilya's reply (external LLM if configured, or built-in local companion engine).
   */
  async sendMessage(params: {
    content: string;
    newsId?: string;
    simulateFailure?: boolean;
  }): Promise<{
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    snapshot: CompanionStateSnapshot;
  }> {
    const nowIso = new Date().toISOString();
    const attachedNews = this.resolveNewsAttachment(params.newsId);

    const userMessage: ChatMessage = {
      id: `msg-u-${crypto.randomUUID().slice(0, 8)}`,
      role: 'user',
      content: params.content,
      createdAt: nowIso,
      attachedNews,
      epistemicTag: attachedNews.length > 0 ? 'verified_news' : 'conversation',
      provenance: null,
      feedbackGiven: [],
    };

    // Persist BEFORE calling any external service!
    this.store.insertMessage(userMessage);

    return this.generateReplyForPersistedUserMessage(userMessage, attachedNews, Boolean(params.simulateFailure));
  }

  async retryMessage(params: {
    userMessageId: string;
    newsId?: string;
    simulateFailure?: boolean;
  }): Promise<{
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    snapshot: CompanionStateSnapshot;
  }> {
    const existing = this.store.getMessageById(params.userMessageId);
    if (!existing || existing.role !== 'user') {
      throw new Error('Исходное сообщение пользователя не найдено.');
    }
    const attachedNews =
      existing.attachedNews.length > 0
        ? existing.attachedNews
        : this.resolveNewsAttachment(params.newsId);

    return this.generateReplyForPersistedUserMessage(existing, attachedNews, Boolean(params.simulateFailure));
  }

  private async generateReplyForPersistedUserMessage(
    userMessage: ChatMessage,
    attachedNews: NewsItem[],
    simulateFailure: boolean,
  ): Promise<{
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    snapshot: CompanionStateSnapshot;
  }> {
    const nowIso = new Date().toISOString();

    // 1. Simulate external LLM outage if explicitly requested for verification
    if (simulateFailure) {
      throw new LlmServiceError(
        'Имитация сбоя внешнего сервиса генерации: ваше сообщение и вся история надёжно сохранены. Нажмите «Повторить».',
        'simulated_failure',
        true,
      );
    }

    // 2. Fast deterministic memory extraction (0ms) so newly shared facts immediately ground the reply,
    //    while deeper LLM memory extraction runs concurrently with reply generation below (zero added latency).
    const existingMemories = this.store.listMemories();
    const fastDrafts = extractMemoriesDeterministically(userMessage.content);
    const fastMerge = planMemoryMerge(
      existingMemories,
      fastDrafts,
      userMessage.id,
      'user_chat',
      nowIso,
    );
    for (const item of fastMerge.toInsert) {
      this.store.insertMemory(item);
    }
    for (const upd of fastMerge.supersededUpdates) {
      this.store.markMemorySuperseded(upd.oldId, upd.supersededById, upd.explanation, nowIso);
    }

    // 3. Mood update from conversation / news
    const currentMood = this.store.getMood();
    const moodSignal =
      attachedNews.length > 0
        ? {
            valenceDelta: -2,
            energyDelta: 5,
            causeTitle: `Обсуждение новости: ${attachedNews[0]!.sourceName}`,
            causeDetail: `Собеседник принёс новость «${attachedNews[0]!.title}» — Илья переключился на вдумчивое обсуждение реальных событий.`,
          }
        : analyzeUserMessageMoodImpact(userMessage.content);

    let updatedMood = currentMood;
    if (moodSignal) {
      const shifted = applyMoodShift(currentMood, {
        causeType: attachedNews.length > 0 ? 'news_reaction' : 'user_message',
        causeTitle: moodSignal.causeTitle,
        causeDetail: moodSignal.causeDetail,
        valenceDelta: moodSignal.valenceDelta,
        energyDelta: moodSignal.energyDelta,
        nowIso,
      });
      updatedMood = shifted.nextMood;
      this.store.saveMood(updatedMood);
      this.store.insertMoodEvent(shifted.event);
    }

    // 4. Adaptation update from conversation signals
    const currentAdaptation = this.store.getAdaptationState();
    const adapted = detectConversationAdaptationSignals(
      userMessage.content,
      currentAdaptation,
      attachedNews.length > 0,
      nowIso,
    );
    if (adapted.events.length > 0) {
      this.store.saveAdaptationState(adapted.nextState, adapted.events);
    }

    // 5. Compose strict 4-layer prompt & provenance
    const allMemories = this.store.listMemories();
    const storylines = this.store.listStorylines();
    const dayNumber = this.store.getDayNumber();

    const turnContext = composeTurnContext({
      identity: CHARACTER_IDENTITY,
      mood: updatedMood,
      memories: allMemories,
      storylines,
      adaptation: adapted.nextState,
      userText: userMessage.content,
      attachedNews,
      dayNumber,
    });

    // 6. Generate reply (live LLM if configured, else built-in local companion engine).
    //    When external LLM is enabled, run deeper LLM memory extraction in parallel with reply generation.
    let replyText: string;
    let totalNewMemories = fastMerge.toInsert.length;
    const engineInfo = this.llmClient.getEngineInfo();

    if (this.llmClient.isExternalEnabled()) {
      const history = formatRecentHistoryForLlm(this.store.listMessages(), 14);
      const llmMemoryPromise =
        userMessage.content.length >= 16
          ? extractMemoriesFromMessage(userMessage.content, this.llmClient).catch(() => [])
          : Promise.resolve([]);

      const [generatedReply, llmDrafts] = await Promise.all([
        this.llmClient.completeChat([
          { role: 'system', content: turnContext.systemPrompt },
          ...history,
        ]),
        llmMemoryPromise,
      ]);

      replyText = generatedReply;

      if (llmDrafts.length > 0) {
        const extraMerge = planMemoryMerge(
          this.store.listMemories(),
          llmDrafts,
          userMessage.id,
          'user_chat',
          nowIso,
        );
        for (const item of extraMerge.toInsert) {
          this.store.insertMemory(item);
        }
        for (const upd of extraMerge.supersededUpdates) {
          this.store.markMemorySuperseded(upd.oldId, upd.supersededById, upd.explanation, nowIso);
        }
        totalNewMemories += extraMerge.toInsert.length;
      }
    } else {
      replyText = generateLocalCompanionReply({
        userText: userMessage.content,
        identity: CHARACTER_IDENTITY,
        mood: updatedMood,
        context: turnContext,
        adaptation: adapted.nextState,
        newlyExtractedFacts: fastMerge.toInsert,
        allMemories,
      });
    }

    if (turnContext.freshStoryBeat) {
      this.store.markStoryBeatShared(turnContext.freshStoryBeat.id);
    }

    const provenance = buildReplyProvenance({
      engine: engineInfo.mode,
      modelLabel: engineInfo.modelLabel,
      mood: updatedMood,
      context: turnContext,
      adaptation: adapted.nextState,
      newMemoriesCount: totalNewMemories,
    });

    const assistantMessage: ChatMessage = {
      id: `msg-a-${crypto.randomUUID().slice(0, 8)}`,
      role: 'assistant',
      content: replyText,
      createdAt: new Date().toISOString(),
      attachedNews,
      epistemicTag: turnContext.epistemicTag,
      provenance,
      feedbackGiven: [],
    };

    this.store.insertMessage(assistantMessage);

    const snapshot = await this.getSnapshot(false);
    return { userMessage, assistantMessage, snapshot };
  }

  /**
   * Simulates time passing between conversations:
   * advances a character/friend storyline, logs continuity & memories,
   * shifts Ilya's mood because of the life event, and optionally lets Ilya proactively reach out!
   */
  async advanceDay(preferredStorylineId?: string): Promise<{
    snapshot: CompanionStateSnapshot;
    proactiveMessage: ChatMessage | null;
    advancedBeatTitle: string | null;
  }> {
    const nowIso = new Date().toISOString();
    const nextDay = this.store.getDayNumber() + 1;
    this.store.setDayNumber(nextDay, nowIso);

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
          id: `mem-story-${crypto.randomUUID().slice(0, 8)}`,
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

      // Ilya proactively shares the update in chat according to his initiative
      const adaptation = this.store.getAdaptationState();
      const userName = this.findUserName();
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
      const engineInfo = this.llmClient.getEngineInfo();

      proactiveMessage = {
        id: `msg-proactive-${crypto.randomUUID().slice(0, 8)}`,
        role: 'assistant',
        content: body,
        createdAt: nowIso,
        attachedNews: [],
        epistemicTag: 'fictional_life',
        provenance: {
          engine: engineInfo.mode,
          modelLabel: 'Инициативное сообщение между диалогами',
          moodAtReply: shifted.nextMood.label,
          moodEffectSummary: `${shifted.nextMood.labelRu}: ${shifted.nextMood.influenceOnReplies}`,
          appliedTraits: [CHARACTER_IDENTITY.stableTraits[0]!, CHARACTER_IDENTITY.stableTraits[4]!],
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
    } else {
      // All storylines resolved — small natural day-to-day mood settle
      const currentMood = this.store.getMood();
      const shifted = applyMoodShift(currentMood, {
        causeType: 'time_passage',
        causeTitle: `Новый день в Петербурге (День ${nextDay})`,
        causeDetail: 'Спокойное утро на Петроградке, выспался и сварил свежий кофе — настроение выровнялось.',
        valenceDelta: currentMood.valence < 15 ? 8 : 0,
        energyDelta: currentMood.energy < 60 ? 15 : 0,
        nowIso,
      });
      this.store.saveMood(shifted.nextMood);
      this.store.insertMoodEvent(shifted.event);
    }

    const snapshot = await this.getSnapshot(false);
    return { snapshot, proactiveMessage, advancedBeatTitle };
  }

  async submitFeedback(messageId: string, signal: FeedbackSignal): Promise<CompanionStateSnapshot> {
    const nowIso = new Date().toISOString();
    const msg = this.store.getMessageById(messageId);
    if (!msg) throw new Error('Сообщение не найдено.');

    this.store.appendMessageFeedback(messageId, signal);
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

    return this.getSnapshot(false);
  }

  async updateAdaptation(input: UpdateAdaptationRequest): Promise<CompanionStateSnapshot> {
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
    return this.getSnapshot(false);
  }

  async resetAdaptation(): Promise<CompanionStateSnapshot> {
    const nowIso = new Date().toISOString();
    const current = this.store.getAdaptationState();
    const defaults = createDefaultAdaptationState(nowIso);
    const resetEvent: AdaptationEvent = {
      id: `adapt-reset-${crypto.randomUUID().slice(0, 8)}`,
      source: 'reset',
      signalSummary: 'Сброс параметров адаптации и весов тем к исходным значениям',
      parameter: 'all',
      previousValue: current.parameters.initiative,
      nextValue: defaults.parameters.initiative,
      clamped: false,
      createdAt: nowIso,
    };
    this.store.saveAdaptationState(defaults, [resetEvent]);
    return this.getSnapshot(false);
  }

  private resolveNewsAttachment(newsId?: string): NewsItem[] {
    if (!newsId) return [];
    const found = this.store.listNews().find((n) => n.id === newsId);
    return found ? [found] : [];
  }

  private findUserName(): string | null {
    const nameFact = this.store
      .listMemories()
      .find((m) => m.subject === 'user' && m.category === 'имя' && m.supersededById === null);
    if (!nameFact) return null;
    const match = nameFact.fact.match(/зовут\s+([А-ЯЁA-Z][а-яёa-z-]+)/iu);
    return match?.[1] ?? null;
  }
}
