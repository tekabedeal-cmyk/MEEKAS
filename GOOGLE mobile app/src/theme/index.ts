export type ThemeMode = "light" | "dark";

export interface Palette {
  mode: ThemeMode;
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textInverse: string;
  muted: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  heroBg: string;
  heroText: string;
  heroMuted: string;
  forest: string;
  ok: string;
  okSoft: string;
  warn: string;
  warnSoft: string;
  danger: string;
  dangerSoft: string;
}

export const LIGHT_PALETTE: Palette = {
  mode: "light",
  bg: "#F6F4F0",
  surface: "#FFFFFF",
  surfaceAlt: "#EFECE6",
  border: "#E4DFD6",
  text: "#1C1814",
  textInverse: "#FFFFFF",
  muted: "#6B6359",
  accent: "#9A6B06",
  accentSoft: "#F5EBD6",
  accentText: "#FFFFFF",
  heroBg: "#1C1814",
  heroText: "#FAF8F4",
  heroMuted: "rgba(250, 248, 244, 0.72)",
  forest: "#14532D",
  ok: "#166534",
  okSoft: "#E9F5EE",
  warn: "#92400E",
  warnSoft: "#FCF3E3",
  danger: "#B91C1C",
  dangerSoft: "#FBEAEA",
};

export const DARK_PALETTE: Palette = {
  mode: "dark",
  bg: "#12100E",
  surface: "#1B1815",
  surfaceAlt: "#25211C",
  border: "#2F2A24",
  text: "#F4EFE8",
  textInverse: "#12100E",
  muted: "#A69C90",
  accent: "#D8A928",
  accentSoft: "#2E2514",
  accentText: "#14110C",
  heroBg: "#2E2514",
  heroText: "#F4EFE8",
  heroMuted: "rgba(244, 239, 232, 0.74)",
  forest: "#14532D",
  ok: "#4ADE80",
  okSoft: "#14261C",
  warn: "#FBBF24",
  warnSoft: "#2C2210",
  danger: "#F87171",
  dangerSoft: "#2C1616",
};

export function getPalette(mode: ThemeMode): Palette {
  return mode === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
}

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const RADIUS = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 22,
  pill: 999,
} as const;

export const TABULAR_NUMS = { fontVariant: ["tabular-nums" as const] };
