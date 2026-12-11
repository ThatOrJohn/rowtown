// A folder of migration files, in the order a migration tool would run them. Pure.
//
// Works with the usual layouts: Supabase and dbmate (timestamp_name.sql), Flyway (V1__name.sql), golang-migrate
// (0001_name.up.sql), Prisma (20230101000000_name/migration.sql), goose, sqitch (deploy/), plain numbered files.
// The down, undo, revert and verify halves are left out, and so are seed files.

export interface Migration {
  /** Path as chosen (relative to the folder), for telling files apart. */
  path: string;
  /** A short name to show: the file's name without its version, words spaced. */
  title: string;
  /** The day it was written, when the name starts with a timestamp (YYYY-MM-DD), else null. */
  date: string | null;
  sql: string;
}

export interface MigrationFile {
  path: string;
  text: string;
}

/** A down half (x.down.sql, x_rollback.sql, down.sql) or a folder of them (revert/, verify/ in sqitch). */
const LEFT_OUT = /([._](down|rollback|revert|undo)\.sql$)|((^|\/)(down|rollback|revert|undo|verify)(\.sql$|\/))/i;

/** Natural order: digits compare as numbers, so V2 comes before V10. */
export function naturalCompare(a: string, b: string): number {
  const re = /(\d+)|(\D+)/g;
  const pa = a.toLowerCase().match(re) ?? [];
  const pb = b.toLowerCase().match(re) ?? [];
  for (let k = 0; k < Math.min(pa.length, pb.length); k++) {
    const [x, y] = [pa[k], pb[k]];
    const nx = /^\d/.test(x);
    const ny = /^\d/.test(y);
    if (nx && ny) {
      const d = Number(x) - Number(y);
      if (d) return d;
      if (x.length !== y.length) return x.length - y.length;
    } else if (x !== y) return x < y ? -1 : 1;
  }
  return pa.length - pb.length;
}

function dateIn(name: string): string | null {
  const m = /(?:^|\D)(\d{4})(\d{2})(\d{2})(\d{6}|\d{4})?(?=\D|$)/.exec(name);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/** The part of a path that names the migration: the file, or its folder when the file is migration.sql or up.sql. */
function stem(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  let file = parts[parts.length - 1] ?? path;
  if (/^(migration|up|deploy)\.sql$/i.test(file) && parts.length > 1) file = parts[parts.length - 2];
  return file.replace(/\.sql$/i, '').replace(/\.up$/i, '');
}

function titleOf(name: string): string {
  const t = name
    .replace(/^[VR](\d+([._]\d+)*)?__/i, '') // Flyway: V1_2__name, R__name
    .replace(/^\d+[_\-.]*/, '') // a timestamp or number in front
    .replace(/[_-]+/g, ' ')
    .trim();
  return t || name;
}

/**
 * The migrations among a folder's files, in running order, and what was left out (by path). Flyway's repeatable
 * migrations (R__) run after the versioned ones, as Flyway runs them.
 */
export function migrationsFromFiles(files: MigrationFile[]): { migrations: Migration[]; leftOut: string[] } {
  const leftOut: string[] = [];
  const keep: MigrationFile[] = [];
  for (const f of files) {
    const p = f.path.replace(/\\/g, '/');
    if (!/\.sql$/i.test(p)) continue;
    const file = p.split('/').pop() ?? p;
    if (LEFT_OUT.test(p) || /^U\d/.test(file) || /(^|[/_\-.])seeds?([/_\-.]|$)/i.test(p)) {
      leftOut.push(f.path);
      continue;
    }
    keep.push({ path: p, text: f.text });
  }
  const repeatable = (p: string) => /^R__/i.test(p.split('/').pop() ?? '');
  keep.sort((a, b) => Number(repeatable(a.path)) - Number(repeatable(b.path)) || naturalCompare(stem(a.path), stem(b.path)) || naturalCompare(a.path, b.path));
  return {
    migrations: keep.map((f) => ({ path: f.path, title: titleOf(stem(f.path)), date: dateIn(stem(f.path)), sql: f.text })),
    leftOut,
  };
}
