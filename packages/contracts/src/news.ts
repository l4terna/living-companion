import { z } from 'zod';

export const NewsOriginSchema = z.enum(['live_rss', 'cached_rss', 'sample_fallback']);
export type NewsOrigin = z.infer<typeof NewsOriginSchema>;

export const NewsScopeSchema = z.enum(['city', 'country']);
export type NewsScope = z.infer<typeof NewsScopeSchema>;

export const NewsItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().min(1),
  sourceName: z.string().min(1),
  url: z.string().url(),
  scope: NewsScopeSchema,
  publishedAt: z.string().datetime(),
  fetchedAt: z.string().datetime(),
  origin: NewsOriginSchema,
  verified: z.literal(true),
});

export type NewsItem = z.infer<typeof NewsItemSchema>;

export const NewsFeedSnapshotSchema = z.object({
  items: z.array(NewsItemSchema),
  origin: NewsOriginSchema,
  city: z.string().min(1),
  country: z.string().min(1),
  fetchedAt: z.string().datetime(),
  warning: z.string().nullable(),
});

export type NewsFeedSnapshot = z.infer<typeof NewsFeedSnapshotSchema>;
