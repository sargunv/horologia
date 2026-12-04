import { useColorScheme } from "react-native";

export interface HorologiaPalette {
  scheme: "light" | "dark";
  canvas: string;
  surface: string;
  subtle: string;
  hover: string;
  border: string;
  borderStrong: string;
  ink: string;
  inkMuted: string;
  inkFaint: string;
  accent: string;
  accentSoft: string;
  accentInk: string;
  accentSoftInk: string;
  overdue: string;
  overdueSoft: string;
  overdueSoftInk: string;
  today: string;
  todaySoft: string;
  todaySoftInk: string;
  fresh: string;
  freshSoft: string;
  freshSoftInk: string;
  mutedTone: string;
  inverseSurface: string;
  inverseOnSurface: string;
  inversePrimary: string;
}

/** Standard Apple HIG system color tokens for iOS Light and Dark mode. */
const IOS_LIGHT: HorologiaPalette = {
  scheme: "light",
  canvas: "#F2F2F7", // systemGroupedBackground
  surface: "#FFFFFF", // secondarySystemGroupedBackground
  subtle: "#E5E5EA", // systemGray5
  hover: "#D1D1D6", // systemGray4
  border: "#C6C6C8", // separator
  borderStrong: "#AEAEB2", // systemGray2
  ink: "#000000", // label
  inkMuted: "#3C3C43", // secondaryLabel
  inkFaint: "#8E8E93", // systemGray
  accent: "#007AFF", // systemBlue
  accentSoft: "#E5F1FF",
  accentInk: "#FFFFFF",
  accentSoftInk: "#007AFF",
  overdue: "#FF3B30", // systemRed
  overdueSoft: "#FFEBEA",
  overdueSoftInk: "#D70015",
  today: "#FF9500", // systemOrange
  todaySoft: "#FFF4E5",
  todaySoftInk: "#C93400",
  fresh: "#34C759", // systemGreen
  freshSoft: "#E8F9ED",
  freshSoftInk: "#248A3D",
  mutedTone: "#8E8E93", // systemGray
  inverseSurface: "#1C1C1E",
  inverseOnSurface: "#FFFFFF",
  inversePrimary: "#0A84FF",
};

const IOS_DARK: HorologiaPalette = {
  scheme: "dark",
  canvas: "#000000", // systemGroupedBackground
  surface: "#1C1C1E", // secondarySystemGroupedBackground
  subtle: "#2C2C2E", // tertiarySystemGroupedBackground
  hover: "#3A3A3C", // systemGray4
  border: "#38383A", // separator
  borderStrong: "#48484A", // systemGray3
  ink: "#FFFFFF", // label
  inkMuted: "#EBEBF5", // secondaryLabel
  inkFaint: "#8E8E93", // systemGray
  accent: "#0A84FF", // systemBlue
  accentSoft: "#0A2540",
  accentInk: "#FFFFFF",
  accentSoftInk: "#64D2FF",
  overdue: "#FF453A", // systemRed
  overdueSoft: "#3B1513",
  overdueSoftInk: "#FF6961",
  today: "#FF9F0A", // systemOrange
  todaySoft: "#3B280D",
  todaySoftInk: "#FFB340",
  fresh: "#30D158", // systemGreen
  freshSoft: "#11331A",
  freshSoftInk: "#30D158",
  mutedTone: "#8E8E93",
  inverseSurface: "#F2F2F7",
  inverseOnSurface: "#000000",
  inversePrimary: "#007AFF",
};

export function useHorologiaTheme(): HorologiaPalette {
  const scheme = useColorScheme();
  return scheme === "dark" ? IOS_DARK : IOS_LIGHT;
}
