import { z } from 'zod';

export const MemorySubjectSchema = z.enum(['user', 'character', 'friend']);
export type MemorySubject = z.infer<typeof MemorySubjectSchema>;

export const MemoryProvenanceSchema = z.enum([
  'user_chat',
  'storyline_event',
  'seed',
  'manual_note',
]);
export type MemoryProvenance = z.infer<typeof MemoryProvenanceSchema>;

export const MemoryItemSchema = z.object({
  id: z.string().min(1),
  subject: MemorySubjectSchema,
  entityName: z.string().min(1),
  category: z.string().min(1),
  fact: z.string().min(1).max(320),
  importance: z.number().int().min(1).max(5),
  provenance: MemoryProvenanceSchema,
  sourceMessageId: z.string().nullable(),
  supersededById: z.string().nullable(),
  explanation: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type MemoryItem = z.infer<typeof MemoryItemSchema>;

export const ExtractedMemoryCandidateSchema = z.object({
  subject: MemorySubjectSchema,
  entityName: z.string().min(1).max(80),
  category: z.string().min(1).max(40),
  fact: z.string().min(3).max(280),
  importance: z.number().int().min(1).max(5),
});

export const MemoryExtractionResultSchema = z.object({
  facts: z.array(ExtractedMemoryCandidateSchema).max(6),
});

export type MemoryExtractionResult = z.infer<typeof MemoryExtractionResultSchema>;
