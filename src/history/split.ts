// Migration files as statements: split on the semicolons Postgres would split on, keep what a migration tool runs
// on the way up, and leave out what only makes sense to that tool or to psql. Pure; shared by the page and the
// worker.

/**
 * Split SQL into statements at top-level semicolons. Strings ('…', E'…'), quoted identifiers, dollar quotes
 * ($$…$$, $fn$…$fn$), line comments and nested block comments are stepped over, so a semicolon inside a function body
 * doesn't split it. Comments are kept with the statement they precede; empty statements are dropped.
 */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  const n = sql.length;
  // BEGIN ATOMIC … END in a SQL-standard function body holds semicolons of its own.
  let atomic = 0;
  const push = (end: number) => {
    const s = sql.slice(start, end).trim();
    if (s && stripSqlComments(s).trim()) out.push(s);
    start = end + 1;
  };
  while (i < n) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const nl = sql.indexOf('\n', i);
      i = nl < 0 ? n : nl + 1;
    } else if (c === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') (depth++, (i += 2));
        else if (sql[i] === '*' && sql[i + 1] === '/') (depth--, (i += 2));
        else i++;
      }
    } else if (c === "'") {
      // E'…' strings take backslash escapes; standard strings only double the quote.
      const escapes = i > 0 && /[eE]/.test(sql[i - 1]) && !/[\w$]/.test(sql[i - 2] ?? '');
      i++;
      while (i < n) {
        if (escapes && sql[i] === '\\') i += 2;
        else if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
        else if (sql[i] === "'") break;
        else i++;
      }
      i++;
    } else if (c === '"') {
      i++;
      while (i < n) {
        if (sql[i] === '"' && sql[i + 1] === '"') i += 2;
        else if (sql[i] === '"') break;
        else i++;
      }
      i++;
    } else if (c === '$' && !/[\w$]/.test(sql[i - 1] ?? '')) {
      const tag = /^\$([A-Za-z_][\w]*)?\$/.exec(sql.slice(i));
      if (tag) {
        const close = sql.indexOf(tag[0], i + tag[0].length);
        i = close < 0 ? n : close + tag[0].length;
      } else i++;
    } else if (/[A-Za-z_]/.test(c) && !/[\w$]/.test(sql[i - 1] ?? '')) {
      let j = i;
      while (j < n && /[\w$]/.test(sql[j])) j++;
      const word = sql.slice(i, j).toLowerCase();
      if (word === 'atomic' && /\bbegin\s*$/i.test(sql.slice(Math.max(0, i - 12), i))) atomic++;
      else if (word === 'end' && atomic > 0 && /^\s*(;|$)/.test(sql.slice(j))) atomic--;
      i = j;
    } else if (c === ';' && atomic === 0) {
      push(i);
      i++;
    } else i++;
  }
  push(n);
  return out;
}

/** SQL without its comments (strings are not looked into: for telling what a statement is, not for running it). */
export function stripSqlComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * The "up" half of a migration file. dbmate (`-- migrate:up` / `-- migrate:down`) and goose (`-- +goose Up` /
 * `-- +goose Down`) keep both halves in one file; anything else is all up.
 */
export function upHalf(sql: string): string {
  const dbmate = /^--\s*migrate:(up|down)\b.*$/gim;
  const goose = /^--\s*\+goose\s+(up|down)\b.*$/gim;
  for (const marker of [dbmate, goose]) {
    const parts = [...sql.matchAll(marker)];
    if (!parts.length) continue;
    let up = '';
    parts.forEach((m, k) => {
      if (m[1].toLowerCase() !== 'up') return;
      const from = m.index! + m[0].length;
      const to = k + 1 < parts.length ? parts[k + 1].index! : sql.length;
      up += sql.slice(from, to) + '\n';
    });
    // goose's StatementBegin/End only group statements for goose itself.
    return up.replace(/^--\s*\+goose\s+Statement(Begin|End)\b.*$/gim, '');
  }
  return sql;
}

/**
 * What to run of a statement, or null to leave it out: transaction control (the replay runs each migration in its
 * own transaction), psql's backslash commands, and what can't run inside a transaction loses its CONCURRENTLY.
 */
export function forReplay(statement: string): string | null {
  const bare = stripSqlComments(statement).trim();
  if (!bare) return null;
  if (bare.startsWith('\\')) return null;
  if (/^(begin|commit|rollback|end|start\s+transaction|abort)\b\s*(work|transaction)?\s*(isolation\b.*)?$/i.test(bare)) return null;
  if (/^set\s+(local\s+)?(statement_timeout|lock_timeout|idle_in_transaction_session_timeout|role|session\s+authorization)\b/i.test(bare)) return null;
  if (/^(vacuum|checkpoint|reindex\s+.*concurrently)\b/i.test(bare)) return null;
  return statement
    .replace(/\b(create\s+(unique\s+)?index)\s+concurrently\b/gi, '$1')
    .replace(/\b(drop\s+index)\s+concurrently\b/gi, '$1')
    .replace(/\b(detach\s+partition\s+.*?)\s+concurrently\b/gi, '$1');
}
