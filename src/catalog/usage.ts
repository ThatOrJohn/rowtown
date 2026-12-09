// The demo town's index use is the seed's (and, live, whatever you happened to play): no grounds for calling an
// index unused. Its catalogs leave the counts out, so the health inspector doesn't judge them.
// Plain TypeScript with type imports only: scripts/gen-catalog.ts runs it under Node's type stripping.

import type { Catalog } from './types';

export function withoutIndexUse(c: Catalog): Catalog {
  const { statsSince: _, ...rest } = c;
  return {
    ...rest,
    tables: c.tables.map((t) => ({ ...t, indexes: t.indexes.map(({ scans: _s, ...i }) => i) })),
  };
}
