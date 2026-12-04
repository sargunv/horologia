import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { useAgentSessionStream } from "../lib/agentStream";
import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  unwrapVoid,
  type AgentMessage,
  type AgentMessagePart,
  type AgentProposal,
  type AgentSessionSummary,
} from "../lib/api";
import { formatRelativeTime } from "../lib/dates";
import {
  useAgentModels,
  useAgentSession,
  useAgentSessions,
  useAgentStatus,
} from "../lib/queries";
import { useSteward } from "../lib/steward";
import { useToast } from "../lib/toast";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/DropdownMenu";
import { Input } from "../ui/Input";

const STARTER_PROMPTS: ReadonlyArray<{
  label: string;
  hint: string;
  prompt: string;
}> = [
  {
    label: "When did we last…?",
    hint: "Search recent task completions",
    prompt: "When did we last complete our recent household tasks?",
  },
  {
    label: "Draft a Starlark rule",
    hint: "Plain English → validated & simulated rule",
    prompt:
      "Help me write a Starlark automation rule that triggers a follow-up task when another task is completed.",
  },
  {
    label: "Set up an away period",
    hint: "Pause routines while traveling",
    prompt:
      "We're going away soon—help me set up an away period and see which routines will pause.",
  },
  {
    label: "Adjust area schedules",
    hint: "Bulk seasonal windows or cadences",
    prompt:
      "Show me our tasks grouped by area so we can adjust their schedules or seasonal windows.",
  },
];

const TOOL_LABELS: Record<string, string> = {
  get_household_overview: "Checked household overview",
  list_tasks: "Inspected tasks",
  list_task_events: "Checked task history",
  list_rules: "Inspected automation rules",
  preview_schedule: "Previewed schedule",
  simulate_rule: "Simulated Starlark rule",
  propose_create_task: "Drafted new task",
  propose_update_tasks: "Drafted task updates",
  propose_away_period: "Drafted away period",
  propose_rule: "Drafted & simulated rule",
};

function friendlyToolName(tool: string): string {
  return TOOL_LABELS[tool] ?? tool.replaceAll("_", " ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(obj: Record<string, unknown>, key: string): string | null {
  const val = obj[key];
  return typeof val === "string" ? val : null;
}

function readNumber(obj: Record<string, unknown>, key: string): number | null {
  const val = obj[key];
  return typeof val === "number" ? val : null;
}

// ---------------------------------------------------------------------------
// Safe Lightweight Markdown Renderer (zero dangerouslySetInnerHTML)
// ---------------------------------------------------------------------------

function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = pattern.exec(text);
  let keyIdx = 0;

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={keyIdx++}
          className="rounded bg-hover px-1 py-0.5 font-mono text-[11.5px] text-ink"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={keyIdx++} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={keyIdx++} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    lastIndex = match.index + token.length;
    match = pattern.exec(text);
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function MarkdownText({ text }: { text: string }) {
  const blocks = useMemo(() => {
    const out: Array<
      | { kind: "code"; lang: string; code: string }
      | { kind: "heading"; level: number; text: string }
      | { kind: "ul"; items: string[] }
      | { kind: "ol"; items: string[] }
      | { kind: "p"; text: string }
    > = [];
    const lines = text.replace(/\r\n/g, "\n").split("\n");
    let i = 0;
    while (i < lines.length) {
      const line = lines[i] ?? "";
      if (line.trimStart().startsWith("```")) {
        const lang = line.trimStart().slice(3).trim();
        const codeLines: string[] = [];
        i += 1;
        while (
          i < lines.length &&
          !(lines[i] ?? "").trimStart().startsWith("```")
        ) {
          codeLines.push(lines[i] ?? "");
          i += 1;
        }
        i += 1;
        out.push({ kind: "code", lang, code: codeLines.join("\n") });
        continue;
      }
      if (line.trim() === "") {
        i += 1;
        continue;
      }
      const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line.trim());
      if (headingMatch) {
        out.push({
          kind: "heading",
          level: (headingMatch[1] ?? "#").length,
          text: headingMatch[2] ?? "",
        });
        i += 1;
        continue;
      }
      if (/^\s*[-*]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i] ?? "")) {
          items.push((lines[i] ?? "").replace(/^\s*[-*]\s+/, ""));
          i += 1;
        }
        out.push({ kind: "ul", items });
        continue;
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i] ?? "")) {
          items.push((lines[i] ?? "").replace(/^\s*\d+\.\s+/, ""));
          i += 1;
        }
        out.push({ kind: "ol", items });
        continue;
      }
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        (lines[i] ?? "").trim() !== "" &&
        !(lines[i] ?? "").trimStart().startsWith("```") &&
        !/^(#{1,3})\s+/.test((lines[i] ?? "").trim()) &&
        !/^\s*[-*]\s+/.test(lines[i] ?? "") &&
        !/^\s*\d+\.\s+/.test(lines[i] ?? "")
      ) {
        paraLines.push(lines[i] ?? "");
        i += 1;
      }
      out.push({ kind: "p", text: paraLines.join("\n") });
    }
    return out;
  }, [text]);

  return (
    <div className="space-y-2 text-[13px] leading-relaxed text-ink">
      {blocks.map((block, idx) => {
        if (block.kind === "code") {
          return (
            <pre
              key={idx}
              className="overflow-x-auto rounded-md border border-border bg-rail/80 p-2.5 font-mono text-[11.5px] leading-snug text-ink"
            >
              <code>{block.code}</code>
            </pre>
          );
        }
        if (block.kind === "heading") {
          return (
            <p
              key={idx}
              className={cn(
                "font-semibold text-ink",
                block.level === 1 ? "text-[14px]" : "text-[13px]",
              )}
            >
              {renderInlineMarkdown(block.text)}
            </p>
          );
        }
        if (block.kind === "ul") {
          return (
            <ul key={idx} className="list-disc space-y-1 pl-4">
              {block.items.map((item, j) => (
                <li key={j}>{renderInlineMarkdown(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.kind === "ol") {
          return (
            <ol key={idx} className="list-decimal space-y-1 pl-4">
              {block.items.map((item, j) => (
                <li key={j}>{renderInlineMarkdown(item)}</li>
              ))}
            </ol>
          );
        }
        return (
          <p key={idx} className="whitespace-pre-wrap break-words">
            {renderInlineMarkdown(block.text)}
          </p>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reasoning & Tool Call Disclosures
// ---------------------------------------------------------------------------

function ReasoningBlock({
  text,
  streaming = false,
}: {
  text: string;
  streaming?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!text.trim()) return null;
  return (
    <div className="rounded-md border border-border/70 bg-rail/50">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11.5px] text-ink-muted hover:text-ink"
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
        )}
        <span>{streaming ? "Thinking…" : "Thought process"}</span>
      </button>
      {open && (
        <div className="border-t border-border/60 px-2.5 py-2 text-[11.5px] leading-relaxed whitespace-pre-wrap text-ink-muted">
          {text}
        </div>
      )}
    </div>
  );
}

function ToolCallBadge({
  tool,
  status,
  argumentsObj,
  result,
}: {
  tool: string;
  status: "running" | "ok" | "error";
  argumentsObj: Record<string, unknown>;
  result?: string | null;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="rounded-md border border-border/80 bg-surface">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-ink-muted hover:bg-hover/40"
      >
        {status === "running" ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-ochre" />
        ) : status === "ok" ? (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-sage" />
        ) : (
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-terracotta" />
        )}
        <Wrench className="h-3 w-3 shrink-0 text-ink-faint" />
        <span className="min-w-0 flex-1 truncate font-medium text-ink">
          {friendlyToolName(tool)}
        </span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
        )}
      </button>
      {expanded && (
        <div className="space-y-1.5 border-t border-border/60 px-2.5 py-2 font-mono text-[11px] text-ink-muted">
          {Object.keys(argumentsObj).length > 0 && (
            <div>
              <p className="mb-0.5 text-[10px] font-semibold tracking-wide text-ink-faint uppercase">
                Arguments
              </p>
              <pre className="max-h-32 overflow-auto rounded bg-rail/70 p-1.5 whitespace-pre-wrap">
                {JSON.stringify(argumentsObj, null, 2)}
              </pre>
            </div>
          )}
          {result && (
            <div>
              <p className="mb-0.5 text-[10px] font-semibold tracking-wide text-ink-faint uppercase">
                Result
              </p>
              <pre className="max-h-40 overflow-auto rounded bg-rail/70 p-1.5 whitespace-pre-wrap">
                {result}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Proposal Review Card
// ---------------------------------------------------------------------------

function ProposalCard({
  proposal,
  onApprove,
  onDismiss,
  busy,
}: {
  proposal: AgentProposal;
  onApprove: (id: string) => void;
  onDismiss: (id: string) => void;
  busy: boolean;
}) {
  const preview = isRecord(proposal.preview) ? proposal.preview : null;
  const source = preview ? readString(preview, "source") : null;
  const simSummary = preview ? readString(preview, "simulationSummary") : null;
  const simActions =
    preview && Array.isArray(preview["simulationActions"])
      ? preview["simulationActions"].filter(isRecord)
      : [];
  const bulkItems =
    preview && Array.isArray(preview["items"])
      ? preview["items"].filter(isRecord)
      : [];
  const scheduleSummary = preview
    ? readString(preview, "scheduleSummary")
    : null;
  const upcoming =
    preview && Array.isArray(preview["upcoming"])
      ? preview["upcoming"].filter(isRecord)
      : [];
  const awayStart = preview ? readString(preview, "startDate") : null;
  const awayEnd = preview ? readString(preview, "endDate") : null;
  const awayPausedCount = preview
    ? readNumber(preview, "pausedTaskCount")
    : null;

  const [showCode, setShowCode] = useState(true);

  const statusBadge =
    proposal.status === "pending" ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-ochre/15 px-2 py-0.5 text-[11px] font-medium text-ochre">
        Pending approval
      </span>
    ) : proposal.status === "applied" ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-sage-soft px-2 py-0.5 text-[11px] font-medium text-sage">
        <Check className="h-3 w-3" />
        Applied
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 rounded-full bg-hover px-2 py-0.5 text-[11px] font-medium text-ink-faint">
        <XCircle className="h-3 w-3" />
        Dismissed
      </span>
    );

  return (
    <div
      className={cn(
        "rounded-lg border p-3 transition-colors",
        proposal.status === "pending"
          ? "border-ochre/40 bg-ochre/5"
          : proposal.status === "applied"
            ? "border-sage/35 bg-sage-soft/30"
            : "border-border bg-rail/40 opacity-75",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-ink">{proposal.title}</p>
          {proposal.summary && (
            <p className="mt-0.5 text-[12px] text-ink-muted">
              {proposal.summary}
            </p>
          )}
        </div>
        <div className="shrink-0">{statusBadge}</div>
      </div>

      {/* Rule Starlark + 60-day simulation preview */}
      {source && (
        <div className="mt-2.5 space-y-2">
          {simSummary && (
            <div className="flex items-center gap-1.5 rounded-md border border-sage/30 bg-sage-soft/50 px-2.5 py-1.5 text-[11.5px] text-sage">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>{simSummary}</span>
            </div>
          )}
          <div className="rounded-md border border-border bg-surface">
            <button
              type="button"
              onClick={() => setShowCode((s) => !s)}
              className="flex w-full items-center justify-between px-2.5 py-1.5 text-[11px] font-medium text-ink-muted hover:text-ink"
            >
              <span className="flex items-center gap-1.5">
                <Code2 className="h-3.5 w-3.5 text-ink-faint" />
                Starlark source
              </span>
              {showCode ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
            {showCode && (
              <pre className="max-h-56 overflow-auto border-t border-border p-2.5 font-mono text-[11px] leading-snug text-ink">
                <code>{source}</code>
              </pre>
            )}
          </div>
          {simActions.length > 0 && (
            <div className="space-y-1 rounded-md border border-border/80 bg-surface/70 px-2.5 py-2 text-[11.5px]">
              <p className="text-[10.5px] font-semibold tracking-wide text-ink-faint uppercase">
                Projected actions
              </p>
              {simActions.slice(0, 6).map((act, idx) => (
                <div
                  key={idx}
                  className="flex items-baseline gap-2 text-ink-muted"
                >
                  <span className="shrink-0 font-mono text-[11px] text-ink-faint">
                    {readString(act, "date") ?? ""}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium text-ink">
                      {readString(act, "actionKind") ?? ""}
                    </span>{" "}
                    {readString(act, "targetTask") ?? ""}{" "}
                    {readString(act, "detail")
                      ? `— ${readString(act, "detail")}`
                      : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bulk task updates preview */}
      {bulkItems.length > 0 && (
        <ul className="mt-2.5 space-y-1 rounded-md border border-border/80 bg-surface/80 p-2.5 text-[12px]">
          {bulkItems.map((item, idx) => {
            const changes = Array.isArray(item["changes"])
              ? item["changes"].filter(
                  (c): c is string => typeof c === "string",
                )
              : [];
            return (
              <li
                key={idx}
                className="flex items-baseline justify-between gap-2"
              >
                <span className="truncate font-medium text-ink">
                  {readString(item, "taskTitle") ??
                    readString(item, "taskSlug") ??
                    "Task"}
                </span>
                <span className="shrink-0 text-[11.5px] text-ink-muted">
                  {changes.join(", ")}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {/* Create task preview */}
      {scheduleSummary && (
        <div className="mt-2.5 rounded-md border border-border/80 bg-surface/80 px-2.5 py-2 text-[12px]">
          <p className="font-medium text-ink">{scheduleSummary}</p>
          {upcoming.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {upcoming.map((occ, idx) => (
                <span
                  key={idx}
                  className="rounded border border-border bg-rail px-1.5 py-0.5 text-[11px] text-ink-muted tabular-nums"
                >
                  {readString(occ, "label") ?? readString(occ, "date") ?? ""}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Away period preview */}
      {awayStart && awayEnd && (
        <div className="mt-2.5 rounded-md border border-border/80 bg-surface/80 px-2.5 py-2 text-[12px] text-ink-muted">
          <span className="font-medium text-ink">
            {awayStart} → {awayEnd}
          </span>
          {awayPausedCount !== null && (
            <span>
              {" "}
              · pauses {awayPausedCount} routine
              {awayPausedCount === 1 ? "" : "s"}
            </span>
          )}
        </div>
      )}

      {proposal.resultSummary && (
        <p className="mt-2 text-[12px] font-medium text-sage">
          {proposal.resultSummary}
        </p>
      )}

      {proposal.status === "pending" && (
        <div className="mt-3 flex items-center justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => onDismiss(proposal.id)}
          >
            Dismiss
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={busy}
            onClick={() => onApprove(proposal.id)}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            Approve &amp; apply
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Message Rendering
// ---------------------------------------------------------------------------

function AssistantPartsView({
  parts,
  fallbackContent,
  fallbackThinking,
  streaming = false,
}: {
  parts: AgentMessagePart[];
  fallbackContent: string;
  fallbackThinking: string;
  streaming?: boolean;
}) {
  if (parts.length === 0) {
    return (
      <div className="space-y-2">
        {fallbackThinking && (
          <ReasoningBlock text={fallbackThinking} streaming={streaming} />
        )}
        {fallbackContent ? (
          <MarkdownText text={fallbackContent} />
        ) : streaming ? (
          <div className="flex items-center gap-2 text-[12.5px] text-ink-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-faint" />
            <span>Working…</span>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {parts.map((part, idx) => {
        if (part.type === "reasoning") {
          return (
            <ReasoningBlock
              key={idx}
              text={part.text}
              streaming={streaming && idx === parts.length - 1}
            />
          );
        }
        if (part.type === "tool_call") {
          return (
            <ToolCallBadge
              key={part.id || idx}
              tool={part.tool}
              status={part.status}
              argumentsObj={part.arguments}
              result={part.result}
            />
          );
        }
        return <MarkdownText key={idx} text={part.text} />;
      })}
    </div>
  );
}

function MessageRow({ message }: { message: AgentMessage }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] rounded-lg border border-border bg-rail px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap text-ink">
          {message.content}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-faint">
        <Sparkles className="h-3 w-3 text-sage" />
        <span>Steward</span>
        <span>·</span>
        <span>{formatRelativeTime(message.createdAt)}</span>
      </div>
      <AssistantPartsView
        parts={message.parts}
        fallbackContent={message.content}
        fallbackThinking={message.thinking}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Steward Drawer Component
// ---------------------------------------------------------------------------

export function StewardDrawer({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const { pendingPrompt, clearPendingPrompt } = useSteward();

  const statusQuery = useAgentStatus(true);
  const enabled = Boolean(statusQuery.data?.enabled);
  const modelsQuery = useAgentModels(enabled);
  const sessionsQuery = useAgentSessions(true);
  const sessions = useMemo(
    () => sessionsQuery.data ?? [],
    [sessionsQuery.data],
  );

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    null,
  );
  const [draft, setDraft] = useState("");
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [reasoningEffort, setReasoningEffort] = useState<string>("");
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState("");
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Pick the newest session automatically when sessions load.
  useEffect(() => {
    if (selectedSessionId && sessions.some((s) => s.id === selectedSessionId)) {
      return;
    }
    setSelectedSessionId(sessions[0]?.id ?? null);
  }, [sessions, selectedSessionId]);

  // Apply any prefilled prompt (e.g. from RulesPage "Draft with Steward").
  useEffect(() => {
    if (pendingPrompt !== null) {
      setDraft(pendingPrompt);
      clearPendingPrompt();
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [pendingPrompt, clearPendingPrompt]);

  const sessionQuery = useAgentSession(selectedSessionId, true);
  const session = sessionQuery.data ?? null;

  const invalidateSessionAndLists = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions });
    if (selectedSessionId) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.agentSession(selectedSessionId),
      });
    }
  }, [queryClient, selectedSessionId]);

  const invalidateHouseholdData = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.areas });
    void queryClient.invalidateQueries({ queryKey: queryKeys.awayPeriods });
    void queryClient.invalidateQueries({ queryKey: queryKeys.rules });
    void queryClient.invalidateQueries({ queryKey: ["events"] });
  }, [queryClient]);

  const live = useAgentSessionStream(
    selectedSessionId,
    Boolean(selectedSessionId),
    {
      onProposalCreated: (proposal) => {
        invalidateSessionAndLists();
        if (proposal.status === "applied") {
          invalidateHouseholdData();
        }
      },
      onRunCompleted: () => {
        invalidateSessionAndLists();
      },
      onRunEnded: () => {
        invalidateSessionAndLists();
      },
    },
  );

  const isRunning = live.running || Boolean(session?.running);
  const activeRun = live.activeRun ?? session?.activeRun ?? null;
  const lastError = live.lastError ?? session?.lastError ?? null;

  // Auto-scroll to bottom when messages, live deltas, or proposals arrive.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [
    session?.messages.length,
    session?.proposals.length,
    activeRun?.text.length,
    activeRun?.thinking.length,
    activeRun?.toolCalls.length,
  ]);

  const createSessionMutation = useMutation({
    mutationFn: async () => unwrapData(await api.POST("/agent/sessions")),
    onSuccess: (created) => {
      setSelectedSessionId(created.id);
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions });
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    onError: (err) => {
      pushToast({ title: getErrorMessage(err), tone: "error" });
    },
  });

  const renameMutation = useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) =>
      unwrapData(
        await api.PATCH("/agent/sessions/{id}", {
          params: { path: { id } },
          body: { title },
        }),
      ),
    onSuccess: () => {
      setRenaming(false);
      invalidateSessionAndLists();
    },
    onError: (err) => {
      pushToast({ title: getErrorMessage(err), tone: "error" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) =>
      unwrapVoid(
        await api.DELETE("/agent/sessions/{id}", {
          params: { path: { id } },
        }),
      ),
    onSuccess: (_, deletedId) => {
      if (selectedSessionId === deletedId) {
        const remaining = sessions.filter((s) => s.id !== deletedId);
        setSelectedSessionId(remaining[0]?.id ?? null);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions });
    },
    onError: (err) => {
      pushToast({ title: getErrorMessage(err), tone: "error" });
    },
  });

  const sendMutation = useMutation({
    mutationFn: async (content: string) => {
      let sid = selectedSessionId;
      if (!sid) {
        const created = unwrapData(await api.POST("/agent/sessions"));
        sid = created.id;
        setSelectedSessionId(sid);
      }
      return unwrapData(
        await api.POST("/agent/sessions/{id}/messages", {
          params: { path: { id: sid } },
          body: {
            content,
            ...(selectedModel ? { model: selectedModel } : {}),
            ...(reasoningEffort ? { reasoningEffort } : {}),
          },
        }),
      );
    },
    onSuccess: (res) => {
      setDraft("");
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.agentSession(res.sessionId),
      });
    },
    onError: (err) => {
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
    onSuccess: () => {
      invalidateSessionAndLists();
    },
  });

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

  const handleSend = useCallback(() => {
    const trimmed = draft.trim();
    if (!trimmed || isRunning || sendMutation.isPending || !enabled) return;
    sendMutation.mutate(trimmed);
  }, [draft, enabled, isRunning, sendMutation]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const activeSessionSummary: AgentSessionSummary | undefined = sessions.find(
    (s) => s.id === selectedSessionId,
  );
  const activeTitle =
    session?.title ?? activeSessionSummary?.title ?? "Steward";
  const modelOptions = modelsQuery.data?.models ?? [];
  const effortLevels = modelsQuery.data?.effortLevels ?? [];

  return (
    <div className="flex h-full flex-col bg-surface">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Sparkles className="h-4 w-4 shrink-0 text-sage" />
          {renaming && selectedSessionId ? (
            <form
              className="flex min-w-0 flex-1 items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                if (renameText.trim()) {
                  renameMutation.mutate({
                    id: selectedSessionId,
                    title: renameText.trim(),
                  });
                }
              }}
            >
              <Input
                value={renameText}
                onChange={(e) => setRenameText(e.target.value)}
                autoFocus
                className="h-7 text-xs"
                onKeyDown={(e) => {
                  if (e.key === "Escape") setRenaming(false);
                }}
              />
              <Button size="sm" variant="primary" type="submit">
                Save
              </Button>
            </form>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger className="flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-left text-[13.5px] font-semibold text-ink hover:bg-hover focus:outline-none">
                <span className="truncate">{activeTitle}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                <DropdownMenuItem
                  onSelect={() => createSessionMutation.mutate()}
                >
                  <span className="flex items-center gap-2 font-medium text-sage">
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    New conversation
                  </span>
                </DropdownMenuItem>
                {sessions.length > 0 && <DropdownMenuSeparator />}
                <div className="max-h-60 overflow-y-auto">
                  {sessions.map((s) => (
                    <DropdownMenuItem
                      key={s.id}
                      onSelect={() => setSelectedSessionId(s.id)}
                      className={cn(
                        s.id === selectedSessionId && "bg-hover font-medium",
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{s.title}</span>
                      {s.pendingProposalCount > 0 && (
                        <span className="rounded-full bg-ochre/20 px-1.5 text-[10px] font-semibold text-ochre tabular-nums">
                          {s.pendingProposalCount}
                        </span>
                      )}
                    </DropdownMenuItem>
                  ))}
                </div>
                {selectedSessionId && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => {
                        setRenameText(activeTitle);
                        setRenaming(true);
                      }}
                    >
                      <span className="flex items-center gap-2">
                        <Pencil className="h-3.5 w-3.5 text-ink-faint" />
                        Rename conversation
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => deleteMutation.mutate(selectedSessionId)}
                      className="text-terracotta"
                    >
                      <span className="flex items-center gap-2">
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete conversation
                      </span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {enabled && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="New conversation"
              title="New conversation"
              disabled={createSessionMutation.isPending}
              onClick={() => createSessionMutation.mutate()}
            >
              <MessageSquarePlus className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close Steward"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Body */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4"
      >
        {statusQuery.isLoading ? (
          <div className="flex items-center gap-2 py-8 text-[13px] text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin text-ink-faint" />
            <span>Checking Steward…</span>
          </div>
        ) : !enabled ? (
          <div className="space-y-3 rounded-lg border border-border bg-rail/50 p-4 text-[13px]">
            <p className="font-semibold text-ink">Steward is off</p>
            <p className="leading-relaxed text-ink-muted">
              Horologia&apos;s embedded Steward connects to any
              OpenAI-compatible endpoint (like LiteLLM, OpenAI, or Ollama) to
              draft Starlark rules with 60-day simulations, answer household
              history questions, and prepare reviewable task updates.
            </p>
            <div className="rounded-md border border-border bg-surface p-2.5 font-mono text-[11.5px] leading-relaxed text-ink">
              <div>HOROLOGIA_AGENT_BASE_URL=http://…/v1</div>
              <div>HOROLOGIA_AGENT_API_KEY=…</div>
              <div>HOROLOGIA_AGENT_MODEL=…</div>
              <div className="text-ink-faint">
                # Optional: propose (default) | direct
              </div>
              <div>HOROLOGIA_AGENT_AUTONOMY=propose</div>
            </div>
          </div>
        ) : (
          <>
            {(!session || session.messages.length === 0) && !activeRun && (
              <div className="space-y-3 py-2">
                <div>
                  <p className="font-display text-[17px] font-medium text-ink">
                    Household Steward
                  </p>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-ink-muted">
                    Ask about task history, draft and simulate Starlark rules,
                    or adjust schedules across areas.{" "}
                    {statusQuery.data?.autonomy === "direct"
                      ? "Changes apply immediately with a receipt."
                      : "All changes wait for your approval first."}
                  </p>
                </div>
                <div className="grid gap-1.5">
                  {STARTER_PROMPTS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => {
                        setDraft(item.prompt);
                        inputRef.current?.focus();
                      }}
                      className="rounded-lg border border-border bg-rail/40 px-3 py-2 text-left transition-colors hover:border-border-strong hover:bg-hover/60"
                    >
                      <p className="text-[12.5px] font-medium text-ink">
                        {item.label}
                      </p>
                      <p className="text-[11.5px] text-ink-muted">
                        {item.hint}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {session?.messages.map((msg) => (
              <MessageRow key={msg.id} message={msg} />
            ))}

            {activeRun && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-sage">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Steward is working…</span>
                </div>
                <AssistantPartsView
                  parts={activeRun.parts}
                  fallbackContent={activeRun.text}
                  fallbackThinking={activeRun.thinking}
                  streaming
                />
              </div>
            )}

            {lastError && (
              <div className="flex items-start gap-2 rounded-md border border-terracotta/40 bg-terracotta/10 px-3 py-2 text-[12.5px] text-terracotta">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="break-words">{lastError}</span>
              </div>
            )}

            {session && session.proposals.length > 0 && (
              <div className="space-y-2.5 pt-1">
                {session.proposals.map((prop) => (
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
          </>
        )}
      </div>

      {/* Composer */}
      {enabled && (
        <div className="shrink-0 border-t border-border bg-rail/40 px-3 py-2.5">
          <div className="rounded-lg border border-border-strong bg-surface focus-within:border-sage">
            <textarea
              ref={inputRef}
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask Steward anything, or describe a rule…"
              disabled={isRunning || sendMutation.isPending}
              className="block max-h-36 w-full resize-none bg-transparent px-3 pt-2.5 pb-1.5 text-[13px] text-ink placeholder:text-ink-faint focus:outline-none disabled:opacity-60"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {modelOptions.length > 0 && (
                  <select
                    aria-label="Model"
                    value={
                      selectedModel || modelsQuery.data?.defaultModel || ""
                    }
                    onChange={(e) => setSelectedModel(e.target.value)}
                    disabled={isRunning}
                    className="max-w-[170px] truncate rounded border border-border bg-rail px-1.5 py-0.5 text-[11px] text-ink-muted focus:border-sage focus:outline-none"
                  >
                    {modelOptions.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}
                {effortLevels.length > 0 && (
                  <select
                    aria-label="Reasoning effort"
                    value={reasoningEffort}
                    onChange={(e) => setReasoningEffort(e.target.value)}
                    disabled={isRunning}
                    className="rounded border border-border bg-rail px-1.5 py-0.5 text-[11px] text-ink-muted focus:border-sage focus:outline-none"
                  >
                    <option value="">Effort: auto</option>
                    {effortLevels.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {isRunning && selectedSessionId ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => cancelMutation.mutate(selectedSessionId)}
                  disabled={cancelMutation.isPending}
                >
                  <Square className="h-3 w-3 fill-current" />
                  Stop
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!draft.trim() || sendMutation.isPending}
                  onClick={handleSend}
                >
                  {sendMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ArrowUp className="h-3.5 w-3.5" />
                  )}
                  Send
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
