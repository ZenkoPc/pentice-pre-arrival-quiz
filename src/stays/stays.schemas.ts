import { z } from 'zod';

/** YYYY-MM-DD. A stay has ended when its last day is before this. */
export const todayUtc = () => new Date().toISOString().slice(0, 10);

export const createStaySchema = z.object({
  /** The booking system's reservation id. */
  reservationRef: z.string().trim().min(1).max(200),
  // Staff name the guest here; a guest's own ref always comes from their token.
  guestRef: z.string().trim().min(1).max(200),
  /** Last day of the stay, YYYY-MM-DD, compared with today in UTC. */
  stayEndsOn: z.iso
    .date()
    .refine((date) => date >= todayUtc(), 'must not be in the past'),
});

export type CreateStayInput = z.infer<typeof createStaySchema>;

export const ruleUpdatesQuerySchema = z.object({
  buildingId: z.coerce.number().int().positive(),
});

export type RuleUpdatesQuery = z.infer<typeof ruleUpdatesQuerySchema>;
