import { Ionicons } from "@expo/vector-icons";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useUndoToast } from "../../src/components/UndoToast";
import {
  getErrorMessage,
  type AgentMessage,
  type AgentProposal,
} from "../../src/lib/api";
import { formatRelativeTime } from "../../src/lib/dates";
import {
  useAgentSession,
  useAgentSessions,
  useAgentStatus,
  useApproveProposal,
  useCancelAgentRun,
  useCreateAgentSession,
  useDismissProposal,
  useSendAgentMessage,
} from "../../src/lib/queries";
import { useHorologiaTheme } from "../../src/lib/theme";

const STARTERS = [
  "What needs attention this week?",
  "Set up a biweekly Friday house reset",
  "Suggest a seasonal maintenance checklist",
] as const;

export default function StewardScreen() {
  const palette = useHorologiaTheme();
  const { showToast } = useUndoToast();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    null,
  );
  const [draft, setDraft] = useState("");
  const [showSessions, setShowSessions] = useState(false);

  const statusQuery = useAgentStatus();
  const sessionsQuery = useAgentSessions();
  const sessionQuery = useAgentSession(selectedSessionId);

  const createSession = useCreateAgentSession();
  const sendMessage = useSendAgentMessage();
  const cancelRun = useCancelAgentRun();
  const approveProposal = useApproveProposal();
  const dismissProposal = useDismissProposal();

  // Select the most recent session automatically once loaded.
  useEffect(() => {
    if (
      selectedSessionId === null &&
      sessionsQuery.data &&
      sessionsQuery.data.length > 0
    ) {
      setSelectedSessionId(sessionsQuery.data[0]?.id ?? null);
    }
  }, [selectedSessionId, sessionsQuery.data]);

  const session = sessionQuery.data ?? null;
  const isRunning = session?.running ?? false;

  const handleSend = async (rawText?: string) => {
    const content = (rawText ?? draft).trim();
    if (!content || sendMessage.isPending || isRunning) return;
    setDraft("");

    try {
      let sid = selectedSessionId;
      if (!sid) {
        const created = await createSession.mutateAsync(undefined);
        sid = created.id;
        setSelectedSessionId(sid);
      }
      await sendMessage.mutateAsync({ sessionId: sid, content });
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
    } catch (err) {
      showToast({ title: getErrorMessage(err), tone: "error" });
    }
  };

  const handleNewChat = async () => {
    try {
      const created = await createSession.mutateAsync(undefined);
      setSelectedSessionId(created.id);
      setShowSessions(false);
    } catch (err) {
      showToast({ title: getErrorMessage(err), tone: "error" });
    }
  };

  const renderProposal = (p: AgentProposal) => {
    const isPending = p.status === "pending";
    const statusTone =
      p.status === "applied"
        ? palette.sage
        : p.status === "dismissed"
          ? palette.inkFaint
          : palette.ochre;

    return (
      <View
        key={p.id}
        style={[
          styles.proposalCard,
          {
            backgroundColor: palette.surface,
            borderColor: isPending ? palette.accent : palette.border,
          },
        ]}
      >
        <View style={styles.proposalHead}>
          <Text style={[styles.proposalTitle, { color: palette.ink }]}>
            {p.title}
          </Text>
          <Text style={[styles.proposalStatus, { color: statusTone }]}>
            {p.status}
          </Text>
        </View>
        <Text style={[styles.proposalSummary, { color: palette.inkMuted }]}>
          {p.summary}
        </Text>
        {p.resultSummary && (
          <Text style={[styles.proposalResult, { color: palette.sage }]}>
            {p.resultSummary}
          </Text>
        )}
        {isPending && session && (
          <View style={styles.proposalActions}>
            <Pressable
              onPress={() =>
                approveProposal.mutate(
                  { proposalId: p.id, sessionId: session.id },
                  {
                    onError: (err) =>
                      showToast({ title: getErrorMessage(err), tone: "error" }),
                  },
                )
              }
              disabled={approveProposal.isPending}
              style={[styles.approveBtn, { backgroundColor: palette.accent }]}
            >
              <Text style={[styles.approveText, { color: palette.accentInk }]}>
                Approve & apply
              </Text>
            </Pressable>
            <Pressable
              onPress={() =>
                dismissProposal.mutate(
                  { proposalId: p.id, sessionId: session.id },
                  {
                    onError: (err) =>
                      showToast({ title: getErrorMessage(err), tone: "error" }),
                  },
                )
              }
              disabled={dismissProposal.isPending}
              style={[
                styles.dismissBtn,
                {
                  backgroundColor: palette.subtle,
                  borderColor: palette.border,
                },
              ]}
            >
              <Text style={[styles.dismissText, { color: palette.inkMuted }]}>
                Dismiss
              </Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  };

  const renderMessage = (msg: AgentMessage) => {
    const isUser = msg.role === "user";
    return (
      <View
        key={msg.id}
        style={[
          styles.msgWrap,
          isUser ? styles.msgWrapUser : styles.msgWrapAssistant,
        ]}
      >
        {!isUser && msg.toolCalls.length > 0 && (
          <View
            style={[
              styles.toolStrip,
              { backgroundColor: palette.subtle, borderColor: palette.border },
            ]}
          >
            <Ionicons
              name="construct-outline"
              size={13}
              color={palette.inkFaint}
            />
            <Text style={[styles.toolText, { color: palette.inkMuted }]}>
              {msg.toolCalls.map((t) => t.tool).join(", ")}
            </Text>
          </View>
        )}
        <View
          style={[
            styles.bubble,
            isUser
              ? {
                  backgroundColor: palette.accent,
                  borderColor: palette.accent,
                }
              : {
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                },
          ]}
        >
          <Text
            style={[
              styles.bubbleText,
              { color: isUser ? palette.accentInk : palette.ink },
            ]}
          >
            {msg.content}
          </Text>
        </View>
      </View>
    );
  };

  const agentEnabled = statusQuery.data?.enabled ?? true;

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.safe, { backgroundColor: palette.canvas }]}
    >
      <View style={styles.topBar}>
        <Pressable
          onPress={() => setShowSessions((v) => !v)}
          style={styles.sessionPicker}
        >
          <Text
            numberOfLines={1}
            style={[styles.heading, { color: palette.ink }]}
          >
            Steward
          </Text>
          <Ionicons
            name={showSessions ? "chevron-up" : "chevron-down"}
            size={18}
            color={palette.inkMuted}
          />
        </Pressable>

        <Pressable
          onPress={() => void handleNewChat()}
          accessibilityRole="button"
          accessibilityLabel="New Steward chat"
          style={[
            styles.newBtn,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <Ionicons name="create-outline" size={17} color={palette.ink} />
          <Text style={[styles.newBtnText, { color: palette.ink }]}>New</Text>
        </Pressable>
      </View>

      {showSessions && (
        <View
          style={[
            styles.sessionsDrawer,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          {(sessionsQuery.data ?? []).length === 0 ? (
            <Text style={[styles.drawerEmpty, { color: palette.inkFaint }]}>
              No previous conversations yet.
            </Text>
          ) : (
            (sessionsQuery.data ?? []).slice(0, 8).map((s) => {
              const active = s.id === selectedSessionId;
              return (
                <Pressable
                  key={s.id}
                  onPress={() => {
                    setSelectedSessionId(s.id);
                    setShowSessions(false);
                  }}
                  style={[
                    styles.drawerRow,
                    {
                      backgroundColor: active
                        ? palette.accentSoft
                        : "transparent",
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.drawerTitle,
                      {
                        color: active ? palette.accent : palette.ink,
                        fontWeight: active ? "600" : "500",
                      },
                    ]}
                  >
                    {s.title}
                  </Text>
                  <Text
                    style={[styles.drawerTime, { color: palette.inkFaint }]}
                  >
                    {formatRelativeTime(s.updatedAt)}
                  </Text>
                </Pressable>
              );
            })
          )}
        </View>
      )}

      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 12 : 0}
        style={styles.flex}
      >
        {!agentEnabled ? (
          <View style={styles.center}>
            <Text style={[styles.emptyTitle, { color: palette.ink }]}>
              Steward is not configured
            </Text>
            <Text style={[styles.emptyBody, { color: palette.inkMuted }]}>
              Enable LLM credentials on your Horologia server to chat with
              Steward.
            </Text>
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            contentContainerStyle={styles.messages}
            onContentSizeChange={() =>
              scrollRef.current?.scrollToEnd({ animated: false })
            }
          >
            {(!session || session.messages.length === 0) && !isRunning ? (
              <View style={styles.emptyState}>
                <Ionicons
                  name="sparkles-outline"
                  size={30}
                  color={palette.accent}
                />
                <Text style={[styles.emptyTitle, { color: palette.ink }]}>
                  Household Steward
                </Text>
                <Text style={[styles.emptyBody, { color: palette.inkMuted }]}>
                  Ask to plan schedules, adjust routines, or review what needs
                  attention. Changes are proposed for your approval.
                </Text>
                <View style={styles.starters}>
                  {STARTERS.map((prompt) => (
                    <Pressable
                      key={prompt}
                      onPress={() => void handleSend(prompt)}
                      style={[
                        styles.starterChip,
                        {
                          backgroundColor: palette.surface,
                          borderColor: palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.starterText, { color: palette.ink }]}
                      >
                        {prompt}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : (
              <>
                {(session?.messages ?? []).map(renderMessage)}

                {session?.activeRun && (
                  <View style={[styles.msgWrap, styles.msgWrapAssistant]}>
                    <View
                      style={[
                        styles.bubble,
                        {
                          backgroundColor: palette.surface,
                          borderColor: palette.border,
                        },
                      ]}
                    >
                      {session.activeRun.toolCalls.length > 0 && (
                        <Text
                          style={[styles.toolText, { color: palette.inkFaint }]}
                        >
                          Using{" "}
                          {session.activeRun.toolCalls
                            .map((t) => t.tool)
                            .join(", ")}
                          …
                        </Text>
                      )}
                      {session.activeRun.text ? (
                        <Text
                          style={[styles.bubbleText, { color: palette.ink }]}
                        >
                          {session.activeRun.text}
                        </Text>
                      ) : (
                        <View style={styles.thinkingRow}>
                          <ActivityIndicator
                            size="small"
                            color={palette.accent}
                          />
                          <Text
                            style={[
                              styles.thinkingText,
                              { color: palette.inkMuted },
                            ]}
                          >
                            Thinking…
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>
                )}

                {session?.lastError && (
                  <View
                    style={[
                      styles.errorBox,
                      {
                        backgroundColor: palette.terracottaSoft,
                        borderColor: palette.terracotta,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.errorText, { color: palette.terracotta }]}
                    >
                      {session.lastError}
                    </Text>
                  </View>
                )}

                {(session?.proposals ?? []).length > 0 && (
                  <View style={styles.proposalsBlock}>
                    <Text
                      style={[
                        styles.proposalsHeading,
                        { color: palette.inkMuted },
                      ]}
                    >
                      Proposals
                    </Text>
                    {(session?.proposals ?? []).map(renderProposal)}
                  </View>
                )}
              </>
            )}
          </ScrollView>
        )}

        {agentEnabled && (
          <View
            style={[
              styles.composerBar,
              {
                backgroundColor: palette.surface,
                borderTopColor: palette.border,
              },
            ]}
          >
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Ask Steward…"
              placeholderTextColor={palette.inkFaint}
              multiline
              maxLength={4000}
              style={[
                styles.input,
                {
                  backgroundColor: palette.canvas,
                  borderColor: palette.borderStrong,
                  color: palette.ink,
                },
              ]}
            />
            {isRunning && selectedSessionId ? (
              <Pressable
                onPress={() => cancelRun.mutate(selectedSessionId)}
                accessibilityRole="button"
                accessibilityLabel="Stop Steward"
                style={[
                  styles.sendBtn,
                  { backgroundColor: palette.terracotta },
                ]}
              >
                <Ionicons name="stop" size={16} color="#ffffff" />
              </Pressable>
            ) : (
              <Pressable
                onPress={() => void handleSend()}
                disabled={!draft.trim() || sendMessage.isPending}
                accessibilityRole="button"
                accessibilityLabel="Send message"
                style={[
                  styles.sendBtn,
                  {
                    backgroundColor: draft.trim()
                      ? palette.accent
                      : palette.subtle,
                  },
                ]}
              >
                <Ionicons
                  name="arrow-up"
                  size={18}
                  color={draft.trim() ? palette.accentInk : palette.inkFaint}
                />
              </Pressable>
            )}
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 10,
  },
  sessionPicker: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
  },
  heading: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  newBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  newBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
  sessionsDrawer: {
    marginHorizontal: 18,
    marginBottom: 8,
    borderRadius: 12,
    borderWidth: 1,
    padding: 6,
    gap: 2,
  },
  drawerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 8,
    gap: 8,
  },
  drawerTitle: {
    fontSize: 13.5,
    flex: 1,
  },
  drawerTime: {
    fontSize: 12,
  },
  drawerEmpty: {
    fontSize: 13,
    padding: 10,
    textAlign: "center",
  },
  messages: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  emptyState: {
    alignItems: "center",
    paddingTop: 32,
    paddingHorizontal: 12,
    gap: 10,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "600",
  },
  emptyBody: {
    fontSize: 13.5,
    textAlign: "center",
    lineHeight: 19,
  },
  starters: {
    width: "100%",
    gap: 8,
    marginTop: 10,
  },
  starterChip: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  starterText: {
    fontSize: 14,
    fontWeight: "500",
  },
  msgWrap: {
    gap: 5,
    maxWidth: "88%",
  },
  msgWrapUser: {
    alignSelf: "flex-end",
  },
  msgWrapAssistant: {
    alignSelf: "flex-start",
  },
  toolStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
    alignSelf: "flex-start",
  },
  toolText: {
    fontSize: 11.5,
  },
  bubble: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 10,
    gap: 6,
  },
  bubbleText: {
    fontSize: 14.5,
    lineHeight: 20,
  },
  thinkingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  thinkingText: {
    fontSize: 13.5,
  },
  errorBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
  },
  errorText: {
    fontSize: 13,
  },
  proposalsBlock: {
    gap: 8,
    marginTop: 4,
  },
  proposalsHeading: {
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  proposalCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 13,
    gap: 6,
  },
  proposalHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  proposalTitle: {
    fontSize: 14.5,
    fontWeight: "600",
    flex: 1,
  },
  proposalStatus: {
    fontSize: 11.5,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  proposalSummary: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  proposalResult: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  proposalActions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4,
  },
  approveBtn: {
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  approveText: {
    fontSize: 13,
    fontWeight: "600",
  },
  dismissBtn: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  dismissText: {
    fontSize: 13,
    fontWeight: "500",
  },
  composerBar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    maxHeight: 110,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 15,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    gap: 8,
  },
});
