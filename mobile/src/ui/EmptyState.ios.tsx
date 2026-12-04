import { Button, ContentUnavailableView, Host } from "@expo/ui/swift-ui";
import { buttonStyle } from "@expo/ui/swift-ui/modifiers";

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
  return (
    <Host style={{ flex: 1 }}>
      <ContentUnavailableView
        title={title}
        systemImage={systemImage}
        description={description}
        actions={
          actionLabel && onAction ? (
            <Button
              label={actionLabel}
              onPress={onAction}
              modifiers={[buttonStyle("borderedProminent")]}
            />
          ) : undefined
        }
      />
    </Host>
  );
}
