// Which tables a statement touches, read from its text: what follows FROM, JOIN, UPDATE, INTO, USING and DELETE
// FROM, comma lists included, without the names a WITH clause makes up. A reading, not a parse: enough to send a
// statement's traffic to the right buildings. Pure.

export interface TableRef {
  /** Null when the statement doesn't say (the search path decides). */
  schema: string | null;
  name: string;
}

type Token = { kind: 'word' | 'quoted' | 'punct'; text: string };

function tokenize(sql: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    if (/\s/.test(c)) i++;
    else if (c === '-' && sql[i + 1] === '-') {
      const nl = sql.indexOf('\n', i);
      i = nl < 0 ? n : nl + 1;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else if (c === "'") {
      i++;
      while (i < n && !(sql[i] === "'" && sql[i + 1] !== "'")) i += sql[i] === "'" ? 2 : 1;
      i++;
      out.push({ kind: 'punct', text: "''" });
    } else if (c === '$' && /^\$([A-Za-z_]\w*)?\$/.test(sql.slice(i))) {
      const tag = /^\$([A-Za-z_]\w*)?\$/.exec(sql.slice(i))![0];
      const end = sql.indexOf(tag, i + tag.length);
      i = end < 0 ? n : end + tag.length;
      out.push({ kind: 'punct', text: "''" });
    } else if (c === '"') {
      let j = i + 1;
      let text = '';
      while (j < n) {
        if (sql[j] === '"' && sql[j + 1] === '"') (text += '"', (j += 2));
        else if (sql[j] === '"') break;
        else text += sql[j++];
      }
      out.push({ kind: 'quoted', text });
      i = j + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < n && /[\w$]/.test(sql[j])) j++;
      out.push({ kind: 'word', text: sql.slice(i, j).toLowerCase() });
      i = j;
    } else {
      out.push({ kind: 'punct', text: c });
      i++;
    }
  }
  return out;
}

/** Words that end a FROM item rather than name its alias. */
const STOP = new Set([
  'where', 'join', 'inner', 'left', 'right', 'full', 'cross', 'natural', 'lateral', 'on', 'using', 'group', 'order',
  'having', 'limit', 'offset', 'fetch', 'for', 'union', 'intersect', 'except', 'window', 'returning', 'set', 'values',
  'select', 'from', 'as', 'when', 'then', 'do', 'default', 'tablesample', 'only', 'with', 'into', 'and', 'or',
]);

const isName = (t: Token | undefined) => !!t && (t.kind === 'quoted' || t.kind === 'word');

/** The tables a statement reads or writes, in the order it names them, each once. */
export function tablesIn(sql: string): TableRef[] {
  const t = tokenize(sql);
  const made = new Set<string>();
  // WITH name AS ( … ), name (a, b) AS [NOT] MATERIALIZED ( … )
  for (let k = 0; k < t.length; k++) {
    if (!isName(t[k])) continue;
    let j = k + 1;
    if (t[j]?.text === '(') {
      let depth = 0;
      for (; j < t.length; j++) {
        if (t[j].text === '(') depth++;
        else if (t[j].text === ')' && --depth === 0) break;
      }
      j++;
    }
    if (t[j]?.text !== 'as') continue;
    let m = j + 1;
    if (t[m]?.text === 'not') m++;
    if (t[m]?.text === 'materialized') m++;
    const before = t[k - 1]?.text;
    if (t[m]?.text === '(' && (before === 'with' || before === ',' || before === 'recursive')) made.add(t[k].text);
  }

  const out: TableRef[] = [];
  const seen = new Set<string>();
  /** A table name at k (schema.name or name), or null if it's a subquery, function or nothing. */
  const ref = (k: number, columnList = false): { r: TableRef; next: number } | null => {
    if (t[k]?.kind === 'word' && t[k].text === 'only') k++;
    if (!isName(t[k]) || (t[k].kind === 'word' && STOP.has(t[k].text) && t[k].text !== 'only')) return null;
    let r: TableRef = { schema: null, name: t[k].text };
    let next = k + 1;
    if (t[next]?.text === '.' && isName(t[next + 1])) {
      r = { schema: t[k].text, name: t[next + 1].text };
      next += 2;
    }
    // A function in FROM (generate_series(…)); after INTO, the parenthesis is the column list.
    if (t[next]?.text === '(' && !columnList) return null;
    return { r, next };
  };
  const add = (r: TableRef) => {
    if (r.schema === null && made.has(r.name)) return;
    const key = `${r.schema ?? ''}.${r.name}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(r);
  };

  // The word before each open parenthesis: FROM inside EXTRACT( … ) or SUBSTRING( … ) isn't a table list.
  const openers: string[] = [];
  for (let k = 0; k < t.length; k++) {
    if (t[k].text === '(') openers.push(t[k - 1]?.kind === 'word' ? t[k - 1].text : '');
    else if (t[k].text === ')') openers.pop();
    const w = t[k].kind === 'word' ? t[k].text : '';
    let list = false;
    if (w === 'from' || w === 'using') list = true;
    else if (w === 'join' || w === 'update' || w === 'into') list = false;
    else continue;
    // DELETE FROM, MERGE INTO, INSERT INTO: the same rule. "IS DISTINCT FROM" is followed by an expression.
    const prev = t[k - 1]?.text;
    const inside = openers[openers.length - 1];
    if (w === 'from' && (prev === 'distinct' || ['extract', 'substring', 'trim', 'overlay', 'position'].includes(inside))) continue;
    let at = k + 1;
    for (;;) {
      const got = ref(at, w === 'into');
      if (!got) break;
      add(got.r);
      at = got.next;
      if (!list) break;
      // An alias, then a comma for another table.
      if (t[at]?.text === 'as') at++;
      if (isName(t[at]) && !(t[at].kind === 'word' && STOP.has(t[at].text))) at++;
      if (t[at]?.text === '(') break; // a column alias list: rare, give up on the rest
      if (t[at]?.text !== ',') break;
      at++;
    }
  }
  return out;
}
