// The side panel, legend and hover card. Data-driven; knows nothing about how the city is drawn.

import { formatBytes, formatCount } from '../layout/scale';
import { PROBLEM_KINDS } from '../layout/health';
import type { Building, CityLayout, Problem } from '../layout/types';
import { MEANINGS } from '../styles/style';
import type { CityView, Style } from '../styles/style';

const $ = (id: string) => document.getElementById(id)!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export interface PanelOptions {
  styles: Style[];
  /** Called when the reader picks another style. */
  onStyle: (id: string) => void;
}

export interface Panel {
  /** Show a city: its title, numbers, problems and height scale. Call before attaching a view of it. */
  setCity(layout: CityLayout, notes?: string[]): void;
  /** Point the panel at the view now drawing the city (after a style switch, the new one). */
  attach(view: CityView, style: Style): void;
}

/**
 * The side panel, legend, style picker and hover card. Listeners are set up once; the city's parts are redrawn by
 * setCity, and the legend and the view the panel talks to change with the style.
 */
export function mountPanel(host: HTMLElement, options: PanelOptions): Panel {
  // Every handler goes through `view` and `layout`, so a new city or style only has to swap them.
  let view: CityView | null = null;
  let layout: CityLayout | null = null;
  let byId = new Map<string, Building>();
  const picker = renderPicker(options);
  mountCollapse(host, () => view);

  // Hover card.
  const card = $('card');
  let current: string | null = null;
  const show = (id: string | null, x: number, y: number) => {
    if (id !== current) {
      current = id;
      view?.highlight(id);
      const b = id ? byId.get(id) : undefined;
      if (b && layout) fillCard(card, b, layout);
      card.hidden = id === null;
      host.style.cursor = id ? 'pointer' : '';
    }
    if (id) {
      const pad = 18;
      const w = card.offsetWidth;
      const h = card.offsetHeight;
      const left = x + pad + w > innerWidth ? x - pad - w : x + pad;
      const top = Math.min(innerHeight - h - 8, Math.max(8, y - h / 2));
      card.style.translate = `${left}px ${top}px`;
    }
  };
  let dragging = false;
  host.addEventListener('pointerdown', () => (dragging = true));
  addEventListener('pointerup', () => (dragging = false));
  host.addEventListener('pointermove', (e) => {
    if (dragging) return show(null, 0, 0);
    show(view?.pick(e.clientX, e.clientY) ?? null, e.clientX, e.clientY);
  });
  host.addEventListener('pointerleave', () => show(null, 0, 0));
  // Zooming moves the city under a still pointer: look again once the view has moved.
  host.addEventListener('wheel', (e) => {
    requestAnimationFrame(() => show(view?.pick(e.clientX, e.clientY) ?? null, e.clientX, e.clientY));
  });

  return {
    setCity(next, notes = []) {
      layout = next;
      byId = new Map(next.buildings.map((b) => [b.id, b]));
      current = null;
      card.hidden = true;
      renderCity(next, notes, (id) => view?.highlight(id));
    },
    attach(next, style) {
      view = next;
      current = null;
      card.hidden = true;
      picker(style.id);
      renderLegend(style, next);
    },
  };
}

/** How each kind of problem is headed, and how its small cases are summed up in one line. */
const PROBLEM_GROUPS: Record<Problem['kind'], { title: string; minor: string }> = {
  'unindexed-fk': { title: 'Dirt roads: foreign keys with no index', minor: 'Also unindexed, but too small to matter' },
  'unused-index': { title: 'Unused indexes', minor: 'Small and unused' },
  'dead-rows': { title: 'Dead rows waiting for VACUUM', minor: 'A few dead rows' },
  'no-primary-key': { title: 'No primary key', minor: 'Small tables without one' },
  'never-analyzed': { title: 'Never analyzed', minor: 'Also never analyzed' },
};

/** A small problem, in a few words: the table and its measure. */
function minorName(b: Building, p: Problem): string {
  switch (p.kind) {
    case 'unused-index':
      return `${p.subject ?? b.name} (${formatBytes(p.cost)})`;
    case 'dead-rows':
      return `${b.name} (${formatCount(p.cost)})`;
    default:
      return `${b.name} (${formatCount(b.rows)} rows)`;
  }
}

/** The city's own parts of the panel: title, numbers, problems, height scale. */
function renderCity(layout: CityLayout, notes: string[], highlight: (id: string | null) => void) {
  const { totals } = layout;
  $('town-title').textContent = layout.database;
  $('town-stats').textContent =
    `${totals.tables} tables · ${formatCount(totals.rows)} rows · ${totals.roads} roads` +
    (totals.dirtRoads ? ` · ${totals.dirtRoads} dirt` : '');
  const noteEl = $('town-notes');
  noteEl.textContent = notes.join(' ');
  noteEl.hidden = notes.length === 0;

  // The health inspector: problems by kind, the big ones each a button that points the city at it, the small ones
  // named in a line.
  const all = layout.buildings.flatMap((b) => b.problems.map((p) => ({ b, p })));
  const root = $('problems');
  root.replaceChildren();
  for (const kind of PROBLEM_KINDS) {
    const these = all.filter((x) => x.p.kind === kind).sort((x, y) => y.p.cost - x.p.cost);
    if (!these.length) continue;
    const { title, minor: minorLine } = PROBLEM_GROUPS[kind];
    const group = el('div', 'problem-group');
    group.append(el('h3', undefined, title));
    const list = el('ul');
    for (const { b, p } of these.filter((x) => x.p.severity === 'major')) {
      const li = el('li');
      const button = el('button', 'problem', p.message);
      const on = () => highlight(b.id);
      const off = () => highlight(null);
      button.addEventListener('pointerenter', on);
      button.addEventListener('pointerleave', off);
      button.addEventListener('focus', on);
      button.addEventListener('blur', off);
      li.append(button);
      list.append(li);
    }
    if (list.childElementCount) group.append(list);
    const minor = these.filter((x) => x.p.severity === 'minor');
    if (minor.length) group.append(el('p', 'problems-minor', `${minorLine}: ${minor.map((x) => minorName(x.b, x.p)).join(', ')}.`));
    root.append(group);
  }
  const note = layout.healthChecked
    ? all.length
      ? ''
      : 'Nothing to report: every foreign key has an index, every index is used, and no table is full of dead rows.'
    : 'This catalog only shows foreign keys. Run the catalog query again to check index use, dead rows and ANALYZE too.';
  $('problems-note').textContent = note;
  $('problems-section').hidden = all.length === 0 && !note;
  renderRuler(layout);
}

/** The style picker: one radio button per style, in a segmented row. Returns a function to mark the current one. */
function renderPicker({ styles, onStyle }: PanelOptions): (id: string) => void {
  const root = $('style-picker');
  root.hidden = styles.length < 2;
  const inputs = styles.map((s) => {
    const label = el('label', 'style-option');
    const input = el('input');
    input.type = 'radio';
    input.name = 'style';
    input.value = s.id;
    input.addEventListener('change', () => input.checked && onStyle(s.id));
    label.append(input, el('span', undefined, s.name));
    root.append(label);
    return input;
  });
  return (id) => {
    for (const input of inputs) input.checked = input.value === id;
  };
}

/** The keys: what each meaning looks like in this style, then the districts' colours. */
function renderLegend(style: Style, view: CityView) {
  const keys = $('keys');
  keys.replaceChildren();
  for (const m of MEANINGS) {
    const { label, color } = style.legend[m];
    const li = el('li');
    const key = el('span', `key key-${m}`);
    key.style.background = color;
    li.append(key, document.createTextNode(label));
    keys.append(li);
  }
  const districts = $('districts');
  districts.replaceChildren();
  for (const s of view.districtSwatches()) {
    const li = el('li');
    const key = el('span', 'key');
    key.style.background = s.color;
    li.append(key, document.createTextNode(`${s.label} schema`));
    districts.append(li);
  }
  $('hint').textContent = style.hint;
}

function renderRuler(layout: CityLayout) {
  const ruler = $('ruler');
  const ticks = layout.heightTicks;
  const max = ticks[ticks.length - 1].height;
  const H = 150;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 86 ${H + 14}`);
  svg.setAttribute('width', '86');
  svg.setAttribute('height', String(H + 14));
  const line = document.createElementNS(NS, 'line');
  Object.entries({ x1: 18, x2: 18, y1: 7, y2: H + 7 }).forEach(([k, v]) => line.setAttribute(k, String(v)));
  line.setAttribute('class', 'ruler-spine');
  svg.append(line);
  for (const t of ticks) {
    const y = 7 + H - (t.height / max) * H;
    const tick = document.createElementNS(NS, 'line');
    Object.entries({ x1: 12, x2: 24, y1: y, y2: y }).forEach(([k, v]) => tick.setAttribute(k, String(v)));
    tick.setAttribute('class', 'ruler-tick');
    const text = document.createElementNS(NS, 'text');
    text.setAttribute('x', '30');
    text.setAttribute('y', String(y + 4));
    text.textContent = `${t.label} rows`;
    svg.append(tick, text);
  }
  const cap = el('figcaption', undefined, 'Height (log scale)');
  ruler.replaceChildren(svg, cap);
}

function fillCard(card: HTMLElement, b: Building, layout: CityLayout) {
  card.replaceChildren();
  const head = el('div', 'card-head');
  head.append(el('span', 'card-schema', b.schema), el('strong', 'card-name', b.name));
  const facts = el('dl', 'card-facts');
  const fact = (k: string, v: string) => facts.append(el('dt', undefined, k), el('dd', undefined, v));
  fact('Rows', `${b.rows.toLocaleString()} (${b.floors} floors)`);
  fact('Columns', String(b.columns));
  fact('Size', formatBytes(b.bytes) + (b.toastBytes ? `, ${formatBytes(b.toastBytes)} in TOAST` : ''));
  fact('Indexes', `${b.hasPrimaryKey ? 'primary key' : 'no primary key'}${b.elevators ? ` + ${b.elevators}` : ''}`);
  if (b.rls) fact('Security', 'row-level security on');
  if (b.triggers) fact('Triggers', String(b.triggers));
  if (b.statistics.length) fact('Statistics', b.statistics.join('; '));
  card.append(head, facts);

  const out = layout.roads.filter((r) => r.from === b.id);
  const inc = layout.roads.filter((r) => r.to === b.id);
  if (out.length || inc.length || b.selfReferences) {
    const roads = el('ul', 'card-roads');
    const name = (id: string) => id.split('.').slice(1).join('.');
    for (const r of out) {
      const li = el('li', r.indexed ? '' : 'dirt', `${r.fromColumns.join(', ')} → ${name(r.to)}`);
      roads.append(li);
    }
    for (const r of inc) roads.append(el('li', 'incoming', `${name(r.from)}.${r.fromColumns.join(', ')} → here`));
    if (b.selfReferences) roads.append(el('li', 'incoming', 'refers to itself (roundabout)'));
    card.append(roads);
  }
  for (const p of b.problems) card.append(el('p', `card-problem ${p.severity}`, p.message));
}

const COLLAPSED_KEY = 'rowtown.panelCollapsed';

/** The panel's collapse toggle: folds it down to its name, and remembers that in this browser. */
function mountCollapse(host: HTMLElement, view: () => CityView | null) {
  const panel = $('panel');
  const toggle = $('panel-toggle');
  const set = (collapsed: boolean) => {
    panel.classList.toggle('collapsed', collapsed);
    host.classList.toggle('panel-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? 'Expand panel' : 'Collapse panel';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
  };
  set(localStorage.getItem(COLLAPSED_KEY) === '1');
  toggle.addEventListener('click', () => {
    const collapsed = !panel.classList.contains('collapsed');
    set(collapsed);
    view()?.reframe();
    localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0');
  });
}
