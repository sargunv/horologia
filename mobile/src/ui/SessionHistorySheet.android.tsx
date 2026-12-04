import {
  Column,
  Host,
  ListItem,
  ModalBottomSheet,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  clickable,
  clip,
  fillMaxWidth,
  padding,
  Shapes,
} from "@expo/ui/jetpack-compose/modifiers";
import { StyleSheet } from "react-native";

import type { AgentSessionSummary } from "../lib/api";
import { formatRelativeTime } from "../lib/dates";
import { useHorologiaTheme } from "../lib/theme";

export interface SessionHistorySheetProps {
  visible: boolean;
  sessions: AgentSessionSummary[];
  selectedSessionId: string | null;
  onSelect: (id: string) => void;
  onDismiss: () => void;
}

/** Native Material 3 ModalBottomSheet for Steward conversation history on Android. */
export function SessionHistorySheet({
  visible,
  sessions,
  selectedSessionId,
  onSelect,
  onDismiss,
}: SessionHistorySheetProps) {
  const palette = useHorologiaTheme();
  if (!visible) return null;

  return (
    <Host style={StyleSheet.absoluteFill}>
      <ModalBottomSheet onDismissRequest={onDismiss}>
        <Column
          verticalArrangement={{ spacedBy: 4 }}
          modifiers={[fillMaxWidth(), padding(16, 4, 16, 24)]}
        >
          <Text
            color={palette.ink}
            style={{ fontSize: 18, fontWeight: "600" }}
            modifiers={[padding(4, 0, 4, 10)]}
          >
            Conversations
          </Text>
          {sessions.length === 0 ? (
            <Text
              color={palette.inkMuted}
              style={{ fontSize: 14 }}
              modifiers={[padding(4, 12, 4, 12)]}
            >
              No previous conversations yet.
            </Text>
          ) : (
            sessions
              .filter(
                (s) =>
                  s.title !== "New conversation" || s.id === selectedSessionId,
              )
              .slice(0, 12)
              .map((s) => {
                const active = s.id === selectedSessionId;
                return (
                  <ListItem
                    key={s.id}
                    colors={{
                      containerColor: active
                        ? palette.accentSoft
                        : palette.surface,
                    }}
                    modifiers={[
                      fillMaxWidth(),
                      clip(Shapes.RoundedCorner(14)),
                      clickable(() => {
                        onSelect(s.id);
                        onDismiss();
                      }),
                    ]}
                  >
                    <ListItem.HeadlineContent>
                      <Text
                        color={active ? palette.accentSoftInk : palette.ink}
                        maxLines={1}
                        style={{
                          fontSize: 15,
                          fontWeight: active ? "600" : "500",
                        }}
                      >
                        {s.title}
                      </Text>
                    </ListItem.HeadlineContent>
                    <ListItem.TrailingContent>
                      <Text color={palette.inkMuted} style={{ fontSize: 12 }}>
                        {formatRelativeTime(s.updatedAt)}
                      </Text>
                    </ListItem.TrailingContent>
                  </ListItem>
                );
              })
          )}
        </Column>
      </ModalBottomSheet>
    </Host>
  );
}
