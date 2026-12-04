import { useMutation, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import {
  ArrowDown,
  ClipboardCheck,
  PanelLeft,
  Plus,
  SendHorizontal,
  Square,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import {
  SessionRail,
  StewardDisabled,
} from "../components/steward/SessionRail";
import {
  LiveTurn,
  MessageItem,
  PendingPrompt,
  ProposalCard,
  TurnError,
} from "../components/steward/StewardThread";
import {
  runFromActive,
  useAgentSessionStream,
  type LiveRun,
} from "../lib/agentStream";
import {
  HorologiaApiError,
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  unwrapVoid,
  type AgentSessionDetail,
} from "../lib/api";
import {
  useAgentModels,
  useAgentSession,
  useAgentSessions,
  useAgentStatus,
} from "../lib/queries";
import {
  readStorageMap,
  readStorageString,
  writeStorageMap,
  writeStorageString,
} from "../lib/stewardStorage";
import { useToast } from "../lib/toast";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";

const stewardRoute = getRouteApi("/steward");

const STARTERS = [
  "When did we last complete our recent household tasks?",
  "Draft a Starlark rule that triggers a follow-up chore when another finishes",
  "Help me set up an away period and see which routines will pause",
  "Review our tasks by area and suggest seasonal windows or cadence tweaks",
] as const;

const LAST_SESSION_KEY = "horologia:steward:lastSession";
const DRAFTS_KEY = "horologia:steward:drafts";
const MODEL_KEY = "horologia:steward:model";
const EFFORT_KEY = "horologia:steward:effort";
const NEW_DRAFT = "__new__";
const AUTO_EFFORT = "auto";
const MAX_COMPOSER_HEIGHT_PX = 200;

function useDrafts() {
  const [drafts, setDrafts] = useState(() => readStorageMap(DRAFTS_KEY));
  useEffect(() => writeStorageMap(DRAFTS_KEY, drafts), [drafts]);

  const set = useCallback(
    (key: string, text: string | ((current: string) => string)) => {
      setDrafts((current) => {
        const value =
          typeof text === "function" ? text(current[key] ?? "") : text;
        if ((current[key] ?? "") === value) return current;
        const next = { ...current };
        if (value === "") {
          delete next[key];
        } else {
          next[key] = value;
        }
        return next;
      });
    },
    [],
  );

  return { get: (key: string) => drafts[key] ?? "", set };
}

function useStewardModel(enabled: boolean) {
  const modelsQuery = useAgentModels(enabled);
  const [storedModel, setStoredModel] = useState(() =>
    readStorageString(MODEL_KEY),
  );
  const [effort, setEffort] = useState(
    () => readStorageString(EFFORT_KEY) ?? AUTO_EFFORT,
  );

  const list = modelsQuery.data?.models ?? [];
  const fallback = modelsQuery.data?.defaultModel ?? list[0] ?? null;
  const model =
    storedModel !== null && list.includes(storedModel) ? storedModel : fallback;
  const levels = [AUTO_EFFORT, ...(modelsQuery.data?.effortLevels ?? [])];
  const activeEffort = levels.includes(effort) ? effort : AUTO_EFFORT;

  useEffect(() => writeStorageString(MODEL_KEY, storedModel), [storedModel]);
  useEffect(() => writeStorageString(EFFORT_KEY, effort), [effort]);

  return {
    model,
    models: list,
    effort: activeEffort,
    levels,
    setModel: setStoredModel,
    setEffort,
    reasoningEffort: activeEffort === AUTO_EFFORT ? null : activeEffort,
  };
}

function lastUserPrompt(session: AgentSessionDetail): string | null {
  for (let i = session.messages.length - 1; i >= 0; i -= 1) {
    const msg = session.messages[i];
    if (msg?.role === "user") return msg.content;
  }
  return null;
}

function Starters({
  autonomy,
  onPick,
}: {
  autonomy: "propose" | "direct";
  onPick: (prompt: string) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto mt-auto w-full max-w-[640px] px-4 pb-6 md:mb-auto md:pb-0">
        <h2 className="font-display text-[21px] font-medium tracking-tight text-ink">
          Ask the Steward
        </h2>
        <p className="mt-1.5 max-w-prose text-[14px] leading-relaxed text-ink-muted">
          It reads your household tasks, completion history, away periods, and
          rules, previews candidate schedules, and drafts Starlark automations
          with 60-day simulations.{" "}
          {autonomy === "direct"
            ? "Changes apply immediately with a receipt."
            : "Every change waits for your approval first."}
        </p>
        <ul className="mt-4 grid gap-2 sm:grid-cols-2" aria-label="Suggestions">
          {STARTERS.map((prompt) => (
            <li key={prompt} className="grid">
              <button
                type="button"
                onClick={() => onPick(prompt)}
                className="rounded-lg border border-border bg-surface px-3.5 py-2.5 text-left text-[13.5px] leading-snug text-ink transition-colors hover:border-border-strong hover:bg-subtle"
              >
                {prompt}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

interface PendingSend {
  sessionId: string | null;
  content: string;
}

function Workspace({ autonomy }: { autonomy: "propose" | "direct" }) {
  const search = stewardRoute.useSearch();
  const navigate = stewardRoute.useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const selected = search.session;
  const drafts = useDrafts();
  const modelPicker = useStewardModel(true);

  const [railOpen, setRailOpen] = useState(false);
  const [proposalsOpen, setProposalsOpen] = useState(false);
  const [pending, setPending] = useState<PendingSend | null>(null);
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedBottomRef = useRef(true);

  const sessionsQuery = useAgentSessions(true);
  const list = useMemo(
    () =>
      [...(sessionsQuery.data ?? [])].sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      ),
    [sessionsQuery.data],
  );

  const sessionQuery = useAgentSession(selected ?? null, true);
  const detail = selected === undefined ? undefined : sessionQuery.data;

  const invalidateSessionAndLists = useCallback(
    (sid?: string | null) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions });
      const target = sid ?? selected;
      if (target) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.agentSession(target),
        });
      }
    },
    [queryClient, selected],
  );

  const invalidateHouseholdData = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.areas });
    void queryClient.invalidateQueries({ queryKey: queryKeys.awayPeriods });
    void queryClient.invalidateQueries({ queryKey: queryKeys.rules });
    void queryClient.invalidateQueries({ queryKey: ["events"] });
  }, [queryClient]);

  const stream = useAgentSessionStream(
    selected ?? null,
    selected !== undefined,
    {
      onProposalCreated: (proposal) => {
        invalidateSessionAndLists(proposal.sessionId);
        if (proposal.status === "applied") {
          invalidateHouseholdData();
        }
      },
      onRunCompleted: () => invalidateSessionAndLists(),
      onRunEnded: () => invalidateSessionAndLists(),
    },
  );

  const activeFallback = useMemo<LiveRun | null>(() => {
    const active = detail?.activeRun;
    return active ? runFromActive(active) : null;
  }, [detail?.activeRun]);

  const running = stream.running || detail?.running === true;
  const run = running ? (stream.run ?? activeFallback) : null;
  const lastError =
    !running && (stream.lastError ?? detail?.lastError ?? null) !== null
      ? (stream.lastError ?? detail?.lastError ?? null)
      : null;

  const openSession = useCallback(
    (id: string | undefined) => {
      void navigate({
        search: id === undefined ? { new: true } : { session: id },
      });
    },
    [navigate],
  );

  const focusInput = useCallback(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  // Remember last open session; forget 404s.
  useEffect(() => {
    if (selected !== undefined) {
      writeStorageString(LAST_SESSION_KEY, selected);
    }
  }, [selected]);

  const missingSession =
    sessionQuery.error instanceof HorologiaApiError &&
    sessionQuery.error.status === 404;
  useEffect(() => {
    if (missingSession && readStorageString(LAST_SESSION_KEY) === selected) {
      writeStorageString(LAST_SESSION_KEY, null);
    }
  }, [missingSession, selected]);

  // Reopen last chat when navigating to /steward without params.
  const last =
    selected === undefined && search.new !== true && search.prompt === undefined
      ? readStorageString(LAST_SESSION_KEY)
      : null;
  const lastExists = last !== null && list.some((s) => s.id === last);
  const restoring = last !== null && (sessionsQuery.isPending || lastExists);

  useEffect(() => {
    if (last === null || !sessionsQuery.isSuccess) return;
    if (lastExists) {
      void navigate({ search: { session: last }, replace: true });
    } else {
      writeStorageString(LAST_SESSION_KEY, null);
    }
  }, [last, lastExists, sessionsQuery.isSuccess, navigate]);

  // Handle ?prompt=... from RulesPage ("Draft with Steward").
  const setDraft = drafts.set;
  useEffect(() => {
    if (search.prompt === undefined) return;
    setDraft(NEW_DRAFT, search.prompt);
    void navigate({ search: { new: true }, replace: true });
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [search.prompt, setDraft, navigate]);

  const draftKey = selected ?? NEW_DRAFT;
  const draft = drafts.get(draftKey);

  // Auto-grow composer height with text.
  useLayoutEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, MAX_COMPOSER_HEIGHT_PX)}px`;
  }, [draft]);

  // Smart stick-to-bottom scrolling: stays pinned while at bottom, yields when scrolled up.
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom < 48;
    pinnedBottomRef.current = atBottom;
    setIsAtBottom(atBottom);
  }, []);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    pinnedBottomRef.current = true;
    setIsAtBottom(true);
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? "smooth" : "instant",
    });
  }, []);

  useEffect(() => {
    if (pinnedBottomRef.current) {
      scrollToBottom(false);
    }
  }, [
    selected,
    detail?.messages.length,
    detail?.proposals.length,
    pending?.content,
    run?.parts,
    scrollToBottom,
  ]);

  const renameMutation = useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) =>
      unwrapData(
        await api.PATCH("/agent/sessions/{id}", {
          params: { path: { id } },
          body: { title },
        }),
      ),
    onSuccess: (_, vars) => invalidateSessionAndLists(vars.id),
    onError: (err) => pushToast({ title: getErrorMessage(err), tone: "error" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) =>
      unwrapVoid(
        await api.DELETE("/agent/sessions/{id}", {
          params: { path: { id } },
        }),
      ),
    onSuccess: (_, deletedId) => {
      if (readStorageString(LAST_SESSION_KEY) === deletedId) {
        writeStorageString(LAST_SESSION_KEY, null);
      }
      drafts.set(deletedId, "");
      if (deletedId === selected) {
        const next = list.find((item) => item.id !== deletedId);
        void navigate({
          search: next === undefined ? { new: true } : { session: next.id },
          replace: true,
        });
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions });
    },
    onError: (err) => pushToast({ title: getErrorMessage(err), tone: "error" }),
  });

  const sendMutation = useMutation({
    mutationFn: async ({
      sessionId,
      content,
    }: {
      sessionId: string | null;
      content: string;
    }) => {
      let sid = sessionId;
      if (!sid) {
        const created = unwrapData(await api.POST("/agent/sessions"));
        sid = created.id;
        setPending((cur) => (cur ? { ...cur, sessionId: sid } : null));
        openSession(sid);
      }
      return unwrapData(
        await api.POST("/agent/sessions/{id}/messages", {
          params: { path: { id: sid } },
          body: {
            content,
            ...(modelPicker.model ? { model: modelPicker.model } : {}),
            ...(modelPicker.reasoningEffort
              ? { reasoningEffort: modelPicker.reasoningEffort }
              : {}),
          },
        }),
      );
    },
    onSuccess: (res) => {
      invalidateSessionAndLists(res.sessionId);
    },
    onSettled: () => {
      setPending(null);
    },
    onError: (err, vars) => {
      drafts.set(vars.sessionId ?? NEW_DRAFT, (cur) => cur || vars.content);
      pushToast({ title: getErrorMessage(err), tone: "error" });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (id: string) =>
      unwrapData(
        await api.POST("/agent/sessions/{id}/cancel", {
          params: { path: { id } },
        }),
      ),
    onSuccess: () => invalidateSessionAndLists(),
  });

  const submit = useCallback(
    (text: string) => {
      const content = text.trim();
      if (content === "" || sendMutation.isPending || running) return;
      const origin = selected ?? null;
      drafts.set(draftKey, "");
      pinnedBottomRef.current = true;
      setPending({ sessionId: origin, content });
      sendMutation.mutate({ sessionId: origin, content });
    },
    [draftKey, drafts, running, selected, sendMutation],
  );

  const handleApproveProposal = useCallback(
    async (proposalId: string) => {
      setBusyProposalId(proposalId);
      try {
        const updated = unwrapData(
          await api.POST("/agent/proposals/{id}/approve", {
            params: { path: { id: proposalId } },
          }),
        );
        pushToast({
          title: updated.resultSummary ?? `Applied: ${updated.title}`,
        });
        invalidateSessionAndLists();
        invalidateHouseholdData();
      } catch (err) {
        pushToast({ title: getErrorMessage(err), tone: "error" });
      } finally {
        setBusyProposalId(null);
      }
    },
    [invalidateHouseholdData, invalidateSessionAndLists, pushToast],
  );

  const handleDismissProposal = useCallback(
    async (proposalId: string) => {
      setBusyProposalId(proposalId);
      try {
        await api
          .POST("/agent/proposals/{id}/dismiss", {
            params: { path: { id: proposalId } },
          })
          .then(unwrapData);
        invalidateSessionAndLists();
      } catch (err) {
        pushToast({ title: getErrorMessage(err), tone: "error" });
      } finally {
        setBusyProposalId(null);
      }
    },
    [invalidateSessionAndLists, pushToast],
  );

  const newSession = () => {
    openSession(undefined);
    setRailOpen(false);
    focusInput();
  };

  const pendingHere =
    pending !== null && (pending.sessionId ?? undefined) === selected
      ? pending
      : null;

  const proposals = detail?.proposals ?? [];
  const pendingProposalCount = proposals.filter(
    (p) => p.status === "pending",
  ).length;
  const title =
    selected === undefined
      ? "New chat"
      : detail?.title.trim() || (sessionQuery.isPending ? "" : "Untitled chat");

  const canSend = draft.trim() !== "" && !running && !sendMutation.isPending;

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) submit(draft);
    }
  };

  const showStarters =
    selected === undefined
      ? pendingHere === null && !restoring
      : detail !== undefined &&
        detail.messages.length === 0 &&
        !running &&
        pendingHere === null &&
        lastError === null;

  return (
    <div
      className={cn(
        "relative grid h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))] grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-hidden md:h-dvh lg:grid-cols-[240px_minmax(0,1fr)]",
        proposalsOpen &&
          "xl:grid-cols-[220px_minmax(380px,1fr)_minmax(340px,0.95fr)]",
      )}
    >
      {railOpen && (
        <button
          type="button"
          aria-label="Close chats"
          onClick={() => setRailOpen(false)}
          className="absolute inset-0 z-20 bg-black/25 lg:hidden"
        />
      )}

      <SessionRail
        sessions={sessionsQuery}
        list={list}
        selected={selected}
        open={railOpen}
        onPick={() => setRailOpen(false)}
        onNew={newSession}
        onRename={(id, nextTitle) =>
          renameMutation.mutate({ id, title: nextTitle })
        }
        onDelete={(id) => deleteMutation.mutate(id)}
      />

      <section
        aria-label={title || "Steward chat"}
        className="flex min-h-0 min-w-0 flex-col bg-canvas"
      >
        {/* Header */}
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-surface px-3 sm:px-4">
          <Button
            variant="ghost"
            size="icon-sm"
            className="lg:hidden"
            aria-label={railOpen ? "Hide chats" : "Show chats"}
            aria-expanded={railOpen}
            onClick={() => setRailOpen((v) => !v)}
          >
            {railOpen ? (
              <X className="h-4 w-4" />
            ) : (
              <PanelLeft className="h-4 w-4" />
            )}
          </Button>
          <h1 className="min-w-0 flex-1 truncate text-[14.5px] font-semibold text-ink">
            {title}
          </h1>
          {proposals.length > 0 && (
            <Button
              variant={proposalsOpen ? "secondary" : "ghost"}
              size="sm"
              aria-expanded={proposalsOpen}
              onClick={() => setProposalsOpen((v) => !v)}
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              <span>Proposals</span>
              <span
                className={cn(
                  "rounded-full px-1.5 text-[11px] font-semibold tabular-nums",
                  pendingProposalCount > 0
                    ? "bg-ochre-soft text-ochre"
                    : "bg-subtle text-ink-faint",
                )}
              >
                {proposals.length}
              </span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="lg:hidden"
            aria-label="New chat"
            onClick={newSession}
          >
            <Plus className="h-4 w-4" />
          </Button>
        </header>

        {/* Thread viewport */}
        {showStarters ? (
          <Starters autonomy={autonomy} onPick={(p) => submit(p)} />
        ) : sessionQuery.isError && selected !== undefined ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            <div className="max-w-md space-y-3 text-center">
              <p className="text-[15px] font-semibold text-ink">
                Couldn&apos;t open this chat
              </p>
              <p className="text-[13px] text-ink-muted">
                {getErrorMessage(sessionQuery.error)}
              </p>
              <div className="flex justify-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void sessionQuery.refetch()}
                >
                  Retry
                </Button>
                <Button variant="primary" size="sm" onClick={newSession}>
                  <Plus className="h-3.5 w-3.5" />
                  Start a new chat
                </Button>
              </div>
            </div>
          </div>
        ) : (selected !== undefined && detail === undefined) || restoring ? (
          <div className="min-h-0 flex-1 overflow-hidden">
            <div className="mx-auto max-w-[640px] space-y-4 px-4 pt-8">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-14 animate-pulse rounded-lg bg-subtle"
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="relative min-h-0 flex-1">
            <div
              ref={scrollRef}
              onScroll={handleScroll}
              role="log"
              aria-busy={running || pendingHere !== null}
              className="h-full overflow-y-auto overscroll-contain px-4 sm:px-6"
            >
              <div className="mx-auto flex w-full max-w-[640px] flex-col gap-7 pt-6 pb-10">
                {detail?.messages.map((msg) => (
                  <MessageItem key={msg.id} message={msg} />
                ))}
                {pendingHere && <PendingPrompt content={pendingHere.content} />}
                {(running || pendingHere !== null) && (
                  <LiveTurn run={running ? run : null} />
                )}
                {lastError && (
                  <TurnError
                    message={lastError}
                    retrying={sendMutation.isPending}
                    onRetry={
                      detail
                        ? (() => {
                            const prompt = lastUserPrompt(detail);
                            return prompt ? () => submit(prompt) : undefined;
                          })()
                        : undefined
                    }
                  />
                )}
                {proposals.length > 0 && !proposalsOpen && (
                  <div className="grid gap-3 pt-1">
                    {proposals.map((prop) => (
                      <ProposalCard
                        key={prop.id}
                        proposal={prop}
                        busy={busyProposalId === prop.id}
                        onApprove={(id) => void handleApproveProposal(id)}
                        onDismiss={(id) => void handleDismissProposal(id)}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>

            {!isAtBottom && (
              <button
                type="button"
                onClick={() => scrollToBottom(true)}
                className="absolute bottom-3 left-1/2 z-10 inline-flex h-7 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 text-[12px] font-medium text-ink shadow-[var(--shadow-pop)] hover:bg-subtle"
              >
                <ArrowDown className="h-3 w-3" />
                Latest
              </button>
            )}
          </div>
        )}

        {/* Docked composer */}
        <div className="shrink-0 px-3 pt-1 pb-3 sm:px-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canSend) submit(draft);
            }}
            className={cn(
              "mx-auto max-w-[640px] rounded-lg border border-border-strong bg-surface p-1.5 shadow-[0_1px_2px_rgba(35,32,28,0.04)] transition-colors focus-within:border-accent",
              running && "bg-subtle shadow-none",
            )}
          >
            <label htmlFor="steward-prompt" className="sr-only">
              Message the Steward
            </label>
            <textarea
              id="steward-prompt"
              ref={inputRef}
              value={draft}
              rows={1}
              placeholder={
                running
                  ? "The Steward is working…"
                  : "Ask about your household or draft a Starlark rule…"
              }
              disabled={running}
              onChange={(e) => drafts.set(draftKey, e.target.value)}
              onKeyDown={handleKeyDown}
              className="block max-h-52 min-h-10 w-full resize-none bg-transparent px-2.5 pt-2 pb-1 text-[14.5px] leading-6 text-ink placeholder:text-ink-faint focus:outline-none disabled:cursor-not-allowed disabled:text-ink-muted"
            />
            <div className="flex min-w-0 items-center gap-1.5 px-1 pt-0.5">
              {modelPicker.model && modelPicker.models.length > 1 ? (
                <select
                  aria-label="Model"
                  value={modelPicker.model}
                  onChange={(e) => modelPicker.setModel(e.target.value)}
                  disabled={running}
                  className="max-w-44 truncate rounded-md border border-transparent bg-transparent px-2 py-1 text-[12px] text-ink-muted hover:bg-hover hover:text-ink focus:border-border focus:outline-none"
                >
                  {modelPicker.models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : modelPicker.model ? (
                <span className="truncate px-2 text-[11.5px] text-ink-faint">
                  {modelPicker.model}
                </span>
              ) : null}

              {modelPicker.levels.length > 1 && (
                <select
                  aria-label="Reasoning effort"
                  value={modelPicker.effort}
                  onChange={(e) => modelPicker.setEffort(e.target.value)}
                  disabled={running}
                  className="rounded-md border border-transparent bg-transparent px-2 py-1 text-[12px] text-ink-muted hover:bg-hover hover:text-ink focus:border-border focus:outline-none"
                >
                  {modelPicker.levels.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      Effort: {lvl === AUTO_EFFORT ? "Auto" : lvl}
                    </option>
                  ))}
                </select>
              )}

              <span className="flex-1" />

              {running && selected !== undefined ? (
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  disabled={cancelMutation.isPending}
                  onClick={() => cancelMutation.mutate(selected)}
                  title="Stop. A run keeps going if you leave or refresh this page."
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  {cancelMutation.isPending ? "Stopping" : "Stop"}
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={!canSend}
                  title="Send (Enter). Shift+Enter starts a new line."
                >
                  <SendHorizontal className="h-3.5 w-3.5" />
                  {sendMutation.isPending ? "Sending" : "Send"}
                </Button>
              )}
            </div>
          </form>
        </div>
      </section>

      {/* Optional side-by-side Proposals panel */}
      {proposalsOpen && (
        <aside
          aria-label="Proposals"
          className="absolute inset-y-0 right-0 z-30 flex w-full flex-col border-l border-border bg-surface shadow-[var(--shadow-pop)] sm:w-[min(34rem,100%)] xl:static xl:z-auto xl:w-auto xl:shadow-none"
        >
          <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
            <h2 className="text-[13.5px] font-semibold text-ink">
              Proposals ({proposals.length})
            </h2>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close proposals"
              onClick={() => setProposalsOpen(false)}
            >
              <X className="h-4 w-4" />
            </Button>
          </header>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            {proposals.map((prop) => (
              <ProposalCard
                key={prop.id}
                proposal={prop}
                busy={busyProposalId === prop.id}
                onApprove={(id) => void handleApproveProposal(id)}
                onDismiss={(id) => void handleDismissProposal(id)}
              />
            ))}
          </div>
        </aside>
      )}
    </div>
  );
}

export function StewardPage() {
  const statusQuery = useAgentStatus(true);

  if (statusQuery.data?.enabled === true) {
    return <Workspace autonomy={statusQuery.data.autonomy} />;
  }

  if (statusQuery.isError) {
    return (
      <div className="mx-auto max-w-md p-6 text-center">
        <p className="text-[15px] font-semibold text-ink">
          Couldn&apos;t reach the Steward
        </p>
        <p className="mt-1 text-[13px] text-ink-muted">
          {getErrorMessage(statusQuery.error)}
        </p>
        <Button
          variant="primary"
          size="sm"
          className="mt-4"
          onClick={() => void statusQuery.refetch()}
        >
          Retry
        </Button>
      </div>
    );
  }

  if (statusQuery.isPending) {
    return (
      <div className="flex h-12 items-center border-b border-border px-4 text-[13px] text-ink-faint">
        Checking Steward…
      </div>
    );
  }

  return <StewardDisabled />;
}
