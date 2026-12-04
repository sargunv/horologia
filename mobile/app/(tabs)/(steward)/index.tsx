import { Ionicons } from "@expo/vector-icons";
import { Stack } from "expo-router";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import {
  Keyboard,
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

import { MarkdownText } from "../../../src/components/MarkdownText";
import { useUndoToast } from "../../../src/components/UndoToast";
import {
  getErrorMessage,
  type AgentMessage,
  type AgentProposal,
} from "../../../src/lib/api";
import { humanizeProposalStatus } from "../../../src/lib/dates";
import {
  useAgentSession,
  useAgentSessions,
  useAgentStatus,
  useApproveProposal,
  useCancelAgentRun,
  useCreateAgentSession,
  useDismissProposal,
  useSendAgentMessage,
} from "../../../src/lib/queries";
import { useHorologiaTheme } from "../../../src/lib/theme";
import { ExpressiveLoader } from "../../../src/ui/ExpressiveLoader";
import { MATERIAL_ICONS } from "../../../src/ui/icons";
import { NativeButton } from "../../../src/ui/NativeButton";
import { SessionHistorySheet } from "../../../src/ui/SessionHistorySheet";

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
  const autoSelectedRef = useRef(false);
  const [draft, setDraft] = useState("");
  const [historySheetOpen, setHistorySheetOpen] = useState(false);
  const [expandedToolMsgId, setExpandedToolMsgId] = useState<string | null>(
    null,
  );
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const subShow = Keyboard.addListener(showEvent, () =>
      setKeyboardOpen(true),
    );
    const subHide = Keyboard.addListener(hideEvent, () =>
      setKeyboardOpen(false),
    );
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

  const statusQuery = useAgentStatus();
  const sessionsQuery = useAgentSessions();
  const sessionQuery = useAgentSession(selectedSessionId);

  const createSession = useCreateAgentSession();
  const sendMessage = useSendAgentMessage();
  const cancelRun = useCancelAgentRun();
  const approveProposal = useApproveProposal();
  const dismissProposal = useDismissProposal();

  useEffect(() => {
    if (
      !autoSelectedRef.current &&
      selectedSessionId === null &&
      sessionsQuery.data &&
      sessionsQuery.data.length > 0
    ) {
      autoSelectedRef.current = true;
      setSelectedSessionId(sessionsQuery.data[0]?.id ?? null);
    }
  }, [selectedSessionId, sessionsQuery.data]);

  const session = sessionQuery.data ?? null;
  const isRunning = session?.running ?? false;
  const sessions = sessionsQuery.data ?? [];
  const hasMessages = Boolean(
    session && (session.messages.length > 0 || isRunning),
  );

  const handleSend = async (rawText?: string) => {
    const content = (rawText ?? draft).trim();
    if (!content || sendMessage.isPending || isRunning) return;
    Keyboard.dismiss();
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

  const handleNewChat = () => {
    autoSelectedRef.current = true;
    setSelectedSessionId(null);
    setHistorySheetOpen(false);
  };

  const renderProposal = (p: AgentProposal) => {
    const isPending = p.status === "pending";
    const statusTone =
      p.status === "applied"
        ? palette.freshSoftInk
        : p.status === "dismissed"
          ? palette.inkFaint
          : palette.todaySoftInk;
    const statusBg =
      p.status === "applied"
        ? palette.freshSoft
        : p.status === "dismissed"
          ? palette.subtle
          : palette.todaySoft;

    return (
      <View
        key={p.id}
        style={[styles.proposalCard, { backgroundColor: palette.surface }]}
      >
        <View style={styles.proposalHead}>
          <Text style={[styles.proposalTitle, { color: palette.ink }]}>
            {p.title}
          </Text>
          <View style={[styles.statusBadge, { backgroundColor: statusBg }]}>
            <Text style={[styles.proposalStatus, { color: statusTone }]}>
              {humanizeProposalStatus(p.status)}
            </Text>
          </View>
        </View>
        <Text style={[styles.proposalSummary, { color: palette.inkMuted }]}>
          {p.summary}
        </Text>
        {p.resultSummary && (
          <Text style={[styles.proposalResult, { color: palette.fresh }]}>
            {p.resultSummary}
          </Text>
        )}
        {isPending && session && (
          <View style={styles.proposalActions}>
            <View style={styles.flex}>
              <NativeButton
                label="Apply"
                variant="filled"
                size="regular"
                disabled={approveProposal.isPending}
                onPress={() =>
                  approveProposal.mutate(
                    { proposalId: p.id, sessionId: session.id },
                    {
                      onError: (err) =>
                        showToast({
                          title: getErrorMessage(err),
                          tone: "error",
                        }),
                    },
                  )
                }
              />
            </View>
            <View style={styles.flex}>
              <NativeButton
                label="Dismiss"
                variant="outlined"
                size="regular"
                disabled={dismissProposal.isPending}
                onPress={() =>
                  dismissProposal.mutate(
                    { proposalId: p.id, sessionId: session.id },
                    {
                      onError: (err) =>
                        showToast({
                          title: getErrorMessage(err),
                          tone: "error",
                        }),
                    },
                  )
                }
              />
            </View>
          </View>
        )}
      </View>
    );
  };

  const renderMessage = (msg: AgentMessage) => {
    const isUser = msg.role === "user";
    const toolCount = msg.toolCalls.length;
    const toolsExpanded = expandedToolMsgId === msg.id;

    return (
      <View
        key={msg.id}
        style={[
          styles.msgWrap,
          isUser ? styles.msgWrapUser : styles.msgWrapAssistant,
        ]}
      >
        {!isUser && toolCount > 0 && (
          <Pressable
            onPress={() => setExpandedToolMsgId(toolsExpanded ? null : msg.id)}
            style={[styles.toolStrip, { backgroundColor: palette.subtle }]}
          >
            <Ionicons
              name="construct-outline"
              size={13}
              color={palette.inkFaint}
            />
            <Text style={[styles.toolText, { color: palette.inkMuted }]}>
              {toolsExpanded
                ? msg.toolCalls.map((t) => t.tool.replace(/_/g, " ")).join(", ")
                : "Checked your tasks"}
            </Text>
            <Ionicons
              name={toolsExpanded ? "chevron-up" : "chevron-down"}
              size={13}
              color={palette.inkFaint}
            />
          </Pressable>
        )}
        <View
          style={[
            styles.bubble,
            isUser
              ? { backgroundColor: palette.accent }
              : { backgroundColor: palette.surface },
          ]}
        >
          {isUser ? (
            <Text style={[styles.bubbleText, { color: palette.accentInk }]}>
              {msg.content}
            </Text>
          ) : (
            <MarkdownText
              content={msg.content}
              color={palette.ink}
              codeBg={palette.subtle}
              fontSize={15}
            />
          )}
        </View>
      </View>
    );
  };

  const agentEnabled = statusQuery.data?.enabled ?? true;

  return (
    <View style={[styles.safe, { backgroundColor: palette.canvas }]}>
      <Stack.Screen options={{ title: session?.title || "Steward" }} />

      <Stack.Toolbar placement="left">
        {Platform.OS === "ios" ? (
          <Stack.Toolbar.Menu icon="clock" title="Conversations">
            {sessions.length === 0 ? (
              <Stack.Toolbar.MenuAction disabled onPress={() => undefined}>
                No previous conversations
              </Stack.Toolbar.MenuAction>
            ) : (
              sessions.slice(0, 10).map((s) => (
                <Stack.Toolbar.MenuAction
                  key={s.id}
                  isOn={s.id === selectedSessionId}
                  onPress={() => setSelectedSessionId(s.id)}
                >
                  {s.title}
                </Stack.Toolbar.MenuAction>
              ))
            )}
          </Stack.Toolbar.Menu>
        ) : (
          <Stack.Toolbar.Button
            icon={MATERIAL_ICONS.history}
            accessibilityLabel="Conversations"
            onPress={() => setHistorySheetOpen(true)}
          />
        )}
      </Stack.Toolbar>

      {hasMessages && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon={
              Platform.OS === "ios" ? "square.and.pencil" : MATERIAL_ICONS.add
            }
            accessibilityLabel="New conversation"
            onPress={handleNewChat}
          />
        </Stack.Toolbar>
      )}

      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        {!agentEnabled ? (
          <View style={styles.center}>
            <Text style={[styles.emptyTitle, { color: palette.ink }]}>
              Steward is not configured
            </Text>
            <Text style={[styles.emptyBody, { color: palette.inkMuted }]}>
              Enable model credentials on your Horologia server to chat with
              Steward.
            </Text>
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={styles.messages}
            onContentSizeChange={() => {
              if (hasMessages) {
                scrollRef.current?.scrollToEnd({ animated: false });
              }
            }}
          >
            {(!session || session.messages.length === 0) && !isRunning ? (
              <View style={styles.emptyState}>
                <View
                  style={[
                    styles.emblem,
                    { backgroundColor: palette.accentSoft },
                  ]}
                >
                  <Ionicons
                    name="sparkles"
                    size={26}
                    color={palette.accentSoftInk}
                  />
                </View>
                <Text style={[styles.emptyTitle, { color: palette.ink }]}>
                  Steward
                </Text>
                <Text style={[styles.emptyBody, { color: palette.inkMuted }]}>
                  Ask to create tasks, adjust schedules, or check what's due.
                </Text>
                <View style={styles.starters}>
                  {STARTERS.map((prompt) => (
                    <Pressable
                      key={prompt}
                      onPress={() => void handleSend(prompt)}
                      style={({ pressed }) => [
                        styles.starterChip,
                        {
                          backgroundColor: pressed
                            ? palette.hover
                            : palette.surface,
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
                        { backgroundColor: palette.surface },
                      ]}
                    >
                      {session.activeRun.toolCalls.length > 0 && (
                        <Text
                          style={[styles.toolText, { color: palette.inkFaint }]}
                        >
                          Checking your household…
                        </Text>
                      )}
                      {session.activeRun.text ? (
                        <MarkdownText
                          content={session.activeRun.text}
                          color={palette.ink}
                          codeBg={palette.subtle}
                          fontSize={15}
                        />
                      ) : (
                        <View style={styles.thinkingRow}>
                          <ExpressiveLoader size="small" />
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
                      { backgroundColor: palette.overdueSoft },
                    ]}
                  >
                    <Text
                      style={[
                        styles.errorText,
                        { color: palette.overdueSoftInk },
                      ]}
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
          <SafeAreaView
            edges={Platform.OS === "ios" && !keyboardOpen ? ["bottom"] : []}
            style={[styles.composerWrap, { backgroundColor: palette.canvas }]}
          >
            <View
              style={[
                styles.composerCapsule,
                { backgroundColor: palette.surface },
              ]}
            >
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder="Ask Steward…"
                placeholderTextColor={palette.inkFaint}
                cursorColor={palette.accent}
                selectionColor={palette.accentSoft}
                multiline
                maxLength={4000}
                style={[styles.input, { color: palette.ink }]}
              />
              {isRunning && selectedSessionId ? (
                <Pressable
                  onPress={() => cancelRun.mutate(selectedSessionId)}
                  accessibilityRole="button"
                  accessibilityLabel="Stop Steward"
                  style={[styles.sendBtn, { backgroundColor: palette.overdue }]}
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
          </SafeAreaView>
        )}
      </KeyboardAvoidingView>

      <SessionHistorySheet
        visible={historySheetOpen}
        sessions={sessions}
        selectedSessionId={selectedSessionId}
        onSelect={(id) => setSelectedSessionId(id)}
        onDismiss={() => setHistorySheetOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  messages: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    gap: 12,
  },
  emptyState: {
    alignItems: "center",
    paddingTop: 36,
    paddingHorizontal: 12,
    gap: 10,
  },
  emblem: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 22,
    fontWeight: "700",
  },
  emptyBody: {
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
    maxWidth: 300,
  },
  starters: {
    width: "100%",
    gap: 8,
    marginTop: 12,
  },
  starterChip: {
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  starterText: {
    fontSize: 14.5,
    fontWeight: "500",
  },
  msgWrap: {
    gap: 6,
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
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    alignSelf: "flex-start",
  },
  toolText: {
    fontSize: 12,
  },
  bubble: {
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 6,
  },
  bubbleText: {
    fontSize: 15,
    lineHeight: 21,
  },
  thinkingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  thinkingText: {
    fontSize: 14,
  },
  errorBox: {
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    fontSize: 13.5,
  },
  proposalsBlock: {
    gap: 10,
    marginTop: 6,
  },
  proposalsHeading: {
    fontSize: 14,
    fontWeight: "600",
    paddingHorizontal: 2,
  },
  proposalCard: {
    borderRadius: 16,
    padding: 15,
    gap: 8,
  },
  proposalHead: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
  },
  proposalTitle: {
    fontSize: 15,
    fontWeight: "600",
    flex: 1,
  },
  statusBadge: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  proposalStatus: {
    fontSize: 12,
    fontWeight: "600",
  },
  proposalSummary: {
    fontSize: 14,
    lineHeight: 20,
  },
  proposalResult: {
    fontSize: 13,
    fontWeight: "500",
  },
  proposalActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  composerWrap: {
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 12,
  },
  composerCapsule: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    borderRadius: 24,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 6,
  },
  input: {
    flex: 1,
    maxHeight: 110,
    paddingVertical: 8,
    fontSize: 15,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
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
