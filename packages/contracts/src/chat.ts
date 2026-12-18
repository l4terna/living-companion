import { z } from 'zod';
import { AdaptationStateSchema, FeedbackSignalSchema } from './adaptation.js';
import { CharacterIdentitySchema } from './identity.js';
import { MemoryItemSchema } from './memory.js';
import { MoodEventSchema, MoodLabelSchema, MoodStateSchema } from './mood.js';
import { NewsFeedSnapshotSchema, NewsItemSchema } from './news.js';
import { StorylineSchema } from './storylines.js';

export const MessageRoleSchema = z.enum(['user', 'assistant']);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

export const ContentEpistemicTagSchema = z.enum([
  'conversation',
  'fictional_life',
  'verified_news',
  'mixed_fiction_and_news',
]);
export type ContentEpistemicTag = z.infer<typeof ContentEpistemicTagSchema>;

export const ReplyProvenanceSchema = z.object({
  engine: z.enum(['openai_compatible', 'local_companion']),
  modelLabel: z.string().min(1),
  moodAtReply: MoodLabelSchema,
  moodEffectSummary: z.string().min(1),
  appliedTraits: z.array(z.string()),
  usedMemoryIds: z.array(z.string()),
  usedMemorySummaries: z.array(z.string()),
  referencedStoryBeatTitle: z.string().nullable(),
  referencedNewsIds: z.array(z.string()),
  adaptationSnapshot: z.object({
    initiative: z.number(),
    verbosity: z.number(),
    directness: z.number(),
    newsInterest: z.number(),
    personalStoriesWeight: z.number(),
  }),
  epistemicTag: ContentEpistemicTagSchema,
  newMemoriesCount: z.number().int().min(0),
});

export type ReplyProvenance = z.infer<typeof ReplyProvenanceSchema>;

export const ChatMessageSchema = z.object({
  id: z.string().min(1),
  role: MessageRoleSchema,
  content: z.string().min(1),
  createdAt: z.string().datetime(),
  attachedNews: z.array(NewsItemSchema).default([]),
  epistemicTag: ContentEpistemicTagSchema.default('conversation'),
  provenance: ReplyProvenanceSchema.nullable().default(null),
  feedbackGiven: z.array(FeedbackSignalSchema).default([]),
});

export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const SendMessageRequestSchema = z.object({
  content: z.string().trim().min(1).max(3000),
  newsId: z.string().min(1).optional(),
  simulateFailure: z.boolean().optional(),
});

export type SendMessageRequest = z.infer<typeof SendMessageRequestSchema>;

export const RetryMessageRequestSchema = z.object({
  userMessageId: z.string().min(1),
  newsId: z.string().min(1).optional(),
  simulateFailure: z.boolean().optional(),
});

export type RetryMessageRequest = z.infer<typeof RetryMessageRequestSchema>;

export const UpdateAdaptationRequestSchema = z.object({
  parameters: z
    .object({
      initiative: z.number().min(0).max(1).optional(),
      verbosity: z.number().min(0).max(1).optional(),
      directness: z.number().min(0).max(1).optional(),
      newsInterest: z.number().min(0).max(1).optional(),
      personalStoriesWeight: z.number().min(0).max(1).optional(),
    })
    .optional(),
  topicWeights: z
    .object({
      music_vinyl: z.number().min(0).max(1).optional(),
      city_news: z.number().min(0).max(1).optional(),
      work_projects: z.number().min(0).max(1).optional(),
      friends_life: z.number().min(0).max(1).optional(),
      culture_books: z.number().min(0).max(1).optional(),
    })
    .optional(),
  reason: z.string().trim().min(1).max(200).optional(),
});

export type UpdateAdaptationRequest = z.infer<typeof UpdateAdaptationRequestSchema>;

export const SubmitFeedbackRequestSchema = z.object({
  messageId: z.string().min(1),
  signal: FeedbackSignalSchema,
});

export type SubmitFeedbackRequest = z.infer<typeof SubmitFeedbackRequestSchema>;

export const CompanionStateSnapshotSchema = z.object({
  dayNumber: z.number().int().min(1),
  engineInfo: z.object({
    mode: z.enum(['openai_compatible', 'local_companion']),
    modelLabel: z.string().min(1),
    externalKeyConfigured: z.boolean(),
  }),
  identity: CharacterIdentitySchema,
  mood: MoodStateSchema,
  moodHistory: z.array(MoodEventSchema),
  memories: z.array(MemoryItemSchema),
  storylines: z.array(StorylineSchema),
  news: NewsFeedSnapshotSchema,
  adaptation: AdaptationStateSchema,
  messages: z.array(ChatMessageSchema),
});

export type CompanionStateSnapshot = z.infer<typeof CompanionStateSnapshotSchema>;
