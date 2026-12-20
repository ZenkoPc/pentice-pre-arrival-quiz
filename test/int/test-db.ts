import 'dotenv/config';
import { execSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';

// Integration tests use `<dev database>_test` on the same Postgres server, so they
// never touch dev data. It is created on first use and migrated with the same
// migrations reviewers run (`prisma migrate deploy`).

function devDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set: copy .env.example to .env and fill it in',
    );
  }
  return url;
}

function testDatabaseUrl(): URL {
  const url = new URL(devDatabaseUrl());
  url.pathname = `${url.pathname}_test`;
  return url;
}

async function createDatabaseIfMissing(name: string): Promise<void> {
  const client = new pg.Client({ connectionString: devDatabaseUrl() });
  await client.connect();
  try {
    const found = await client.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [name],
    );
    if (found.rowCount === 0) {
      await client.query(`CREATE DATABASE "${name.replaceAll('"', '""')}"`);
    }
  } finally {
    await client.end();
  }
}

export async function setupTestDatabase(): Promise<PrismaClient> {
  const url = testDatabaseUrl();
  await createDatabaseIfMissing(decodeURIComponent(url.pathname.slice(1)));
  execSync('npx prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: 'pipe',
  });
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url.toString() }),
  });
}

// TRUNCATE does not fire the row-level immutability triggers, so cleanup still works.
export async function truncateAll(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRaw`TRUNCATE buildings, ruleset_versions, questions, version_questions,
    attempts, attempt_questions, answers, llm_calls RESTART IDENTITY CASCADE`;
}
