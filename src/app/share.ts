// "Share this city": a poster (PNG) of the view as it stands, or a link that opens the same city anywhere. Both can
// leave out every name. Nothing is uploaded: the poster is made here, and the link carries the city after its #.

import { anonymize } from '../catalog/anonymize';
import { encodeCatalog } from '../catalog/share';
import type { Catalog } from '../catalog/types';
import type { CityView } from '../styles/style';
import { makePoster } from './poster';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export interface ShareOptions {
  host: HTMLElement;
  /** What's showing: its catalog, the view drawing it, and whether it's the demo town (nothing to hide there). */
  current(): { catalog: Catalog; view: CityView | null; demo: boolean };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'city';

export function mountShare({ host, current }: ShareOptions) {
  const dialog = $<HTMLDialogElement>('share-dialog');
  const hide = $<HTMLInputElement>('share-hide');
  const status = $('share-status');
  const size = $('share-size');
  const lede = $('share-lede');
  const say = (text: string) => (status.textContent = text);

  /** The link's fragment for what's showing now, with or without names. */
  const fragment = async () => {
    const { catalog } = current();
    return encodeCatalog(hide.checked ? anonymize(catalog).catalog : catalog);
  };

  const describe = async () => {
    const f = await fragment();
    const kb = Math.max(1, Math.round(f.length / 1024));
    size.textContent =
      `The link is about ${kb} KB and carries the city itself, after the # so no server ever sees it. Whoever opens it ` +
      `sees ${hide.checked ? 'the same shape, with every name replaced' : 'every name in the city'}.`;
  };

  $('open-share').addEventListener('click', () => {
    const { demo, catalog } = current();
    // Your own database: names hidden unless you choose to show them. The demo town has nothing to hide, so they
    // show unless you choose to hide them (to see what a hidden-names city looks like, say).
    hide.checked = !demo;
    lede.textContent = demo
      ? 'Share the demo town as it stands, any indexes and statistics you added included.'
      : `A poster or a link shows ${catalog.database}’s tables, columns, keys, indexes and row counts. Never any rows.`;
    say('');
    void describe();
    dialog.showModal();
  });
  hide.addEventListener('change', () => {
    say('');
    void describe();
  });
  $('share-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  $('share-poster').addEventListener('click', async () => {
    const { catalog, view } = current();
    if (!view) return;
    say('Drawing the poster…');
    try {
      const names = hide.checked ? anonymize(catalog) : null;
      const blob = await makePoster(view, host, {
        title: names ? names.catalog.database : catalog.database,
        stats: $('town-stats').textContent ?? '',
        rename: names ? { tables: names.tables, schemas: names.schemas } : undefined,
      });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `rowtown-${slug(names ? 'city' : catalog.database)}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      say('Poster saved.');
    } catch (e) {
      say(e instanceof Error ? e.message : String(e));
    }
  });

  $('share-copy').addEventListener('click', async () => {
    try {
      const url = new URL(location.href);
      url.search = ''; // the style and size parameters are this browser's, not the city's
      url.hash = await fragment();
      await navigator.clipboard.writeText(url.href);
      say('Link copied.');
    } catch {
      say('Copying was blocked by the browser.');
    }
  });
}
