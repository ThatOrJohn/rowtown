// Every style the app offers, the default first.

import { papercraft } from './papercraft';
import { plan } from './plan';
import type { Style } from './style';

export const STYLES: Style[] = [papercraft, plan];

export function styleById(id: string | null | undefined): Style {
  return STYLES.find((s) => s.id === id) ?? STYLES[0];
}
