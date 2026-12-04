import {
  AlertCircle,
  Brain,
  CalendarClock,
  Check,
  ChevronRight,
  ClipboardList,
  Code2,
  Copy,
  FilePen,
  History,
  Home,
  Loader2,
  Palmtree,
  Play,
  RotateCcw,
  Sparkles,
  Wrench,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { Collapsible } from "radix-ui";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import {
  messageParts,
  runPhase,
  type LivePart,
  type LiveRun,
} from "../../lib/agentStream";
import type {
  ActiveToolStatus,
  AgentMessage,
  AgentProposal,
} from "../../lib/api";
import { formatRelativeTime } from "../../lib/dates";
import { Button } from "../../ui/Button";
import { cn } from "../../ui/cn";

// ---------------------------------------------------------------------------
// Helpers & Auto-disclosure
// ---------------------------------------------------------------------------

function useAutoDisclosure(
  active: boolean,
  { initialOpen = false, closeWhenDone = true } = {},
): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(active || initialOpen);
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    if (active) {
      setOpen(true);
    } else if (closeWhenDone) {
      setOpen(false);
    }
  }
  return [open, setOpen];
}

function useClockTick(enabled: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [enabled, intervalMs]);
  return now;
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

function CopyTextButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        });
      }}
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-ink-faint transition-colors hover:bg-hover hover:text-ink"
      aria-label="Copy"
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-sage" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-3 w-3" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Safe Lightweight Markdown Renderer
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
          className="rounded bg-subtle px-1 py-0.5 font-mono text-[12px] text-ink"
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

export function MarkdownText({
  text,
  muted = false,
}: {
  text: string;
  muted?: boolean;
}) {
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
    <div
      className={cn(
        "space-y-2.5 leading-relaxed",
        muted ? "text-[13px] text-ink-muted" : "text-[14.5px] text-ink",
      )}
    >
      {blocks.map((block, idx) => {
        if (block.kind === "code") {
          return (
            <div
              key={idx}
              className="overflow-hidden rounded-md border border-border bg-surface"
            >
              <div className="flex h-7 items-center justify-between border-b border-border bg-rail/60 px-2.5">
                <span className="font-mono text-[11px] text-ink-faint">
                  {block.lang || "code"}
                </span>
                <CopyTextButton text={block.code} />
              </div>
              <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-relaxed text-ink">
                <code>{block.code}</code>
              </pre>
            </div>
          );
        }
        if (block.kind === "heading") {
          return (
            <p
              key={idx}
              className={cn(
                "font-semibold text-ink",
                block.level === 1 ? "text-[15.5px]" : "text-[14.5px]",
              )}
            >
              {renderInlineMarkdown(block.text)}
            </p>
          );
        }
        if (block.kind === "ul") {
          return (
            <ul key={idx} className="list-disc space-y-1 pl-5">
              {block.items.map((item, j) => (
                <li key={j}>{renderInlineMarkdown(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.kind === "ol") {
          return (
            <ol key={idx} className="list-decimal space-y-1 pl-5">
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
// Reasoning Disclosure
// ---------------------------------------------------------------------------

function secondsRounded(ms: number): number {
  return Math.max(1, Math.round(ms / 1000));
}

function Reasoning({
  text,
  streaming = false,
  startedAt = null,
  endedAt = null,
}: {
  text: string;
  streaming?: boolean;
  startedAt?: number | null;
  endedAt?: number | null;
}) {
  const [open, setOpen] = useAutoDisclosure(streaming);
  const now = useClockTick(streaming && startedAt !== null);

  if (text.trim() === "" && !streaming) return null;

  let label: string;
  if (streaming) {
    label =
      startedAt !== null
        ? `Thinking ${secondsRounded(now - startedAt)}s`
        : "Thinking…";
  } else if (startedAt !== null && endedAt !== null) {
    const ms = endedAt - startedAt;
    label =
      ms < 1000 ? "Thought for a moment" : `Thought for ${secondsRounded(ms)}s`;
  } else {
    label = "Reasoning";
  }

  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} className="group/r">
      <Collapsible.Trigger className="-mx-1.5 inline-flex h-6 items-center gap-1.5 rounded px-1.5 text-[12.5px] text-ink-muted transition-colors hover:bg-hover/70 hover:text-ink">
        <Brain
          className={cn(
            "h-3.5 w-3.5 shrink-0",
            streaming ? "animate-pulse text-accent" : "text-ink-faint",
          )}
        />
        <span className="tabular-nums">{label}</span>
        <ChevronRight className="h-3 w-3 shrink-0 text-ink-faint transition-transform group-data-[state=open]/r:rotate-90" />
      </Collapsible.Trigger>
      <Collapsible.Content>
        <div className="mt-1.5 max-h-64 overflow-y-auto border-l-2 border-border pr-2 pl-3.5">
          {text.trim() === "" ? (
            <p className="text-[13px] text-ink-faint">…</p>
          ) : (
            <MarkdownText text={text} muted />
          )}
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

// ---------------------------------------------------------------------------
// Tool & ToolGroup Disclosures
// ---------------------------------------------------------------------------

interface ToolCallView {
  id: string;
  tool: string;
  arguments: Record<string, unknown>;
  status: ActiveToolStatus;
  result: string | null;
}

interface ToolInfo {
  running: string;
  done: string;
  icon: LucideIcon;
}

const TOOL_CATALOG: Record<string, ToolInfo> = {
  get_household_overview: {
    running: "Checking household overview",
    done: "Checked household overview",
    icon: Home,
  },
  list_tasks: {
    running: "Inspecting tasks",
    done: "Inspected tasks",
    icon: ClipboardList,
  },
  list_task_events: {
    running: "Checking task history",
    done: "Checked task history",
    icon: History,
  },
  list_rules: {
    running: "Inspecting automation rules",
    done: "Inspected automation rules",
    icon: Code2,
  },
  preview_schedule: {
    running: "Previewing schedule",
    done: "Previewed schedule",
    icon: CalendarClock,
  },
  simulate_rule: {
    running: "Simulating Starlark rule",
    done: "Simulated Starlark rule",
    icon: Play,
  },
  propose_create_task: {
    running: "Drafting new task",
    done: "Drafted new task",
    icon: FilePen,
  },
  propose_update_tasks: {
    running: "Drafting task updates",
    done: "Drafted task updates",
    icon: FilePen,
  },
  propose_away_period: {
    running: "Drafting away period",
    done: "Drafted away period",
    icon: Palmtree,
  },
  propose_rule: {
    running: "Drafting & simulating rule",
    done: "Drafted & simulated rule",
    icon: Code2,
  },
};

function toolInfo(tool: string): ToolInfo {
  const known = TOOL_CATALOG[tool];
  if (known) return known;
  const words = tool.replaceAll(/[_-]+/g, " ").trim();
  const label = words.charAt(0).toUpperCase() + words.slice(1);
  return { running: label, done: label, icon: Wrench };
}

function argumentGist(args: Record<string, unknown>): string {
  const entries = Object.entries(args).filter(
    ([, val]) => val !== null && val !== undefined && val !== "",
  );
  if (entries.length === 0) return "";
  const formatVal = (v: unknown) =>
    typeof v === "string" ? v : JSON.stringify(v);
  const only = entries.length === 1 ? entries[0] : undefined;
  const raw =
    only && typeof only[1] === "string"
      ? only[1]
      : entries.map(([k, v]) => `${k}=${formatVal(v)}`).join("  ");
  return raw.length > 72 ? `${raw.slice(0, 71)}…` : raw;
}

function formatResult(result: string): string {
  const trimmed = result.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return result;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return result;
  }
}

function StatusDot({ status }: { status: ActiveToolStatus }) {
  return (
    <span
      className={cn(
        "h-1.5 w-1.5 shrink-0 rounded-full",
        status === "running"
          ? "animate-pulse bg-ochre"
          : status === "ok"
            ? "bg-sage"
            : "bg-terracotta",
      )}
    />
  );
}

const PREVIEW_LINES = 14;

function ToolSection({
  title,
  text,
  tone = "normal",
  copy = false,
}: {
  title: string;
  text: string;
  tone?: "normal" | "error";
  copy?: boolean;
}) {
  const [full, setFull] = useState(false);
  const lines = text.split("\n");
  const long = lines.length > PREVIEW_LINES;
  const shown =
    full || !long ? text : `${lines.slice(0, PREVIEW_LINES).join("\n")}\n…`;
  return (
    <section className="grid min-w-0 gap-1">
      <header className="flex min-h-6 items-center justify-between gap-2">
        <h4 className="text-[11.5px] font-medium text-ink-faint">{title}</h4>
        {copy && <CopyTextButton text={text} />}
      </header>
      <pre
        className={cn(
          "max-h-80 overflow-auto rounded bg-canvas p-2.5 font-mono text-[11.5px] leading-relaxed break-words whitespace-pre-wrap",
          tone === "error" ? "text-terracotta" : "text-ink-muted",
        )}
      >
        <code>{shown}</code>
      </pre>
      {long && (
        <Button
          variant="ghost"
          size="sm"
          className="justify-self-start"
          onClick={() => setFull((v) => !v)}
        >
          {full ? "Show less" : `Show all ${lines.length} lines`}
        </Button>
      )}
    </section>
  );
}

function ToolRow({
  call,
  standalone = false,
}: {
  call: ToolCallView;
  standalone?: boolean;
}) {
  const info = toolInfo(call.tool);
  const Icon = info.icon;
  const running = call.status === "running";
  const gist = argumentGist(call.arguments);

  return (
    <Collapsible.Root
      className={cn(
        "group/tool",
        standalone &&
          "overflow-hidden rounded-md border border-border bg-surface",
      )}
    >
      <Collapsible.Trigger className="flex min-h-9 w-full items-center gap-2.5 px-3 py-1.5 text-left text-[13px] transition-colors hover:bg-subtle group-data-[state=open]/tool:bg-subtle">
        <ChevronRight className="h-3 w-3 shrink-0 text-ink-faint transition-transform group-data-[state=open]/tool:rotate-90" />
        <Icon
          className={cn(
            "h-3.5 w-3.5 shrink-0",
            call.status === "error" ? "text-terracotta" : "text-ink-faint",
          )}
        />
        <span className="shrink-0 font-medium text-ink">
          {running ? info.running : info.done}
        </span>
        <span
          className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-faint"
          title={call.tool}
        >
          {gist}
        </span>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium",
            call.status === "error" ? "text-terracotta" : "text-ink-faint",
          )}
        >
          <StatusDot status={call.status} />
          {running ? "Running" : call.status === "ok" ? "Done" : "Failed"}
        </span>
      </Collapsible.Trigger>
      <Collapsible.Content>
        <div className="grid gap-2.5 border-t border-border px-3 pt-2 pb-3 pl-8">
          <p className="font-mono text-[11px] text-ink-faint">{call.tool}</p>
          {Object.keys(call.arguments).length > 0 && (
            <ToolSection
              title="Arguments"
              text={JSON.stringify(call.arguments, null, 2)}
            />
          )}
          {call.result === null ? (
            <p className="text-[12px] text-ink-faint">
              {running ? "Waiting for result…" : "No result recorded."}
            </p>
          ) : (
            <ToolSection
              title={call.status === "error" ? "Error" : "Result"}
              text={formatResult(call.result)}
              tone={call.status === "error" ? "error" : "normal"}
              copy
            />
          )}
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

const FOLD_AFTER = 3;

function ToolGroup({
  calls,
  live = false,
}: {
  calls: ToolCallView[];
  live?: boolean;
}) {
  const foldable = calls.length > FOLD_AFTER;
  const [open, setOpen] = useAutoDisclosure(live, {
    initialOpen: !foldable,
    closeWhenDone: foldable,
  });
  if (calls.length === 0) return null;

  const failed = calls.filter((c) => c.status === "error").length;
  const activeCall = calls.find((c) => c.status === "running");
  const summary =
    live && activeCall
      ? `${toolInfo(activeCall.tool).running}…`
      : calls.length === 1
        ? "Used 1 tool"
        : `Used ${calls.length} tools`;

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className="group/tools overflow-hidden rounded-md border border-border bg-surface"
    >
      <Collapsible.Trigger className="flex min-h-8 w-full items-center gap-2 px-3 py-1 text-left text-[12.5px] font-medium text-ink-muted transition-colors hover:bg-subtle hover:text-ink">
        <Wrench className="h-3 w-3 shrink-0 text-ink-faint" />
        <span className="min-w-0 truncate">{summary}</span>
        {failed > 0 && (
          <span className="shrink-0 text-terracotta">{failed} failed</span>
        )}
        <span className="ml-auto" />
        <span
          aria-hidden
          className="flex shrink-0 items-center gap-1 group-data-[state=open]/tools:hidden"
        >
          {calls.slice(-12).map((c) => (
            <StatusDot key={c.id} status={c.status} />
          ))}
        </span>
        <ChevronRight className="h-3 w-3 shrink-0 text-ink-faint transition-transform group-data-[state=open]/tools:rotate-90" />
      </Collapsible.Trigger>
      <Collapsible.Content>
        <ol className="divide-y divide-border border-t border-border">
          {calls.map((c) => (
            <li key={c.id}>
              <ToolRow call={c} />
            </li>
          ))}
        </ol>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

// ---------------------------------------------------------------------------
// Chronological Part Segmentation
// ---------------------------------------------------------------------------

type Segment =
  | {
      kind: "reasoning";
      key: string;
      part: Extract<LivePart, { type: "reasoning" }>;
      last: boolean;
    }
  | { kind: "text"; key: string; text: string; last: boolean }
  | { kind: "tools"; key: string; calls: ToolCallView[]; last: boolean };

function segmentParts(parts: readonly LivePart[]): Segment[] {
  const segments: Segment[] = [];
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    if (part.type === "tool_call") {
      const call: ToolCallView = {
        id: part.id,
        tool: part.tool,
        arguments: part.arguments,
        status: part.status,
        result: part.result ?? null,
      };
      const prev = segments[segments.length - 1];
      if (prev && prev.kind === "tools") {
        prev.calls.push(call);
        prev.last = last;
      } else {
        segments.push({
          kind: "tools",
          key: `tools:${index}`,
          calls: [call],
          last,
        });
      }
      return;
    }
    if (part.type === "reasoning") {
      segments.push({
        kind: "reasoning",
        key: `reasoning:${index}`,
        part,
        last,
      });
      return;
    }
    segments.push({
      kind: "text",
      key: `text:${index}`,
      text: part.text,
      last,
    });
  });
  return segments;
}

function Segments({
  segments,
  live,
  streamingTail,
}: {
  segments: Segment[];
  live: boolean;
  streamingTail: boolean;
}) {
  return (
    <div className="grid gap-3">
      {segments.map((segment) => {
        const streaming = streamingTail && segment.last;
        if (segment.kind === "reasoning") {
          return (
            <Reasoning
              key={segment.key}
              text={segment.part.text}
              streaming={streaming}
              startedAt={segment.part.startedAt ?? null}
              endedAt={segment.part.endedAt ?? null}
            />
          );
        }
        if (segment.kind === "tools") {
          const only = segment.calls[0];
          if (segment.calls.length === 1 && only) {
            return <ToolRow key={segment.key} call={only} standalone />;
          }
          return (
            <ToolGroup
              key={segment.key}
              calls={segment.calls}
              live={live && segment.last}
            />
          );
        }
        return <MarkdownText key={segment.key} text={segment.text} />;
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Message Items, Live Turn, Pending Prompt, Error & Proposal Card
// ---------------------------------------------------------------------------

export function MessageItem({ message }: { message: AgentMessage }) {
  if (message.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1">
        <div className="max-w-[85%] rounded-lg border border-border bg-surface px-3.5 py-2.5 text-[14.5px] leading-relaxed whitespace-pre-wrap text-ink shadow-[0_1px_2px_rgba(35,32,28,0.04)]">
          {message.content}
        </div>
        <time
          dateTime={message.createdAt}
          className="px-1 text-[11px] text-ink-faint"
        >
          {formatRelativeTime(message.createdAt)}
        </time>
      </div>
    );
  }

  const parts = messageParts(message);
  const replied = parts.some(
    (part) => part.type === "text" && part.text.trim() !== "",
  );

  return (
    <article className="grid gap-2.5">
      <header className="flex items-center gap-1.5 text-[12px] text-ink-faint">
        <Sparkles className="h-3.5 w-3.5 text-sage" />
        <span className="font-medium text-ink-muted">Steward</span>
        <span>·</span>
        <time dateTime={message.createdAt}>
          {formatRelativeTime(message.createdAt)}
        </time>
      </header>
      <Segments
        segments={segmentParts(parts)}
        live={false}
        streamingTail={false}
      />
      {!replied && (
        <p className="text-[13px] text-ink-faint">No written reply.</p>
      )}
    </article>
  );
}

function Elapsed({ since }: { since: number }) {
  const now = useClockTick(true);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  if (seconds < 1) return null;
  const text =
    seconds < 60
      ? `${seconds}s`
      : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
  return (
    <span className="text-[11.5px] text-ink-faint tabular-nums">{text}</span>
  );
}

export function LiveTurn({ run }: { run: LiveRun | null }) {
  const phase = runPhase(run);
  const segments = segmentParts(run?.parts ?? []);
  const streamingTail = phase === "thinking" || phase === "writing";

  return (
    <article className="grid min-h-16 gap-2.5">
      <header className="flex items-center gap-2 text-[12px]">
        <Sparkles className="h-3.5 w-3.5 text-sage" />
        <span className="font-medium text-ink-muted">Steward</span>
        <span
          role="status"
          className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-accent"
        >
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>Working</span>
          {run !== null && <Elapsed since={run.startedAt} />}
        </span>
      </header>
      {segments.length > 0 && (
        <Segments segments={segments} live streamingTail={streamingTail} />
      )}
      {(phase === "starting" || phase === "between") && (
        <p className="text-[13px] text-ink-faint">
          {phase === "starting"
            ? "Getting started…"
            : "Working out the next step…"}
        </p>
      )}
    </article>
  );
}

export function PendingPrompt({ content }: { content: string }) {
  return (
    <div className="flex flex-col items-end gap-1 opacity-75">
      <div className="max-w-[85%] rounded-lg border border-border bg-surface px-3.5 py-2.5 text-[14.5px] leading-relaxed whitespace-pre-wrap text-ink">
        {content}
      </div>
      <span className="px-1 text-[11px] text-ink-faint">Sending…</span>
    </div>
  );
}

export function TurnError({
  message,
  onRetry,
  retrying,
}: {
  message: string;
  onRetry?: () => void;
  retrying: boolean;
}) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-terracotta/35 bg-terracotta-soft/60 px-3.5 py-3 text-[13px] text-terracotta">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="break-words">{message}</p>
        {onRetry && (
          <Button
            size="sm"
            variant="secondary"
            disabled={retrying}
            onClick={onRetry}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </Button>
        )}
      </div>
    </div>
  );
}

export function ProposalCard({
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

  const statusBadge =
    proposal.status === "pending" ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-ochre-soft px-2 py-0.5 text-[11px] font-medium text-ochre">
        Pending approval
      </span>
    ) : proposal.status === "applied" ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-sage-soft px-2 py-0.5 text-[11px] font-medium text-sage">
        <Check className="h-3 w-3" />
        Applied
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-faint">
        <XCircle className="h-3 w-3" />
        Dismissed
      </span>
    );

  return (
    <div
      className={cn(
        "rounded-lg border p-3.5 transition-colors",
        proposal.status === "pending"
          ? "border-ochre/40 bg-ochre-soft/35"
          : proposal.status === "applied"
            ? "border-sage/35 bg-sage-soft/30"
            : "border-border bg-subtle/40 opacity-75",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[13.5px] font-semibold text-ink">
            {proposal.title}
          </p>
          {proposal.summary && (
            <p className="mt-0.5 text-[12.5px] text-ink-muted">
              {proposal.summary}
            </p>
          )}
        </div>
        <div className="shrink-0">{statusBadge}</div>
      </div>

      {source && (
        <div className="mt-3 space-y-2">
          {simSummary && (
            <div className="flex items-center gap-1.5 rounded-md border border-sage/30 bg-sage-soft/60 px-2.5 py-1.5 text-[12px] text-sage">
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span>{simSummary}</span>
            </div>
          )}
          <div className="overflow-hidden rounded-md border border-border bg-surface">
            <div className="flex h-7 items-center justify-between border-b border-border bg-rail/60 px-2.5">
              <span className="flex items-center gap-1.5 font-mono text-[11px] text-ink-faint">
                <Code2 className="h-3 w-3" />
                Starlark
              </span>
              <CopyTextButton text={source} />
            </div>
            <pre className="max-h-64 overflow-auto p-3 font-mono text-[11.5px] leading-relaxed text-ink">
              <code>{source}</code>
            </pre>
          </div>
          {simActions.length > 0 && (
            <div className="space-y-1 rounded-md border border-border bg-surface px-3 py-2 text-[12px]">
              <p className="text-[10.5px] font-semibold tracking-wide text-ink-faint uppercase">
                Projected actions
              </p>
              {simActions.slice(0, 8).map((act, idx) => (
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

      {bulkItems.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-md border border-border bg-surface p-2.5 text-[12.5px]">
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
                <span className="shrink-0 text-[12px] text-ink-muted">
                  {changes.join(", ")}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {scheduleSummary && (
        <div className="mt-3 rounded-md border border-border bg-surface px-3 py-2 text-[12.5px]">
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

      {awayStart && awayEnd && (
        <div className="mt-3 rounded-md border border-border bg-surface px-3 py-2 text-[12.5px] text-ink-muted">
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
        <p className="mt-2.5 text-[12.5px] font-medium text-sage">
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
