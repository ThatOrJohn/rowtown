import './app.css';
import { demoTown } from './catalog/demo-town';
import { layoutCity } from './layout/layout';
import { mountPanel } from './app/panel';
import { papercraft } from './styles/papercraft';

const layout = layoutCity(demoTown);
const host = document.getElementById('city')!;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const view = papercraft.mount(host, layout, { reducedMotion });
mountPanel(layout, view, host);

if (import.meta.env.DEV) Object.assign(window, { rowtown: { layout, view } });
