// The health inspector: what a table's statistics say needs attention, beyond the dirt roads (unindexed foreign
// keys, found in layout.ts). Pure: a catalog table in, problems out. Each check needs its numbers in the catalog;
// an older catalog without them gets no verdict rather than a wrong one.

import type { CatalogTable } from '../catalog/types';
import type { Building, Problem } from './types';
import { formatBytes, formatCount } from './scale';

/** Below this an index is too small to be worth a word, however idle. */
const UNUSED_MIN_BYTES = 64 * 1024;
/** From here an unused index is a problem worth fixing, not only a note. */
const UNUSED_MAJOR_BYTES = 10 * 1024 * 1024;
/** Dead rows: a share of the table, and a count, before it's worth saying. */
const DEAD_SHARE = 0.2;
const DEAD_MIN = 1_000;
const DEAD_MAJOR = 10_000;
/** A never-analyzed table this big is one the planner is guessing about. */
const UNANALYZED_MIN_BYTES = 1024 * 1024;
/** A table without a primary key this small is a lookup list, worth a note only. */
const NO_KEY_MAJOR_ROWS = 1_000;

export const PROBLEM_KINDS = ['unindexed-fk', 'unused-index', 'dead-rows', 'no-primary-key', 'never-analyzed'] as const;

/** A timestamp from the catalog, as a short date ("Nov 2, 2026"), or null if it isn't one. */
export function shortDate(s: string | null | undefined): string | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
}

export function healthProblems(t: CatalogTable, statsSince?: string | null): Problem[] {
  const out: Problem[] = [];
  if (t.kind !== 'table') return out; // views have no storage; a partitioned parent's numbers are its partitions'

  // Indexes nobody uses still cost every write, and their space. Primary keys and unique indexes enforce a rule,
  // so they're never "unused".
  const since = shortDate(statsSince);
  for (const ix of t.indexes) {
    if (ix.primary || ix.unique || ix.scans !== 0 || ix.bytes === undefined || ix.bytes < UNUSED_MIN_BYTES) continue;
    const cols = ix.columns.length ? ` (${ix.columns.join(', ')})` : '';
    out.push({
      kind: 'unused-index',
      subject: ix.name,
      severity: ix.bytes >= UNUSED_MAJOR_BYTES ? 'major' : 'minor',
      cost: ix.bytes,
      message:
        `${ix.name} on ${t.name}${cols} hasn't been used ${since ? `since ${since}` : 'since statistics were last reset'}, ` +
        `and takes ${formatBytes(ix.bytes)}. Every insert and update on ${t.name} still has to keep it up to date.`,
    });
  }

  // Dead rows: old versions left by updates and deletes, still taking space and read by every scan until VACUUM.
  const dead = t.deadRows ?? 0;
  const share = dead / Math.max(1, t.rows + dead);
  if (dead >= DEAD_MIN && share >= DEAD_SHARE) {
    const last = shortDate(t.lastVacuum);
    out.push({
      kind: 'dead-rows',
      severity: dead >= DEAD_MAJOR ? 'major' : 'minor',
      cost: dead,
      message:
        `${Math.round(share * 100)}% of the rows in ${t.name} are dead: ${formatCount(dead)} old versions left by updates ` +
        `and deletes, still taking space and still read by every scan. ${last ? `Last vacuumed ${last}.` : 'Never vacuumed.'} ` +
        `VACUUM ${t.name} reclaims them.`,
    });
  }

  if (!t.indexes.some((ix) => ix.primary)) {
    out.push({
      kind: 'no-primary-key',
      severity: t.rows >= NO_KEY_MAJOR_ROWS ? 'major' : 'minor',
      cost: t.rows,
      message:
        `${t.name} has no primary key: nothing stops two identical rows, and tools that must tell rows apart ` +
        `(logical replication, many ORMs) can't.`,
    });
  }

  if (t.analyzed === false && t.bytes >= UNANALYZED_MIN_BYTES) {
    out.push({
      kind: 'never-analyzed',
      severity: 'major',
      cost: t.bytes,
      message:
        `${t.name} has never been analyzed: it takes ${formatBytes(t.bytes)}, but the planner doesn't know how many ` +
        `rows it holds, so its building is drawn with none. ANALYZE ${t.name} fixes that.`,
    });
  }
  return out;
}

/** What a style draws for a building's health problems (the dirt roads are drawn from the roads). */
export interface HealthMarks {
  /** Elevators out of service: one per unused index, at most the building's elevators. */
  idleElevators: number;
  /** A heap of dead rows by the building, and how big. */
  deadRows: 'major' | 'minor' | null;
  /** No primary key: the door is boarded up. */
  boarded: boolean;
  /** Never analyzed: a surveyor's sign asks how many rows it holds. */
  unsurveyed: boolean;
}

export function healthMarks(b: Pick<Building, 'problems' | 'elevators'>): HealthMarks {
  const of = (kind: Problem['kind']) => b.problems.filter((p) => p.kind === kind);
  const dead = of('dead-rows')[0];
  return {
    idleElevators: Math.min(b.elevators, of('unused-index').length),
    deadRows: dead ? dead.severity : null,
    boarded: of('no-primary-key').length > 0,
    unsurveyed: of('never-analyzed').length > 0,
  };
}
