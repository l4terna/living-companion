import { z } from 'zod';

export const AdaptationParameterKeySchema = z.enum([
  'initiative',
  'verbosity',
  'directness',
  'newsInterest',
  'personalStoriesWeight',
]);

export type AdaptationParameterKey = z.infer<typeof AdaptationParameterKeySchema>;

export const TopicKeySchema = z.enum([
  'music_vinyl',
  'city_news',
  'work_projects',
  'friends_life',
  'culture_books',
]);

export type TopicKey = z.infer<typeof TopicKeySchema>;

export { TOPIC_LABELS_RU } from './labels.js';

export const ParameterBoundsSchema = z.object({
  key: AdaptationParameterKeySchema,
  labelRu: z.string().min(1),
  lowLabelRu: z.string().min(1),
  highLabelRu: z.string().min(1),
  min: z.number().min(0).max(1),
  max: z.number().min(0).max(1),
  defaultValue: z.number().min(0).max(1),
  identityGuardRule: z.string().min(1),
});

export type ParameterBounds = z.infer<typeof ParameterBoundsSchema>;

export const AdaptationParametersSchema = z.object({
  initiative: z.number().min(0.25).max(0.85),
  verbosity: z.number().min(0.25).max(0.8),
  directness: z.number().min(0.35).max(0.85),
  newsInterest: z.number().min(0.15).max(0.9),
  personalStoriesWeight: z.number().min(0.25).max(0.9),
});

export type AdaptationParameters = z.infer<typeof AdaptationParametersSchema>;

export const TopicWeightsSchema = z.object({
  music_vinyl: z.number().min(0.1).max(1),
  city_news: z.number().min(0.1).max(1),
  work_projects: z.number().min(0.1).max(1),
  friends_life: z.number().min(0.1).max(1),
  culture_books: z.number().min(0.1).max(1),
});

export type TopicWeights = z.infer<typeof TopicWeightsSchema>;

export const AdaptationEventSchema = z.object({
  id: z.string().min(1),
  source: z.enum(['conversation_signal', 'message_feedback', 'manual_preference', 'reset']),
  signalSummary: z.string().min(1),
  parameter: z.string().min(1),
  previousValue: z.number(),
  nextValue: z.number(),
  clamped: z.boolean(),
  createdAt: z.string().datetime(),
});

export type AdaptationEvent = z.infer<typeof AdaptationEventSchema>;

export const AdaptationStateSchema = z.object({
  parameters: AdaptationParametersSchema,
  topicWeights: TopicWeightsSchema,
  bounds: z.array(ParameterBoundsSchema),
  recentEvents: z.array(AdaptationEventSchema),
  updatedAt: z.string().datetime(),
});

export type AdaptationState = z.infer<typeof AdaptationStateSchema>;

export const FeedbackSignalSchema = z.enum([
  'like',
  'shorter',
  'deeper',
  'less_initiative',
  'more_initiative',
  'more_stories',
  'more_news',
  'gentler',
  'more_direct',
]);

export type FeedbackSignal = z.infer<typeof FeedbackSignalSchema>;
