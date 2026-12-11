// Traffic: what a database has been busy with, as sql/traffic.sql reads it from pg_stat_statements. Reading a pasted
// snapshot, and turning one or two snapshots into rates. Pure.

export interface StatementStat {
  /** pg_stat_statements' queryid: the same statement across snapshots. */
  id: string;
  /** Normalized text: $1 for each constant. */
  query: string;
  calls: number;
  totalMs: number;
  rows: number;
}

export interface TrafficSnapshot {
  version: 1;
  kind: 'traffic';
  database: string;
  /** When it was read, and when pg_stat_statements started counting (null: not known). ISO times. */
  sampledAt: string;
  since: string | null;
  statements: StatementStat[];
}

export type TrafficParse = { ok: true; snapshot: TrafficSnapshot } | { ok: false; error: string };

/** A statement's traffic over a stretch of time. */
export interface StatementRate {
  id: string;
  query: string;
  /** Calls a second, and the mean time of one. */
  perSecond: number;
  meanMs: number;
  rowsPerCall: number;
  calls: number;
}

export interface Rates {
  statements: StatementRate[];
  /** Seconds the rates are measured over, and whether that is between two snapshots or since the counters reset. */
  seconds: number;
  between: boolean;
}

function unwrap(v: unknown, depth = 0): unknown {
  if (depth > 4) return v;
  if (typeof v === 'string') {
    try {
      return unwrap(JSON.parse(v), depth + 1);
    } catch {
      return v;
    }
  }
  if (Array.isArray(v) && v.length === 1) return unwrap(v[0], depth + 1);
  if (v && typeof v === 'object' && !Array.isArray(v) && !('statements' in v) && 'traffic' in v) {
    return unwrap((v as Record<string, unknown>).traffic, depth + 1);
  }
  return v;
}

const count = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
};

/** Read what sql/traffic.sql returned, however the SQL client wrapped it. */
export function parseTraffic(text: string): TrafficParse {
  let raw: unknown;
  try {
    raw = unwrap(JSON.parse(text.trim()));
  } catch {
    return { ok: false, error: "That isn't JSON. Paste the one value the traffic query returns." };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Expected one JSON object from the traffic query.' };
  const o = raw as Record<string, unknown>;
  if ('tables' in o && 'foreignKeys' in o) {
    return { ok: false, error: 'That is a catalog, not traffic: open it with "Open your Postgres database…".' };
  }
  if (!Array.isArray(o.statements)) return { ok: false, error: 'No "statements" list: is this the output of the traffic query?' };
  const sampledAt = typeof o.sampledAt === 'string' && !Number.isNaN(Date.parse(o.sampledAt)) ? o.sampledAt : null;
  if (!sampledAt) return { ok: false, error: 'No "sampledAt" time: is this the output of the traffic query?' };
  const statements: StatementStat[] = [];
  for (const [k, v] of o.statements.entries()) {
    if (!v || typeof v !== 'object') return { ok: false, error: `Statement ${k + 1} should be an object.` };
    const s = v as Record<string, unknown>;
    const calls = count(s.calls);
    const totalMs = count(s.totalMs);
    const rows = count(s.rows) ?? 0;
    if (typeof s.query !== 'string' || calls === null || totalMs === null) {
      return { ok: false, error: `Statement ${k + 1} needs a query, calls and totalMs.` };
    }
    statements.push({ id: typeof s.id === 'string' || typeof s.id === 'number' ? String(s.id) : `q${k}`, query: s.query, calls, totalMs, rows });
  }
  const since = typeof o.since === 'string' && !Number.isNaN(Date.parse(o.since)) ? o.since : null;
  return {
    ok: true,
    snapshot: { version: 1, kind: 'traffic', database: typeof o.database === 'string' ? o.database : '', sampledAt, since, statements },
  };
}

/**
 * Rates from a snapshot: between it and an earlier one when they count from the same reset (what happened in
 * between), else since the counters were last reset (an average over all that time).
 */
export function trafficRates(now: TrafficSnapshot, before: TrafficSnapshot | null = null): Rates {
  const at = Date.parse(now.sampledAt);
  const comparable =
    before && before.since === now.since && Date.parse(before.sampledAt) < at && before.database === now.database;
  if (comparable) {
    const seconds = (at - Date.parse(before.sampledAt)) / 1000;
    const old = new Map(before.statements.map((s) => [s.id, s]));
    const statements: StatementRate[] = [];
    for (const s of now.statements) {
      const o = old.get(s.id);
      const calls = s.calls - (o?.calls ?? 0);
      // A statement that fell out of the top list and came back has a lower count than before: count it afresh.
      if (calls <= 0) continue;
      const ms = Math.max(0, s.totalMs - (o?.totalMs ?? 0));
      const rows = Math.max(0, s.rows - (o?.rows ?? 0));
      statements.push({ id: s.id, query: s.query, calls, perSecond: calls / seconds, meanMs: ms / calls, rowsPerCall: rows / calls });
    }
    return { statements: statements.sort((a, b) => b.perSecond * b.meanMs - a.perSecond * a.meanMs), seconds, between: true };
  }
  const from = now.since ? Date.parse(now.since) : NaN;
  // Unknown start: rates can't be told, so call it an hour (only the proportions between statements are then right).
  const seconds = Number.isFinite(from) && at > from ? (at - from) / 1000 : 3600;
  const statements = now.statements
    .filter((s) => s.calls > 0)
    .map((s) => ({ id: s.id, query: s.query, calls: s.calls, perSecond: s.calls / seconds, meanMs: s.totalMs / s.calls, rowsPerCall: s.rows / s.calls }))
    .sort((a, b) => b.perSecond * b.meanMs - a.perSecond * a.meanMs);
  return { statements, seconds, between: false };
}
