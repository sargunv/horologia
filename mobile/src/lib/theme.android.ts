import { useMaterialColors } from "@expo/ui/jetpack-compose";
import { useColorScheme } from "react-native";

import type { HorologiaPalette } from "./theme.ios";

export type { HorologiaPalette } from "./theme.ios";

/**
 * Standard Android Material 3 Dynamic Color (Material You) theme via useMaterialColors().
 * Core surfaces, accents, and error come directly from the system Material 3 ColorScheme;
 * warning (due today / pending) and success (fresh / connected) use Material 3 extended
 * semantic tonal roles so status colors stay unambiguous across any wallpaper seed.
 */
export function useHorologiaTheme(): HorologiaPalette {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const m3 = useMaterialColors();
  const isDark = scheme === "dark";

  return {
    scheme,
    canvas: m3.surface,
    surface: m3.surfaceContainerLow,
    subtle: m3.surfaceContainer,
    hover: m3.surfaceContainerHigh,
    border: m3.outlineVariant,
    borderStrong: m3.outline,
    ink: m3.onSurface,
    inkMuted: m3.onSurfaceVariant,
    inkFaint: m3.outline,
    accent: m3.primary,
    accentSoft: m3.primaryContainer,
    accentInk: m3.onPrimary,
    accentSoftInk: m3.onPrimaryContainer,
    overdue: m3.error,
    overdueSoft: m3.errorContainer,
    overdueSoftInk: m3.onErrorContainer,
    today: isDark ? "#FFB951" : "#9A5B00",
    todaySoft: isDark ? "#4A2E00" : "#FFEFD6",
    todaySoftInk: isDark ? "#FFDCAB" : "#5C3400",
    fresh: isDark ? "#82DB9B" : "#1E6B38",
    freshSoft: isDark ? "#0F4722" : "#D6F5DF",
    freshSoftInk: isDark ? "#B6F5C7" : "#0B3D1C",
    mutedTone: m3.onSurfaceVariant,
    inverseSurface: m3.inverseSurface,
    inverseOnSurface: m3.inverseOnSurface,
    inversePrimary: m3.inversePrimary,
  };
}
