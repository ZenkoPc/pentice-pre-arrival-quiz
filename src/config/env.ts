import 'dotenv/config';
import { z } from 'zod';

// Environment variables, checked once at startup so a missing one fails fast.
// Each stage adds the variables it needs. Values are never logged: zod's error
// messages name the variable, not its value.
const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z
    .string()
    .startsWith(
      'postgres',
      'DATABASE_URL must be a Postgres connection string',
    ),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export const env: Env = loadEnv();
