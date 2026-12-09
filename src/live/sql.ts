// Telling SQL apart, without a database: shared by the page and the town's worker.

/** Statements EXPLAIN ANALYZE can run (and so play as a trip); anything else is run as is. */
export function isPlayable(sql: string): boolean {
  const first = stripComments(sql).trim().split(/[\s(]+/)[0]?.toLowerCase();
  return ['select', 'with', 'insert', 'update', 'delete', 'merge', 'values', 'table'].includes(first ?? '');
}

export function stripComments(sql: string) {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}


/** SQL that hashes a query's rows, in a fixed order, so a level can tell the delivery still arrived. */
export function answerHashSql(sql: string): string {
  const q = sql.trim().replace(/;\s*$/, '');
  return `SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) AS hash FROM (${q}) r`;
}
