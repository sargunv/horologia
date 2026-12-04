import type { ImageProps as SwiftImageProps } from "@expo/ui/swift-ui";
import type { ImageSourcePropType } from "react-native";

export type SFSymbolName = NonNullable<SwiftImageProps["systemName"]>;

export const MATERIAL_ICONS = {
  add: require("../../assets/icons/add.xml") as ImageSourcePropType,
  remove: require("../../assets/icons/remove.xml") as ImageSourcePropType,
  check: require("../../assets/icons/check.xml") as ImageSourcePropType,
  checkCircle:
    require("../../assets/icons/check_circle.xml") as ImageSourcePropType,
  radioUnchecked:
    require("../../assets/icons/radio_button_unchecked.xml") as ImageSourcePropType,
  close: require("../../assets/icons/close.xml") as ImageSourcePropType,
  delete: require("../../assets/icons/delete.xml") as ImageSourcePropType,
  settings: require("../../assets/icons/settings.xml") as ImageSourcePropType,
  schedule: require("../../assets/icons/schedule.xml") as ImageSourcePropType,
  skipNext: require("../../assets/icons/skip_next.xml") as ImageSourcePropType,
  calendarToday:
    require("../../assets/icons/calendar_today.xml") as ImageSourcePropType,
  autoAwesome:
    require("../../assets/icons/auto_awesome.xml") as ImageSourcePropType,
  history: require("../../assets/icons/history.xml") as ImageSourcePropType,
  edit: require("../../assets/icons/edit.xml") as ImageSourcePropType,
  send: require("../../assets/icons/send.xml") as ImageSourcePropType,
  stop: require("../../assets/icons/stop.xml") as ImageSourcePropType,
  chevronRight:
    require("../../assets/icons/chevron_right.xml") as ImageSourcePropType,
  moreVert: require("../../assets/icons/more_vert.xml") as ImageSourcePropType,
  flight: require("../../assets/icons/flight.xml") as ImageSourcePropType,
  refresh: require("../../assets/icons/refresh.xml") as ImageSourcePropType,
} as const;

export type MaterialIconKey = keyof typeof MATERIAL_ICONS;
