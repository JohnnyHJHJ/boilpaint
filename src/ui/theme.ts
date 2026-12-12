import { hexToRgb } from './palette-panel';
import { safeStorage } from './tools';

/**
 * The app's look: Study 98's Orchard style (soft dotted background, cream panels, darker outlines, rounded) in one of
 * four color schemes. The scheme is written as CSS variables on the page root; style.css reads only those.
 */
export type SchemeId = 'plum' | 'apricot' | 'sky' | 'rose';
export const SCHEME_IDS: SchemeId[] = ['plum', 'apricot', 'sky', 'rose'];
export const SCHEME_LABELS: Record<SchemeId, string> = { plum: 'Plum', apricot: 'Apricot', sky: 'Sky', rose: 'Rose' };

/** line: soft borders; line2: outlines; mute: secondary text; accentSoft: selected backgrounds. */
export interface Scheme { bg: string; dot: string; panel: string; line: string; line2: string; ink: string; mute: string; accent: string; accentSoft: string }

export const SCHEMES: Record<SchemeId, Scheme> = {
  plum: { bg: '#e2d8f3', dot: '#cdbdeb', panel: '#f7f3fb', line: '#d6c8ee', line2: '#8a75b5', ink: '#3c2e5c', mute: '#6a5c8a', accent: '#8a6cc4', accentSoft: '#ece4f8' },
  apricot: { bg: '#f6dcc4', dot: '#eac3a2', panel: '#fff6ec', line: '#ecd0b4', line2: '#b47a4e', ink: '#5a3a22', mute: '#87603f', accent: '#c8743c', accentSoft: '#fbe6d2' },
  sky: { bg: '#cfe2f1', dot: '#b4cfe6', panel: '#f3f8fc', line: '#c4d8ea', line2: '#5f86aa', ink: '#27445e', mute: '#4a6a88', accent: '#4f8fc4', accentSoft: '#dcebf7' },
  rose: { bg: '#f3d6dc', dot: '#e8bcc6', panel: '#fdf4f6', line: '#ecc8d0', line2: '#a8667a', ink: '#5a2a38', mute: '#8a4f60', accent: '#c9607e', accentSoft: '#f8e1e7' },
};

export const THEME_KEY = 'boilpaint.theme.v1';
const isScheme = (v: unknown): v is SchemeId => typeof v === 'string' && (SCHEME_IDS as string[]).includes(v);

export function loadScheme(storage: Pick<Storage, 'getItem'> | null = safeStorage()): SchemeId {
  try {
    const v = storage?.getItem(THEME_KEY);
    return isScheme(v) ? v : 'plum';
  } catch {
    return 'plum';
  }
}

export function saveScheme(id: SchemeId, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try { storage?.setItem(THEME_KEY, id); } catch { /* private mode or full: the choice just isn't kept */ }
}

export function schemeVars(id: SchemeId): Record<string, string> {
  const s = SCHEMES[id];
  return {
    '--bp-bg': s.bg, '--bp-dot': s.dot, '--bp-panel': s.panel, '--bp-line': s.line, '--bp-line2': s.line2,
    '--bp-ink': s.ink, '--bp-soft': s.mute, '--bp-accent': s.accent, '--bp-accent-soft': s.accentSoft, '--bp-on-accent': '#ffffff',
  };
}

export function applyScheme(target: { style: { setProperty(k: string, v: string): void } }, id: SchemeId): void {
  for (const [k, v] of Object.entries(schemeVars(id))) target.style.setProperty(k, v);
}

const luminance = (hex: string): number => {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio of two #rrggbb colors (1..21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The current value of a theme variable, for things drawn on a canvas; `fallback` without a page or when unset. */
export function cssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}
