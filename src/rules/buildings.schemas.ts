import { z } from 'zod';

export const createBuildingSchema = z.object({
  name: z.string().trim().min(1).max(200),
  rulesUrl: z.url({ protocol: /^https?$/ }),
});

export type CreateBuildingInput = z.infer<typeof createBuildingSchema>;
