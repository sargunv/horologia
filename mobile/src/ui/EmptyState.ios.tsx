import { Button, ContentUnavailableView, Host } from "@expo/ui/swift-ui";
import { buttonStyle, tint } from "@expo/ui/swift-ui/modifiers";

import { useHorologiaTheme } from "../lib/theme";
import type { MaterialIconKey, SFSymbolName } from "./icons";

export interface EmptyStateProps {
  title: string;
  description: string;
  systemImage: SFSymbolName;
  androidIcon?: MaterialIconKey;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({
  title,
  description,
  systemImage,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  const palette = useHorologiaTheme();
  return (
    <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
      <ContentUnavailableView
        title={title}
        systemImage={systemImage}
        description={description}
        actions={
          actionLabel && onAction ? (
            <Button
              label={actionLabel}
              onPress={onAction}
              modifiers={[
                buttonStyle("borderedProminent"),
                tint(palette.accent),
              ]}
            />
          ) : undefined
        }
      />
    </Host>
  );
}
