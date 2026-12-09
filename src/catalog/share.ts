// A city in a link: the catalog, compressed, after the # (so it never reaches a server: browsers don't send the
// fragment). `#city=1.<base64url of deflate-raw JSON>`; the 1 is the format, for changing it later.
//
// A link is someone else's data: it goes through parseCatalog like anything pasted, and its size is capped before
// and after inflating.

import { parseCatalog } from './parse';
import type { ParseResult } from './parse';
import type { Catalog } from './types';

const PREFIX = 'city=1.';
/** Big enough for a few thousand tables; a link longer than this isn't one Rowtown made. */
const MAX_LINK = 4_000_000;
const MAX_JSON = 32_000_000;

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(stream).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('too big');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

/** The fragment for a catalog, without the #. */
export async function encodeCatalog(c: Catalog): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(c));
  return PREFIX + toBase64Url(await pipe(json, new CompressionStream('deflate-raw')));
}

/** Is this fragment (with or without the #) a shared city? */
export function isSharedCity(hash: string): boolean {
  return hash.replace(/^#/, '').startsWith(PREFIX);
}

/** Read a shared city's fragment back into a catalog, or say why it can't be. */
export async function decodeCatalog(hash: string): Promise<ParseResult> {
  const h = hash.replace(/^#/, '');
  if (!h.startsWith(PREFIX)) return { ok: false, error: 'This link has no city in it.' };
  const data = h.slice(PREFIX.length);
  if (data.length > MAX_LINK) return { ok: false, error: 'This link is too long to be a Rowtown city.' };
  let json: string;
  try {
    json = new TextDecoder().decode(await pipe(fromBase64Url(data), new DecompressionStream('deflate-raw'), MAX_JSON));
  } catch {
    return { ok: false, error: 'This link’s city is damaged: it may have been cut short when it was copied.' };
  }
  return parseCatalog(json);
}
