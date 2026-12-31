export type HighlightColorKey = 'gold' | 'green' | 'blue' | 'purple' | 'rose';

export interface HighlightColorInfo {
  key: HighlightColorKey;
  name: string;
  bg: string;
  swatch: string;
  border: string;
  defaultMeaning: string;
}

export const HIGHLIGHT_PALETTE: HighlightColorInfo[] = [
  {
    key: 'gold',
    name: 'Gold',
    bg: 'rgba(229, 184, 75, 0.28)',
    swatch: '#E5B84B',
    border: '#C49244',
    defaultMeaning: 'Key Promise / Core Truth',
  },
  {
    key: 'green',
    name: 'Green',
    bg: 'rgba(92, 184, 124, 0.25)',
    swatch: '#5CB87C',
    border: '#3C935B',
    defaultMeaning: 'Growth / Application / Life',
  },
  {
    key: 'blue',
    name: 'Blue',
    bg: 'rgba(96, 165, 250, 0.24)',
    swatch: '#60A5FA',
    border: '#2563EB',
    defaultMeaning: "God's Character / Theology",
  },
  {
    key: 'purple',
    name: 'Purple',
    bg: 'rgba(167, 139, 250, 0.25)',
    swatch: '#A78BFA',
    border: '#7C3AED',
    defaultMeaning: 'Prophecy / Messiah / Kingdom',
  },
  {
    key: 'rose',
    name: 'Rose',
    bg: 'rgba(244, 114, 182, 0.24)',
    swatch: '#F472B6',
    border: '#DB2777',
    defaultMeaning: 'Grace / Love / Warning',
  },
];

export const HIGHLIGHT_COLOR_BG: Record<string, string> = Object.fromEntries(
  HIGHLIGHT_PALETTE.map((c) => [c.key, c.bg])
);

export const DEFAULT_HIGHLIGHT_LEGEND: Record<HighlightColorKey, string> = Object.fromEntries(
  HIGHLIGHT_PALETTE.map((c) => [c.key, c.defaultMeaning])
) as Record<HighlightColorKey, string>;

export const HIGHLIGHT_LEGEND_STORAGE_KEY = 'scriptura.highlightLegend';

export function loadHighlightLegend(): Record<HighlightColorKey, string> {
  try {
    const raw = localStorage.getItem(HIGHLIGHT_LEGEND_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Record<HighlightColorKey, string>>;
      return { ...DEFAULT_HIGHLIGHT_LEGEND, ...parsed };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_HIGHLIGHT_LEGEND };
}

export function saveHighlightLegend(legend: Record<HighlightColorKey, string>): void {
  try {
    localStorage.setItem(HIGHLIGHT_LEGEND_STORAGE_KEY, JSON.stringify(legend));
  } catch {
    // ignore storage errors
  }
}
