import type { AgentSessionSummary } from "../lib/api";

export interface SessionHistorySheetProps {
  visible: boolean;
  sessions: AgentSessionSummary[];
  selectedSessionId: string | null;
  onSelect: (id: string) => void;
  onDismiss: () => void;
}

/** On iOS, session history lives natively in Stack.Toolbar.Menu. */
export function SessionHistorySheet(_props: SessionHistorySheetProps) {
  return null;
}
