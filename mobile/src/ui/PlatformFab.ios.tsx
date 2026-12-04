export interface PlatformFabProps {
  label?: string;
  expanded?: boolean;
  onPress: () => void;
}

/** On iOS, primary creation lives in the native Stack.Toolbar button instead of a FAB. */
export function PlatformFab(_props: PlatformFabProps) {
  return null;
}
