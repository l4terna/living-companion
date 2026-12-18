import { z } from 'zod';

export const StorylineStatusSchema = z.enum(['active', 'turning_point', 'resolved']);
export type StorylineStatus = z.infer<typeof StorylineStatusSchema>;

export const StoryBeatSchema = z.object({
  id: z.string().min(1),
  storylineId: z.string().min(1),
  stageIndex: z.number().int().min(0),
  dayNumber: z.number().int().min(1),
  title: z.string().min(1),
  summary: z.string().min(1),
  involvedFriends: z.array(z.string()),
  valenceDelta: z.number(),
  energyDelta: z.number(),
  continuityNote: z.string().min(1),
  sharedInChat: z.boolean(),
  createdAt: z.string().datetime(),
});

export type StoryBeat = z.infer<typeof StoryBeatSchema>;

export const StorylineSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  category: z.enum(['workshop', 'friends', 'city_life']),
  status: StorylineStatusSchema,
  currentStage: z.number().int().min(0),
  totalStages: z.number().int().min(1),
  summary: z.string().min(1),
  involvedFriends: z.array(z.string()),
  beats: z.array(StoryBeatSchema),
  updatedAt: z.string().datetime(),
});

export type Storyline = z.infer<typeof StorylineSchema>;
