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
  // Optional: only sync calls the LLM, so the app boots and the tests run
  // without them. A sync fails with a clear error when one is missing.
  GROQ_API_KEY: z.string().min(1).optional(),
  GROQ_MODEL: z.string().min(1).optional(),
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  OPENROUTER_MODEL: z.string().min(1).optional(),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(20000),
  // Signs and verifies the API's JWTs (HS256). Required: without it the
  // server cannot authenticate anyone.
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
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
