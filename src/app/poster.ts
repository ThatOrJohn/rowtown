// A poster of the city as it's showing: the style's drawing, the signs over it (redrawn from the page's own label
// elements, so they match what you see), and a band with the database's name and numbers. Optionally with every
// name swapped for a plain one, for sharing a city without saying what's in it.

import type { CityView } from '../styles/style';
import { insetLeft } from '../styles/shared/labels';

export interface PosterOptions {
  title: string;
  stats: string;
  /** Rename tables and schemas on the signs (names hidden); trip tags are left out then, they name tables too. */
  rename?: { tables: Map<string, string>; schemas: Map<string, string> };
}

const BAND = 64;

const font = (cs: CSSStyleDeclaration) => `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
const visibleColor = (c: string) => c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c);

export async function makePoster(view: CityView, host: HTMLElement, options: PosterOptions): Promise<Blob> {
  const scale = Math.min(2, Math.max(1, devicePixelRatio));
  const city = await view.snapshot(scale);
  const box = host.getBoundingClientRect();
  // Leave out the strip the panel covers: the city is framed to the right of it.
  const left = Math.round(insetLeft(host));
  const w = box.width - left;
  const h = box.height;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round((h + BAND) * scale);
  const g = canvas.getContext('2d')!;
  g.scale(scale, scale);
  g.drawImage(city, left * scale, 0, w * scale, h * scale, 0, 0, w, h);

  const at = (r: DOMRect) => ({ x: r.left - box.left - left, y: r.top - box.top, w: r.width, h: r.height });
  const inside = (r: DOMRect) => r.right > box.left + left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;

  // District names: plain text, left-aligned.
  for (const el of host.querySelectorAll<HTMLElement>('.district-label.visible')) {
    const r = el.getBoundingClientRect();
    if (!inside(r)) continue;
    const cs = getComputedStyle(el);
    const raw = el.textContent ?? '';
    const text = (options.rename ? (options.rename.schemas.get(raw) ?? raw) : raw).toUpperCase();
    const p = at(r);
    g.font = font(cs);
    g.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
    g.fillStyle = cs.color;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillText(text, p.x, p.y + p.h / 2);
    g.letterSpacing = '0px';
  }

  // Building signs: a card with the name (and a dot for a problem) over the row count, sized to the text drawn.
  for (const el of host.querySelectorAll<HTMLElement>('.building-label.visible')) {
    const r = el.getBoundingClientRect();
    if (!inside(r)) continue;
    const nameEl = el.querySelector<HTMLElement>('.name');
    const rowsEl = el.querySelector<HTMLElement>('.rows');
    if (!nameEl || !rowsEl) continue;
    const cs = getComputedStyle(el);
    const nameCs = getComputedStyle(nameEl);
    const rowsCs = getComputedStyle(rowsEl);
    const raw = nameEl.textContent ?? '';
    const name = options.rename ? (options.rename.tables.get(raw) ?? raw) : raw;
    const dot = getComputedStyle(nameEl, '::before').content !== 'none';
    g.font = font(nameCs);
    const nameW = g.measureText(name).width + (dot ? 12 : 0);
    g.font = font(rowsCs);
    const rowsText = rowsEl.textContent ?? '';
    const rowsW = g.measureText(rowsText).width;
    const p = at(r);
    const cardW = Math.max(nameW, rowsW) + 16;
    const cx = p.x + p.w / 2;
    const x = cx - cardW / 2;
    const border = parseFloat(cs.borderTopWidth) || 1;
    const radius = parseFloat(cs.borderTopLeftRadius) || 0;
    if (getComputedStyle(el, '::after').display !== 'none') {
      g.fillStyle = cs.borderTopColor;
      g.fillRect(cx - 1, p.y + p.h - 1, 2, 7);
    }
    g.beginPath();
    g.roundRect(x, p.y, cardW, p.h, radius);
    g.fillStyle = cs.backgroundColor;
    g.fill();
    g.lineWidth = border;
    g.strokeStyle = cs.borderTopColor;
    g.stroke();
    const nr = at(nameEl.getBoundingClientRect());
    const rr = at(rowsEl.getBoundingClientRect());
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    let nx = cx - nameW / 2;
    if (dot) {
      g.beginPath();
      g.arc(nx + 3.5, nr.y + nr.h / 2, 3.5, 0, Math.PI * 2);
      g.fillStyle = getComputedStyle(nameEl, '::before').backgroundColor;
      g.fill();
      nx += 12;
    }
    g.font = font(nameCs);
    g.fillStyle = nameCs.color;
    g.fillText(name, nx, nr.y + nr.h / 2);
    g.font = font(rowsCs);
    g.fillStyle = rowsCs.color;
    g.textAlign = 'center';
    g.fillText(rowsText, cx, rr.y + rr.h / 2);
  }

  // A trip's tags, as they stand (only with names showing: they say which table).
  if (!options.rename) {
    for (const el of host.querySelectorAll<HTMLElement>('.trip-tag:not([hidden])')) {
      const r = el.getBoundingClientRect();
      if (!inside(r)) continue;
      const cs = getComputedStyle(el);
      const p = at(r);
      g.beginPath();
      g.roundRect(p.x, p.y, p.w, p.h, parseFloat(cs.borderTopLeftRadius) || 0);
      if (visibleColor(cs.backgroundColor)) {
        g.fillStyle = cs.backgroundColor;
        g.fill();
      }
      if (parseFloat(cs.borderTopWidth) > 0) {
        g.lineWidth = parseFloat(cs.borderTopWidth);
        g.strokeStyle = cs.borderTopColor;
        g.stroke();
      }
      for (const part of el.querySelectorAll<HTMLElement>('strong, span')) {
        const pr = at(part.getBoundingClientRect());
        const pcs = getComputedStyle(part);
        g.font = font(pcs);
        g.fillStyle = pcs.color;
        g.globalAlpha = Number(pcs.opacity) || 1;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(part.textContent ?? '', pr.x + pr.w / 2, pr.y + pr.h / 2);
        g.globalAlpha = 1;
      }
    }
  }

  // The band: what this is, and where it came from.
  drawBand(g, h, w, BAND, options, SCREEN_BAND, `${location.host}${location.pathname}`.replace(/\/$/, ''));

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The poster couldn’t be made.'))), 'image/png'));
}

/** Where the band's lines go: sizes and baselines from the band's top, in the poster's own units. */
export interface BandMetrics {
  /** Left (and right) inset of the text. */
  pad: number;
  rule: number;
  title: number;
  titleBase: number;
  stats: number;
  statsBase: number;
}

/** The band of a screen poster (CSS px). */
export const SCREEN_BAND: BandMetrics = { pad: 20, rule: 1.5, title: 20, titleBase: 30, stats: 12, statsBase: 50 };

/**
 * The band under the city, `top` to `top + height`: paper, a rule, the database's name and numbers; with `credit`
 * (where the poster was made), ROWTOWN and that address at the right.
 */
export function drawBand(
  g: CanvasRenderingContext2D,
  top: number,
  width: number,
  height: number,
  text: { title: string; stats: string },
  m: BandMetrics,
  credit?: string,
) {
  const root = getComputedStyle(document.body);
  const ink = root.getPropertyValue('--ink').trim() || '#3a2e28';
  const soft = root.getPropertyValue('--ink-soft').trim() || '#6f6157';
  const accent = root.getPropertyValue('--accent').trim() || '#e2684c';
  const family = root.getPropertyValue('--font').trim() || 'system-ui, sans-serif';
  g.fillStyle = root.getPropertyValue('--paper').trim() || '#f7f4ed';
  g.fillRect(0, top, width, height);
  g.fillStyle = ink;
  g.fillRect(0, top, width, m.rule);
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  g.fillStyle = ink;
  g.font = `700 ${m.title}px ${family}`;
  g.fillText(text.title, m.pad, top + m.titleBase);
  g.fillStyle = soft;
  g.font = `400 ${m.stats}px ${family}`;
  g.fillText(text.stats, m.pad, top + m.statsBase);
  if (credit === undefined) return;
  g.textAlign = 'right';
  g.fillStyle = accent;
  g.font = `700 11px ${family}`;
  g.letterSpacing = '2px';
  g.fillText('ROWTOWN', width - 20, top + 28);
  g.letterSpacing = '0px';
  g.fillStyle = soft;
  g.font = `400 12px ${family}`;
  g.fillText(credit, width - 20, top + 48);
}
