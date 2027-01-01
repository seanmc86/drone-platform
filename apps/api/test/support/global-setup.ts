/**
 * Runs once per Vitest run (integration and e2e). Starts a throwaway Postgres container (same image as
 * docker-compose), applies the real migrations to a template database, and shares the admin URL with test files.
 * Each test file then clones the template (see database.ts), so files never share state.
 */
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { runMigrations } from '../../src/db/migrate.js';

export const TEMPLATE_DB = 'app_template';

declare module 'vitest' {
  export interface ProvidedContext {
    pgAdminUrl: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  container = await new PostgreSqlContainer('pgvector/pgvector:pg16').start();
  const adminUrl = container.getConnectionUri();

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${TEMPLATE_DB}"`);
  await admin.end();

  await runMigrations(withDatabase(adminUrl, TEMPLATE_DB));

  project.provide('pgAdminUrl', adminUrl);

  return async () => {
    await container?.stop();
  };
}

export function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}
