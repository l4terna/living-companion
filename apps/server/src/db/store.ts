import type {
  AdaptationEvent,
  AdaptationState,
  ChatMessage,
  FeedbackSignal,
  MemoryItem,
  MoodEvent,
  MoodState,
  NewsItem,
  StoryBeat,
  Storyline,
} from '@companion/contracts';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDefaultAdaptationState, PARAMETER_BOUNDS } from '../domain/adaptation-engine.js';
import { createInitialMemories } from '../domain/character-seed.js';
import { buildMoodState } from '../domain/mood-engine.js';
import { createInitialStorylines } from '../domain/storyline-engine.js';

export class CompanionStore {
  private readonly db: DatabaseSync;
  private inTransaction = false;

  constructor(databasePath: string) {
    if (databasePath !== ':memory:') {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    }
    this.db = new DatabaseSync(databasePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.seedIfEmpty();
  }

  close(): void {
    this.db.close();
  }

  /**
   * Runs a synchronous callback inside an atomic SQLite transaction (`BEGIN IMMEDIATE`).
   * Safe for nested calls within the same store instance.
   */
  transaction<T>(fn: () => T): T {
    if (this.inTransaction) {
      return fn();
    }
    this.inTransaction = true;
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback errors if connection is already closed
      }
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta_state (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        reply_to_message_id TEXT,
        attached_news_json TEXT NOT NULL,
        epistemic_tag TEXT NOT NULL,
        provenance_json TEXT,
        feedback_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        subject TEXT NOT NULL,
        entity_name TEXT NOT NULL,
        category TEXT NOT NULL,
        fact TEXT NOT NULL,
        importance INTEGER NOT NULL,
        provenance TEXT NOT NULL,
        source_message_id TEXT,
        superseded_by_id TEXT,
        explanation TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mood_events (
        id TEXT PRIMARY KEY,
        cause_type TEXT NOT NULL,
        cause_title TEXT NOT NULL,
        cause_detail TEXT NOT NULL,
        previous_label TEXT NOT NULL,
        next_label TEXT NOT NULL,
        valence_delta REAL NOT NULL,
        energy_delta REAL NOT NULL,
        valence_after REAL NOT NULL,
        energy_after REAL NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS storylines (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        status TEXT NOT NULL,
        current_stage INTEGER NOT NULL,
        total_stages INTEGER NOT NULL,
        summary TEXT NOT NULL,
        involved_friends_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS story_beats (
        id TEXT PRIMARY KEY,
        storyline_id TEXT NOT NULL,
        stage_index INTEGER NOT NULL,
        day_number INTEGER NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        involved_friends_json TEXT NOT NULL,
        valence_delta REAL NOT NULL,
        energy_delta REAL NOT NULL,
        continuity_note TEXT NOT NULL,
        shared_in_chat INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (storyline_id) REFERENCES storylines(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS news_items (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        source_name TEXT NOT NULL,
        url TEXT NOT NULL,
        scope TEXT NOT NULL,
        published_at TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        origin TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS adaptation_events (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        signal_summary TEXT NOT NULL,
        parameter TEXT NOT NULL,
        previous_value REAL NOT NULL,
        next_value REAL NOT NULL,
        clamped INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    // Additive migration for databases created before reply_to_message_id existed
    const cols = this.db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'reply_to_message_id')) {
      this.db.exec('ALTER TABLE messages ADD COLUMN reply_to_message_id TEXT;');
    }

    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_reply_to
        ON messages(reply_to_message_id) WHERE reply_to_message_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_story_beats_storyline
        ON story_beats(storyline_id, stage_index);
      CREATE INDEX IF NOT EXISTS idx_news_published
        ON news_items(published_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memories_active
        ON memories(superseded_by_id, importance DESC);
    `);
  }

  private seedIfEmpty(): void {
    const existingDay = this.getMeta<number>('day_number');
    if (existingDay !== null) return;

    this.transaction(() => {
      if (this.getMeta<number>('day_number') !== null) return;

      const nowIso = new Date().toISOString();
      this.setMeta('day_number', 1, nowIso);
      this.setMeta('last_activity_at', nowIso, nowIso);

      const initialMood = buildMoodState(24, 62, nowIso);
      this.setMeta('mood_state', initialMood, nowIso);
      this.insertMoodEvent({
        id: 'mood-init-1',
        causeType: 'system_init',
        causeTitle: 'Утро в мастерской на Петроградке',
        causeDetail:
          'Заварил свежий фильтр-кофе, поставил сторону джазовой пластинки — спокойный, тёплый настрой.',
        previousLabel: 'calm',
        nextLabel: initialMood.label,
        valenceDelta: 24,
        energyDelta: 12,
        valenceAfter: initialMood.valence,
        energyAfter: initialMood.energy,
        createdAt: nowIso,
      });

      const initialAdaptation = createDefaultAdaptationState(nowIso);
      this.setMeta('adaptation_params', initialAdaptation.parameters, nowIso);
      this.setMeta('adaptation_topics', initialAdaptation.topicWeights, nowIso);

      for (const mem of createInitialMemories(nowIso)) {
        this.insertMemory(mem);
      }

      for (const line of createInitialStorylines(nowIso)) {
        this.upsertStoryline(line);
        for (const beat of line.beats) {
          this.insertStoryBeat(beat);
        }
      }

      this.insertMessage({
        id: 'msg-welcome-ilya',
        role: 'assistant',
        content:
          'Привет! Я Илья, сижу у себя в мастерской на Петроградке — только что допил утренний фильтр и разбираюсь с одним старым японским проигрывателем Micro Seiki 77-го года.\n\nЕсли хочешь, расскажи немного о себе или о том, чем живёшь сейчас. А можем обсудить сегодняшние новости Петербурга или мои споры с друзьями — как тебе ближе.',
        createdAt: nowIso,
        replyToMessageId: null,
        attachedNews: [],
        epistemicTag: 'fictional_life',
        provenance: {
          engine: 'local_companion',
          modelLabel: 'Стартовая реплика персонажа',
          moodAtReply: initialMood.label,
          moodEffectSummary: `${initialMood.labelRu}: ${initialMood.influenceOnReplies}`,
          appliedTraits: [
            'Спокойная самоирония и тёплый, но не приторный тон',
            'Любовь к тактильным вещам, деталям и медленным ремёслам',
          ],
          usedMemoryIds: ['mem-seed-1'],
          usedMemorySummaries: [
            'Мастерская Ильи находится на Петроградской стороне, на углу Большого проспекта и Бармалеевой.',
          ],
          referencedStoryBeatTitle: 'В мастерскую принесли уставший Micro Seiki 1977 года',
          referencedNewsIds: [],
          adaptationSnapshot: initialAdaptation.parameters,
          epistemicTag: 'fictional_life',
          newMemoriesCount: 0,
        },
        feedbackGiven: [],
      });
    });
  }

  getMeta<T>(key: string): T | null {
    const row = this.db.prepare('SELECT value_json FROM meta_state WHERE key = ?').get(key) as
      | { value_json: string }
      | undefined;
    return row ? (JSON.parse(row.value_json) as T) : null;
  }

  setMeta(key: string, value: unknown, nowIso: string): void {
    this.db
      .prepare(
        `INSERT INTO meta_state (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), nowIso);
  }

  getDayNumber(): number {
    return this.getMeta<number>('day_number') ?? 1;
  }

  setDayNumber(day: number, nowIso: string): void {
    this.setMeta('day_number', day, nowIso);
  }

  getLastActivityAt(): string | null {
    return this.getMeta<string>('last_activity_at');
  }

  setLastActivityAt(nowIso: string): void {
    this.setMeta('last_activity_at', nowIso, nowIso);
  }

  getMood(): MoodState {
    return this.getMeta<MoodState>('mood_state') ?? buildMoodState(20, 60, new Date().toISOString());
  }

  saveMood(mood: MoodState): void {
    this.setMeta('mood_state', mood, mood.updatedAt);
  }

  insertMoodEvent(event: MoodEvent): void {
    this.db
      .prepare(
        `INSERT INTO mood_events (
          id, cause_type, cause_title, cause_detail, previous_label, next_label,
          valence_delta, energy_delta, valence_after, energy_after, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.id,
        event.causeType,
        event.causeTitle,
        event.causeDetail,
        event.previousLabel,
        event.nextLabel,
        event.valenceDelta,
        event.energyDelta,
        event.valenceAfter,
        event.energyAfter,
        event.createdAt,
      );
  }

  listMoodEvents(limit = 20): MoodEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM mood_events ORDER BY rowid DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      causeType: r.cause_type as MoodEvent['causeType'],
      causeTitle: String(r.cause_title),
      causeDetail: String(r.cause_detail),
      previousLabel: r.previous_label as MoodEvent['previousLabel'],
      nextLabel: r.next_label as MoodEvent['nextLabel'],
      valenceDelta: Number(r.valence_delta),
      energyDelta: Number(r.energy_delta),
      valenceAfter: Number(r.valence_after),
      energyAfter: Number(r.energy_after),
      createdAt: String(r.created_at),
    }));
  }

  private mapMessageRow(r: Record<string, unknown>): ChatMessage {
    return {
      id: String(r.id),
      role: r.role as ChatMessage['role'],
      content: String(r.content),
      replyToMessageId: r.reply_to_message_id ? String(r.reply_to_message_id) : null,
      attachedNews: JSON.parse(String(r.attached_news_json)) as NewsItem[],
      epistemicTag: r.epistemic_tag as ChatMessage['epistemicTag'],
      provenance: r.provenance_json ? JSON.parse(String(r.provenance_json)) : null,
      feedbackGiven: JSON.parse(String(r.feedback_json)) as FeedbackSignal[],
      createdAt: String(r.created_at),
    };
  }

  listMessages(): ChatMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM messages ORDER BY rowid ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMessageRow(r));
  }

  listRecentMessages(limit = 14): ChatMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM messages ORDER BY rowid DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.reverse().map((r) => this.mapMessageRow(r));
  }

  getMessageById(id: string): ChatMessage | null {
    const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapMessageRow(row) : null;
  }

  findReplyByUserMessageId(userMessageId: string): ChatMessage | null {
    const row = this.db
      .prepare('SELECT * FROM messages WHERE reply_to_message_id = ? LIMIT 1')
      .get(userMessageId) as Record<string, unknown> | undefined;
    return row ? this.mapMessageRow(row) : null;
  }

  insertMessage(msg: ChatMessage): void {
    this.db
      .prepare(
        `INSERT INTO messages (
          id, role, content, reply_to_message_id, attached_news_json, epistemic_tag, provenance_json, feedback_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        msg.id,
        msg.role,
        msg.content,
        msg.replyToMessageId ?? null,
        JSON.stringify(msg.attachedNews),
        msg.epistemicTag,
        msg.provenance ? JSON.stringify(msg.provenance) : null,
        JSON.stringify(msg.feedbackGiven),
        msg.createdAt,
      );
  }

  appendMessageFeedback(messageId: string, signal: FeedbackSignal): boolean {
    const msg = this.getMessageById(messageId);
    if (!msg || msg.feedbackGiven.includes(signal)) return false;
    const updated = [...msg.feedbackGiven, signal];
    this.db
      .prepare('UPDATE messages SET feedback_json = ? WHERE id = ?')
      .run(JSON.stringify(updated), messageId);
    return true;
  }

  listMemories(): MemoryItem[] {
    const rows = this.db
      .prepare('SELECT * FROM memories ORDER BY importance DESC, rowid DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      subject: r.subject as MemoryItem['subject'],
      entityName: String(r.entity_name),
      category: String(r.category),
      fact: String(r.fact),
      importance: Number(r.importance),
      provenance: r.provenance as MemoryItem['provenance'],
      sourceMessageId: r.source_message_id ? String(r.source_message_id) : null,
      supersededById: r.superseded_by_id ? String(r.superseded_by_id) : null,
      explanation: r.explanation ? String(r.explanation) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  insertMemory(item: MemoryItem): void {
    this.db
      .prepare(
        `INSERT INTO memories (
          id, subject, entity_name, category, fact, importance, provenance,
          source_message_id, superseded_by_id, explanation, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        item.id,
        item.subject,
        item.entityName,
        item.category,
        item.fact,
        item.importance,
        item.provenance,
        item.sourceMessageId,
        item.supersededById,
        item.explanation,
        item.createdAt,
        item.updatedAt,
      );
  }

  markMemorySuperseded(
    oldId: string,
    supersededById: string,
    explanation: string,
    nowIso: string,
  ): void {
    this.db
      .prepare(
        'UPDATE memories SET superseded_by_id = ?, explanation = ?, updated_at = ? WHERE id = ?',
      )
      .run(supersededById, explanation, nowIso, oldId);
  }

  upsertStoryline(line: Storyline): void {
    this.db
      .prepare(
        `INSERT INTO storylines (
          id, title, category, status, current_stage, total_stages, summary, involved_friends_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          current_stage = excluded.current_stage,
          summary = excluded.summary,
          updated_at = excluded.updated_at`,
      )
      .run(
        line.id,
        line.title,
        line.category,
        line.status,
        line.currentStage,
        line.totalStages,
        line.summary,
        JSON.stringify(line.involvedFriends),
        line.updatedAt,
      );
  }

  insertStoryBeat(beat: StoryBeat): void {
    this.db
      .prepare(
        `INSERT INTO story_beats (
          id, storyline_id, stage_index, day_number, title, summary, involved_friends_json,
          valence_delta, energy_delta, continuity_note, shared_in_chat, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        beat.id,
        beat.storylineId,
        beat.stageIndex,
        beat.dayNumber,
        beat.title,
        beat.summary,
        JSON.stringify(beat.involvedFriends),
        beat.valenceDelta,
        beat.energyDelta,
        beat.continuityNote,
        beat.sharedInChat ? 1 : 0,
        beat.createdAt,
      );
  }

  markStoryBeatShared(beatId: string): void {
    this.db.prepare('UPDATE story_beats SET shared_in_chat = 1 WHERE id = ?').run(beatId);
  }

  listStorylines(): Storyline[] {
    const lineRows = this.db
      .prepare('SELECT * FROM storylines ORDER BY rowid ASC')
      .all() as Array<Record<string, unknown>>;
    const beatRows = this.db
      .prepare('SELECT * FROM story_beats ORDER BY stage_index ASC, rowid ASC')
      .all() as Array<Record<string, unknown>>;

    const beatsByLine = new Map<string, StoryBeat[]>();
    for (const r of beatRows) {
      const beat: StoryBeat = {
        id: String(r.id),
        storylineId: String(r.storyline_id),
        stageIndex: Number(r.stage_index),
        dayNumber: Number(r.day_number),
        title: String(r.title),
        summary: String(r.summary),
        involvedFriends: JSON.parse(String(r.involved_friends_json)) as string[],
        valenceDelta: Number(r.valence_delta),
        energyDelta: Number(r.energy_delta),
        continuityNote: String(r.continuity_note),
        sharedInChat: Number(r.shared_in_chat) === 1,
        createdAt: String(r.created_at),
      };
      const arr = beatsByLine.get(beat.storylineId) ?? [];
      arr.push(beat);
      beatsByLine.set(beat.storylineId, arr);
    }

    return lineRows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      category: r.category as Storyline['category'],
      status: r.status as Storyline['status'],
      currentStage: Number(r.current_stage),
      totalStages: Number(r.total_stages),
      summary: String(r.summary),
      involvedFriends: JSON.parse(String(r.involved_friends_json)) as string[],
      beats: beatsByLine.get(String(r.id)) ?? [],
      updatedAt: String(r.updated_at),
    }));
  }

  listNews(): NewsItem[] {
    const rows = this.db
      .prepare('SELECT * FROM news_items ORDER BY published_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const origin = r.origin as NewsItem['origin'];
      return {
        id: String(r.id),
        title: String(r.title),
        summary: String(r.summary),
        sourceName: String(r.source_name),
        url: String(r.url),
        scope: r.scope as NewsItem['scope'],
        publishedAt: String(r.published_at),
        fetchedAt: String(r.fetched_at),
        origin,
        verified: origin !== 'sample_fallback',
      };
    });
  }

  replaceNews(items: NewsItem[]): void {
    this.transaction(() => {
      this.db.exec('DELETE FROM news_items;');
      const stmt = this.db.prepare(
        `INSERT INTO news_items (
          id, title, summary, source_name, url, scope, published_at, fetched_at, origin
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of items) {
        stmt.run(
          item.id,
          item.title,
          item.summary,
          item.sourceName,
          item.url,
          item.scope,
          item.publishedAt,
          item.fetchedAt,
          item.origin,
        );
      }
    });
  }

  getAdaptationState(): AdaptationState {
    const nowIso = new Date().toISOString();
    const fallback = createDefaultAdaptationState(nowIso);
    const params =
      this.getMeta<AdaptationState['parameters']>('adaptation_params') ?? fallback.parameters;
    const topics =
      this.getMeta<AdaptationState['topicWeights']>('adaptation_topics') ?? fallback.topicWeights;
    const recentEvents = this.listAdaptationEvents(30);
    return {
      parameters: params,
      topicWeights: topics,
      bounds: PARAMETER_BOUNDS,
      recentEvents,
      updatedAt: recentEvents[0]?.createdAt ?? nowIso,
    };
  }

  saveAdaptationState(state: AdaptationState, newEvents: AdaptationEvent[]): void {
    this.transaction(() => {
      this.setMeta('adaptation_params', state.parameters, state.updatedAt);
      this.setMeta('adaptation_topics', state.topicWeights, state.updatedAt);
      const stmt = this.db.prepare(
        `INSERT INTO adaptation_events (
          id, source, signal_summary, parameter, previous_value, next_value, clamped, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const ev of newEvents) {
        stmt.run(
          ev.id,
          ev.source,
          ev.signalSummary,
          ev.parameter,
          ev.previousValue,
          ev.nextValue,
          ev.clamped ? 1 : 0,
          ev.createdAt,
        );
      }
    });
  }

  listAdaptationEvents(limit = 30): AdaptationEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM adaptation_events ORDER BY rowid DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      source: r.source as AdaptationEvent['source'],
      signalSummary: String(r.signal_summary),
      parameter: String(r.parameter),
      previousValue: Number(r.previous_value),
      nextValue: Number(r.next_value),
      clamped: Number(r.clamped) === 1,
      createdAt: String(r.created_at),
    }));
  }
}
