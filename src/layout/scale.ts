// Scales from database numbers to city sizes.

/**
 * Row count to floors, on a log scale: every 10x more rows adds 3.5 floors.
 * 10 rows or fewer is a one-storey shed; 1k is 8 floors; 1M is 19; 100M is 26.
 */
export function floorsForRows(rows: number): number {
  if (!(rows > 10)) return 1;
  return 1 + Math.round(3.5 * (Math.log10(rows) - 1));
}

/** Column count to footprint width, clamped to fit inside a block. */
export function widthForColumns(columns: number, blockSize: number): number {
  // Leave a yard around the building so driveways and props stay visible.
  const max = blockSize * 0.72;
  return Math.min(max, Math.max(blockSize * 0.34, 2.2 + 0.34 * columns));
}

/** Compact, readable row counts: 240, 2.1k, 80k, 1.2M. */
export function formatCount(n: number): string {
  if (n < 1000) return String(Math.round(n));
  const units: [number, string][] = [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'k'],
  ];
  for (const [size, suffix] of units) {
    if (n >= size) {
      const v = n / size;
      const text = v < 10 ? v.toFixed(1).replace(/\.0$/, '') : String(Math.round(v));
      return text + suffix;
    }
  }
  return String(n);
}

export function formatBytes(n: number): string {
  const units = ['B', 'kB', 'MB', 'GB', 'TB'];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v < 10 && u > 0 ? v.toFixed(1) : Math.round(v)} ${units[u]}`;
}
