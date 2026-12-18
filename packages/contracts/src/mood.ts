import { z } from 'zod';

export const MoodLabelSchema = z.enum([
  'inspired',
  'warm',
  'calm',
  'thoughtful',
  'tired',
  'irritated',
]);

export type MoodLabel = z.infer<typeof MoodLabelSchema>;

export const MoodCauseTypeSchema = z.enum([
  'user_message',
  'life_event',
  'news_reaction',
  'time_passage',
  'feedback',
  'system_init',
]);

export type MoodCauseType = z.infer<typeof MoodCauseTypeSchema>;

export const MoodStateSchema = z.object({
  label: MoodLabelSchema,
  labelRu: z.string().min(1),
  valence: z.number().min(-100).max(100),
  energy: z.number().min(0).max(100),
  summary: z.string().min(1),
  influenceOnReplies: z.string().min(1),
  updatedAt: z.string().datetime(),
});

export type MoodState = z.infer<typeof MoodStateSchema>;

export const MoodEventSchema = z.object({
  id: z.string().min(1),
  causeType: MoodCauseTypeSchema,
  causeTitle: z.string().min(1),
  causeDetail: z.string().min(1),
  previousLabel: MoodLabelSchema,
  nextLabel: MoodLabelSchema,
  valenceDelta: z.number(),
  energyDelta: z.number(),
  valenceAfter: z.number().min(-100).max(100),
  energyAfter: z.number().min(0).max(100),
  createdAt: z.string().datetime(),
});

export type MoodEvent = z.infer<typeof MoodEventSchema>;
