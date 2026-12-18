import { z } from 'zod';

export const FriendProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.string().min(1),
  relationship: z.string().min(1),
  personality: z.string().min(1),
  sharedHistory: z.string().min(1),
  currentStatus: z.string().min(1),
  closeness: z.number().min(0).max(100),
});

export type FriendProfile = z.infer<typeof FriendProfileSchema>;

export const CharacterIdentitySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  fullName: z.string().min(1),
  age: z.number().int().positive(),
  city: z.string().min(1),
  country: z.string().min(1),
  district: z.string().min(1),
  occupation: z.string().min(1),
  tagline: z.string().min(1),
  avatarUrl: z.string().min(1),
  biography: z.string().min(1),
  stableTraits: z.array(z.string().min(1)).min(3),
  coreValues: z.array(z.string().min(1)).min(3),
  habits: z.array(z.string().min(1)).min(3),
  interests: z.array(z.string().min(1)).min(3),
  dailyRoutine: z.array(
    z.object({
      timeOfDay: z.string().min(1),
      activity: z.string().min(1),
    }),
  ),
  communicationBoundaries: z.array(z.string().min(1)).min(3),
  friends: z.array(FriendProfileSchema).min(2),
});

export type CharacterIdentity = z.infer<typeof CharacterIdentitySchema>;
