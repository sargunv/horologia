import { useMaterialColors } from "@expo/ui/jetpack-compose";
import { useColorScheme } from "react-native";

import type { HorologiaPalette } from "./theme.ios";

export type { HorologiaPalette } from "./theme.ios";

/**
 * Standard Android Material 3 Dynamic Color (Material You) theme via useMaterialColors().
 * All surfaces, accents, and status roles (error, tertiary, secondary) are harmonized
 * directly from the system Material 3 ColorScheme with zero hardcoded overrides.
 */
export function useHorologiaTheme(): HorologiaPalette {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const m3 = useMaterialColors();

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
    inkFaint: m3.onSurfaceVariant,
    accent: m3.primary,
    accentSoft: m3.primaryContainer,
    accentInk: m3.onPrimary,
    accentSoftInk: m3.onPrimaryContainer,
    overdue: m3.error,
    overdueSoft: m3.errorContainer,
    overdueSoftInk: m3.onErrorContainer,
    today: m3.tertiary,
    todaySoft: m3.tertiaryContainer,
    todaySoftInk: m3.onTertiaryContainer,
    fresh: m3.secondary,
    freshSoft: m3.secondaryContainer,
    freshSoftInk: m3.onSecondaryContainer,
    mutedTone: m3.onSurfaceVariant,
    inverseSurface: m3.inverseSurface,
    inverseOnSurface: m3.inverseOnSurface,
    inversePrimary: m3.inversePrimary,
  };
}
