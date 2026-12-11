// "Open your database": a dialog that explains the catalog query, hands it over (copy or download), and takes its
// result back (paste, file, or a drop anywhere on the page). Nothing leaves the browser.

import catalogSql from '../../sql/catalog.sql?raw';
import { parseCatalog } from '../catalog/parse';
import type { Catalog } from '../catalog/types';
import { parseTraffic } from '../traffic/snapshot';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export interface ImporterOptions {
  /** Draw this catalog. Returns an error to show, or null when the city is open. */
  open(catalog: Catalog, notes: string[]): string | null;
  /** Show traffic (sql/traffic.sql's result, dropped or pasted here by mistake). Resolves to an error, or null. */
  traffic?(text: string): Promise<string | null>;
}

export function mountImporter({ open, traffic }: ImporterOptions) {
  const dialog = $<HTMLDialogElement>('importer');
  const form = $<HTMLFormElement>('importer-form');
  const text = $<HTMLTextAreaElement>('importer-text');
  const file = $<HTMLInputElement>('importer-file');
  const error = $('importer-error');
  const status = $('copy-status');

  const showError = (msg: string | null) => {
    error.textContent = msg ?? '';
    error.hidden = !msg;
  };

  /** Read, check and open; keeps the dialog up with the reason when it can't. */
  const tryOpen = (source: string): boolean => {
    // The traffic query's result is drawn on the city, not as one.
    if (traffic && parseTraffic(source).ok) {
      showError(null);
      text.value = '';
      if (dialog.open) dialog.close();
      void traffic(source).then((failed) => {
        if (!failed) return;
        showError(failed);
        if (!dialog.open) dialog.showModal();
      });
      return true;
    }
    const r = parseCatalog(source);
    if (!r.ok) {
      showError(r.error);
      if (!dialog.open) dialog.showModal();
      return false;
    }
    const failed = open(r.catalog, r.notes);
    if (failed) {
      showError(failed);
      if (!dialog.open) dialog.showModal();
      return false;
    }
    showError(null);
    text.value = '';
    if (dialog.open) dialog.close();
    return true;
  };

  const readFile = async (f: File) => {
    if (f.size > 50 * 1024 * 1024) return showError('That file is over 50 MB: not a catalog this query would produce.');
    const content = await f.text();
    text.value = content.length > 200_000 ? '' : content; // a huge paste box helps nobody
    tryOpen(content);
  };

  $('open-db').addEventListener('click', () => {
    showError(null);
    status.textContent = '';
    dialog.showModal();
    text.focus();
  });
  $('importer-cancel').addEventListener('click', () => dialog.close());
  // A click on the backdrop (the dialog box itself, outside the form) closes it too.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    tryOpen(text.value);
  });
  text.addEventListener('input', () => showError(null));
  file.addEventListener('change', () => {
    const f = file.files?.[0];
    file.value = '';
    if (f) void readFile(f);
  });

  $('copy-query').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(catalogSql);
      status.textContent = 'Copied.';
    } catch {
      status.textContent = 'Copy was blocked: use the download instead.';
    }
  });
  $('download-query').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([catalogSql], { type: 'application/sql' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'catalog.sql';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // Drop a catalog file anywhere on the page.
  const hint = $('drop-hint');
  let depth = 0;
  const hasFile = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  addEventListener('dragenter', (e) => {
    if (!hasFile(e)) return;
    depth++;
    hint.hidden = false;
  });
  addEventListener('dragleave', (e) => {
    if (!hasFile(e)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) hint.hidden = true;
  });
  addEventListener('dragover', (e) => {
    if (hasFile(e)) e.preventDefault(); // allow the drop
  });
  addEventListener('drop', (e) => {
    if (!hasFile(e)) return;
    e.preventDefault();
    depth = 0;
    hint.hidden = true;
    const f = e.dataTransfer?.files[0];
    if (f) void readFile(f);
  });
}
