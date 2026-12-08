// Rowtown's declarations for the parts of paperkit-2d.js it uses. Loose on purpose: the kit is untyped JS.

export type Pt = [number, number];

export interface PrintBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  w: number;
  h: number;
}

export interface LayerOptions {
  shadow?: number;
  lip?: number;
  shade?: number;
  rim?: number;
  felt?: number;
  depth?: number;
  alpha?: number;
  light?: Pt;
}

/** The print being painted: shape units, y up, origin where the outline puts it. */
export interface Print {
  g: CanvasRenderingContext2D;
  r: () => number;
  box: PrintBox;
  px: number;
  U: number;
  fill(color: string): void;
  gradient(c0: string, c1: string, angle?: number): void;
  innerShade(color: string, opts?: { dx?: number; dy?: number; blurPx?: number; alpha?: number }): void;
  marks(kind: string, opts?: Record<string, unknown>): void;
  draw(fn: (g: CanvasRenderingContext2D, P: Print) => void): void;
  layer(shape: Pt[] | Path2D | ((g: CanvasRenderingContext2D, P: Print) => void), color?: string, opts?: LayerOptions): void;
  felt(amount?: number): void;
  glow(fn: (g: CanvasRenderingContext2D, P: Print) => void): void;
}

export type Paint = (P: Print) => void;

export function rng(seed?: number): () => number;
export function shade(color: string, k: number): string;
export function mix(a: string, b: string, t: number): string;
export function rgba(color: string, alpha: number): string;
export function roughen(pts: Pt[], r: () => number, opts?: Record<string, unknown>): Pt[];
export function tileNoise(size: number, cells: number, r: () => number): Float32Array;
export const shape: {
  rect(w: number, h: number): Pt[];
  ngon(n?: number, r?: number, opts?: { phase?: number }): Pt[];
  roundedRect(w: number, h: number, r?: number, segs?: number): Pt[];
};

export function onPrint(fn: ((ms: number, w: number, h: number) => void) | null): void;
