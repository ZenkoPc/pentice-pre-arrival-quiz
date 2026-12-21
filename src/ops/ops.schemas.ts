import { z } from 'zod';

export const frontDeskQuerySchema = z.object({
  buildingId: z.coerce.number().int().positive(),
});

export type FrontDeskQuery = z.infer<typeof frontDeskQuerySchema>;

export const mostMissedQuerySchema = z.object({
  buildingId: z.coerce.number().int().positive(),
  // stringbool: "false" is false (z.coerce.boolean would read it as true).
  includeRetakes: z.stringbool().default(false),
});

export type MostMissedQuery = z.infer<typeof mostMissedQuerySchema>;
