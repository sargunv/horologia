import { useColorScheme } from "react-native";

export type HexColor = `#${string}`;

export interface HorologiaPalette {
  scheme: "light" | "dark";
  canvas: HexColor;
  rail: HexColor;
  surface: HexColor;
  subtle: HexColor;
  hover: HexColor;
  border: HexColor;
  borderStrong: HexColor;
  ink: HexColor;
  inkMuted: HexColor;
  inkFaint: HexColor;
  accent: HexColor;
  accentSoft: HexColor;
  accentInk: HexColor;
  sage: HexColor;
  sageSoft: HexColor;
  ochre: HexColor;
  ochreSoft: HexColor;
  terracotta: HexColor;
  terracottaSoft: HexColor;
  stone: HexColor;
  stoneSoft: HexColor;
}

const LIGHT: HorologiaPalette = {
  scheme: "light",
  canvas: "#faf8f4",
  rail: "#f4f0e8",
  surface: "#ffffff",
  subtle: "#f2eee6",
  hover: "#ebe5da",
  border: "#e6dfd3",
  borderStrong: "#d2c8b8",
  ink: "#23201c",
  inkMuted: "#5e564d",
  inkFaint: "#8a8075",
  accent: "#2d5a47",
  accentSoft: "#e7f0eb",
  accentInk: "#faf8f4",
  sage: "#4c7c60",
  sageSoft: "#eaf3ed",
  ochre: "#a86f1c",
  ochreSoft: "#fbf2e1",
  terracotta: "#b84a32",
  terracottaSoft: "#faeae5",
  stone: "#7b746b",
  stoneSoft: "#efebe4",
};

const DARK: HorologiaPalette = {
  scheme: "dark",
  canvas: "#171513",
  rail: "#1b1916",
  surface: "#201d1a",
  subtle: "#29251f",
  hover: "#312c26",
  border: "#322d27",
  borderStrong: "#463f37",
  ink: "#f2ece4",
  inkMuted: "#b6aa9c",
  inkFaint: "#8a8074",
  accent: "#6ea88c",
  accentSoft: "#1f3329",
  accentInk: "#121d17",
  sage: "#73ad88",
  sageSoft: "#1e3026",
  ochre: "#dda54f",
  ochreSoft: "#332919",
  terracotta: "#df745b",
  terracottaSoft: "#3a211b",
  stone: "#9e958a",
  stoneSoft: "#2c2824",
};

export function useHorologiaTheme(): HorologiaPalette {
  const scheme = useColorScheme();
  return scheme === "dark" ? DARK : LIGHT;
}

/**
 * Warm-linen Material 3 surface overrides so Jetpack Compose screens seeded from
 * Horologia Pine stay on warm paper rather than drifting to cool system grey.
 */
export function composeColorOverrides(palette: HorologiaPalette) {
  return {
    background: palette.canvas,
    surface: palette.canvas,
    surfaceContainerLowest: palette.surface,
    surfaceContainerLow: palette.rail,
    surfaceContainer: palette.subtle,
    surfaceContainerHigh: palette.hover,
    onBackground: palette.ink,
    onSurface: palette.ink,
    onSurfaceVariant: palette.inkMuted,
    outline: palette.borderStrong,
    outlineVariant: palette.border,
  };
}
