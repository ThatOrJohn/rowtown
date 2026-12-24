// The welcome: what a first visitor to the demo town sees instead of the panel. The headline is in index.html, so it
// is there before any script (and for search engines); <html data-arrival> says it's showing, and the page's CSS does
// the rest, the room it takes from the city included (--city-inset-*).

const VISITED_KEY = 'rowtown.visited';
const root = document.documentElement;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export interface ArrivalOptions {
  /** Play the first trip: the welcome has just made way for the city. */
  onTrip(): void;
  /** Open the "your own database" dialog, over the welcome (it stays if the dialog is cancelled). */
  onOpen(): void;
  /** The room left for the city changed. */
  onChange(): void;
}

export interface Arrival {
  /** A city is showing: the welcome only introduces the demo town. */
  setCity(demo: boolean): void;
}

export function mountArrival({ onTrip, onOpen, onChange }: ArrivalOptions): Arrival {
  const home = $<HTMLButtonElement>('home');

  const show = (on: boolean) => {
    if (root.hasAttribute('data-arrival') === on) return;
    root.toggleAttribute('data-arrival', on);
    onChange();
  };
  const enter = () => {
    localStorage.setItem(VISITED_KEY, '1');
    show(false);
  };

  $('arrival-trip').addEventListener('click', () => {
    enter();
    onTrip();
  });
  $('arrival-explore').addEventListener('click', () => {
    enter();
    // The button just went away: carry on from the tools.
    document.querySelector<HTMLElement>('#tools-tabs [aria-selected="true"]')?.focus();
  });
  $('arrival-open').addEventListener('click', onOpen);
  home.addEventListener('click', () => {
    show(true);
    $('arrival-trip').focus();
  });

  return {
    setCity(demo) {
      home.disabled = !demo;
      if (!demo) show(false);
    },
  };
}
