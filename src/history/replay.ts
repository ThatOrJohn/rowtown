// Replaying migrations: each file run, in order, against an empty Postgres (PGlite), and the catalog read after each
// one. Pure functions over a PGlite instance, so the browser worker and Node tests share them.
//
// Statements run one at a time, outside any transaction: one that fails (an extension PGlite doesn't have, a role
// it doesn't know) is skipped and noted, and the rest of the file still runs. Supabase migrations lean on tables
// and roles Supabase makes itself (auth.users, authenticated…): stand-ins for those are made first, when a migration
// mentions them.

import type { PGlite } from '@electric-sql/pglite';
import type { Catalog } from '../catalog/types';
import type { Migration } from './files';
import { forReplay, splitStatements, stripSqlComments, upHalf } from './split';

export interface Skipped {
  statement: string;
  error: string;
}

export interface ReplayStep {
  path: string;
  title: string;
  date: string | null;
  catalog: Catalog;
  /** Statements run, and those that failed and were skipped. */
  ran: number;
  skipped: Skipped[];
}

/** Roles hosted Postgres creates (Supabase's and the usual owner): GRANT and OWNER TO them should still run. */
const ROLES = ['anon', 'authenticated', 'service_role', 'authenticator', 'supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin', 'dashboard_user'];

const AUTH_STANDIN = `
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY, email text, created_at timestamptz);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid';
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS 'SELECT NULL::text';
CREATE OR REPLACE FUNCTION auth.email() RETURNS text LANGUAGE sql STABLE AS 'SELECT NULL::text';
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS 'SELECT NULL::jsonb';
`;

const STORAGE_STANDIN = `
CREATE SCHEMA IF NOT EXISTS storage;
CREATE TABLE IF NOT EXISTS storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean);
CREATE TABLE IF NOT EXISTS storage.objects (id uuid PRIMARY KEY, bucket_id text REFERENCES storage.buckets(id), name text, owner uuid);
CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS 'SELECT string_to_array(name, ''/'')';
`;

/** The stand-ins a set of migrations needs, as SQL, and the tables they make (to say so). */
export function standIns(migrations: Migration[]): { sql: string; tables: string[] } {
  const all = migrations.map((m) => stripSqlComments(m.sql)).join('\n');
  let sql = ROLES.map((r) => `DO $$ BEGIN CREATE ROLE ${r} NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`).join('\n');
  sql += '\nCREATE SCHEMA IF NOT EXISTS extensions;';
  const tables: string[] = [];
  if (/\bauth\s*\.\s*(users|uid|role|jwt|email)\b/i.test(all)) {
    sql += AUTH_STANDIN;
    tables.push('auth.users');
  }
  if (/\bstorage\s*\.\s*(buckets|objects|foldername)\b/i.test(all)) {
    sql += STORAGE_STANDIN;
    tables.push('storage.buckets', 'storage.objects');
  }
  return { sql, tables };
}

/** The statements of a migration that the replay runs. */
export function replayStatements(m: Migration): string[] {
  return splitStatements(upHalf(m.sql))
    .map(forReplay)
    .filter((s): s is string => s !== null);
}

/** First line of a statement, for saying which one failed. */
export function brief(statement: string, max = 90): string {
  const one = stripSqlComments(statement).replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/**
 * Run every migration in order on an empty database, and read its catalog after each. `say` reports progress.
 * The database should be fresh: what it already holds is part of every frame.
 */
export async function replay(
  db: PGlite,
  migrations: Migration[],
  catalogSql: string,
  say: (text: string, step: number, of: number) => void = () => {},
): Promise<ReplayStep[]> {
  const prep = standIns(migrations);
  await db.exec(prep.sql);
  const steps: ReplayStep[] = [];
  for (const [k, m] of migrations.entries()) {
    say(`Running ${m.title}`, k, migrations.length);
    const skipped: Skipped[] = [];
    let ran = 0;
    for (const statement of replayStatements(m)) {
      try {
        await db.exec(statement);
        ran++;
      } catch (e) {
        skipped.push({ statement: brief(statement), error: e instanceof Error ? e.message : String(e) });
        // A failed statement inside a migration's own DO block leaves nothing open, but make sure.
        await db.exec('ROLLBACK').catch(() => {});
      }
    }
    const { rows } = await db.query<{ catalog: Catalog }>(catalogSql);
    steps.push({ path: m.path, title: m.title, date: m.date, catalog: rows[0].catalog, ran, skipped });
  }
  return steps;
}
