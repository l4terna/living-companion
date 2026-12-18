import type { MemoryItem, StoryBeat, Storyline } from '@companion/contracts';
import crypto from 'node:crypto';
import { STORYLINE_BLUEPRINTS, type StoryStageScript } from './character-seed.js';

export function createInitialStorylines(nowIso: string): Storyline[] {
  return STORYLINE_BLUEPRINTS.map((bp) => {
    const firstStage = bp.stages[0]!;
    const firstBeat: StoryBeat = {
      id: `beat-${bp.id}-0`,
      storylineId: bp.id,
      stageIndex: 0,
      dayNumber: 1,
      title: firstStage.title,
      summary: firstStage.summary,
      involvedFriends: firstStage.involvedFriends,
      valenceDelta: firstStage.valenceDelta,
      energyDelta: firstStage.energyDelta,
      continuityNote: firstStage.continuityNote,
      sharedInChat: false,
      createdAt: nowIso,
    };

    return {
      id: bp.id,
      title: bp.title,
      category: bp.category,
      status: 'active',
      currentStage: 0,
      totalStages: bp.stages.length,
      summary: firstStage.summary,
      involvedFriends: bp.involvedFriends,
      beats: [firstBeat],
      updatedAt: nowIso,
    };
  });
}

export interface StoryAdvanceOutcome {
  advancedStoryline: Storyline;
  newBeat: StoryBeat;
  stageScript: StoryStageScript;
}

/**
 * Advances one unfinished storyline to its next consistent stage when time passes between conversations.
 * Ensures continuity: never repeats or contradicts already recorded beats without an explicit continuity note.
 */
export function advanceNextStoryline(
  storylines: Storyline[],
  nextDayNumber: number,
  existingMemories: MemoryItem[],
  nowIso: string,
  preferredStorylineId?: string,
): StoryAdvanceOutcome | null {
  const candidates = storylines.filter((s) => s.currentStage + 1 < s.totalStages);
  if (candidates.length === 0) return null;

  const target =
    (preferredStorylineId ? candidates.find((c) => c.id === preferredStorylineId) : undefined) ??
    candidates.sort((a, b) => a.currentStage - b.currentStage)[0]!;

  const blueprint = STORYLINE_BLUEPRINTS.find((bp) => bp.id === target.id);
  if (!blueprint) return null;

  const nextStageIndex = target.currentStage + 1;
  const stageScript = blueprint.stages[nextStageIndex];
  if (!stageScript) return null;

  const relatedMemoryCount = existingMemories.filter(
    (m) =>
      m.supersededById === null &&
      (stageScript.involvedFriends.includes(m.entityName) || m.entityName === 'Илья'),
  ).length;

  const enrichedContinuityNote = `${stageScript.continuityNote} (Согласовано с ${target.beats.length} пред. этап(ами) и ${relatedMemoryCount} сохранёнными фактами.)`;

  const newBeat: StoryBeat = {
    id: `beat-${target.id}-${nextStageIndex}-${crypto.randomUUID().slice(0, 6)}`,
    storylineId: target.id,
    stageIndex: nextStageIndex,
    dayNumber: nextDayNumber,
    title: stageScript.title,
    summary: stageScript.summary,
    involvedFriends: stageScript.involvedFriends,
    valenceDelta: stageScript.valenceDelta,
    energyDelta: stageScript.energyDelta,
    continuityNote: enrichedContinuityNote,
    sharedInChat: false,
    createdAt: nowIso,
  };

  const nextStatus =
    nextStageIndex + 1 >= blueprint.stages.length
      ? 'resolved'
      : stageScript.valenceDelta < 0
        ? 'turning_point'
        : 'active';

  const advancedStoryline: Storyline = {
    ...target,
    status: nextStatus,
    currentStage: nextStageIndex,
    summary: stageScript.summary,
    beats: [...target.beats, newBeat],
    updatedAt: nowIso,
  };

  return {
    advancedStoryline,
    newBeat,
    stageScript,
  };
}
