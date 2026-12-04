import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { AgentSessionSummary } from "../../lib/api";
import { formatRelativeTime } from "../../lib/dates";
import { Button } from "../../ui/Button";
import { cn } from "../../ui/cn";

const AGENT_ENV = [
  {
    name: "HOROLOGIA_AGENT_BASE_URL",
    example: "https://api.openai.com/v1",
    note: "An OpenAI-compatible endpoint: a cloud provider, LiteLLM gateway, or local server.",
  },
  {
    name: "HOROLOGIA_AGENT_API_KEY",
    example: "sk-…",
    note: "The API key for that endpoint.",
  },
  {
    name: "HOROLOGIA_AGENT_MODEL",
    example: "opencode/deepseek-v4.1-flash",
    note: "The default model to use. Setting all three turns the Steward on.",
  },
  {
    name: "HOROLOGIA_AGENT_AUTONOMY",
    example: "propose",
    note: "propose (default) prepares reviewable approval cards; direct applies changes immediately.",
  },
] as const;

export function StewardDisabled() {
  return (
    <div className="mx-auto grid max-w-2xl gap-4 px-4 py-8 md:py-12">
      <div className="grid gap-1.5">
        <h1 className="font-display text-[20px] font-medium tracking-tight text-ink">
          The Steward is off
        </h1>
        <p className="text-[14px] leading-relaxed text-ink-muted">
          Horologia includes an embedded Steward that reads your household
          tasks, history, away periods, and rules, previews candidate schedules,
          and drafts Starlark automations with 60-day simulations. Set these
          environment variables on{" "}
          <code className="font-mono text-[13px]">horologiad</code> and restart
          it to turn it on.
        </p>
      </div>
      <dl className="divide-y divide-border rounded-lg border border-border bg-surface">
        {AGENT_ENV.map((variable) => (
          <div
            key={variable.name}
            className="grid gap-x-4 gap-y-0.5 px-3.5 py-2.5 sm:grid-cols-[15rem_minmax(0,1fr)]"
          >
            <dt className="font-mono text-[12.5px] font-medium break-all text-ink">
              {variable.name}
            </dt>
            <dd className="text-[13px] text-ink-muted">
              {variable.note}{" "}
              <span className="font-mono text-[11.5px] text-ink-faint">
                {variable.example}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-[12.5px] text-ink-faint">
        Conversations and proposals are stored in Horologia&apos;s SQLite
        database and survive restarts.
      </p>
    </div>
  );
}

function RenameField({
  title,
  onSave,
  onCancel,
}: {
  title: string;
  onSave: (title: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(title);
  const done = useRef(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const next = text.trim();
    if (save && next !== "" && next !== title) {
      onSave(next);
    } else {
      onCancel();
    }
  };

  return (
    <form
      className="flex items-center gap-1 rounded-md bg-subtle px-1 py-1"
      onSubmit={(e) => {
        e.preventDefault();
        finish(true);
      }}
    >
      <input
        ref={field}
        value={text}
        aria-label="Chat name"
        maxLength={120}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            finish(false);
          }
        }}
        onBlur={() => finish(true)}
        className="h-7 min-w-0 flex-1 rounded border border-accent bg-surface px-1.5 text-[13px] font-medium text-ink outline-none"
      />
      <Button
        type="submit"
        variant="ghost"
        size="icon-sm"
        aria-label="Save name"
        onMouseDown={(e) => e.preventDefault()}
      >
        <Check className="h-3.5 w-3.5" />
      </Button>
    </form>
  );
}

function SessionItem({
  session,
  active,
  onPick,
  onRename,
  onDelete,
}: {
  session: AgentSessionSummary;
  active: boolean;
  onPick: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
}) {
  const [mode, setMode] = useState<"view" | "rename" | "confirm">("view");
  const title = session.title.trim() || "Untitled chat";

  if (mode === "rename") {
    return (
      <li>
        <RenameField
          title={title}
          onSave={(next) => {
            setMode("view");
            onRename(next);
          }}
          onCancel={() => setMode("view")}
        />
      </li>
    );
  }

  if (mode === "confirm") {
    return (
      <li className="grid gap-1.5 rounded-md border border-terracotta/30 bg-terracotta-soft/50 px-2.5 py-2">
        <p className="truncate text-[12.5px] text-ink">
          Delete <span className="font-medium">{title}</span>?
        </p>
        <div className="flex gap-1.5">
          <Button
            size="sm"
            variant="danger"
            onClick={() => {
              setMode("view");
              onDelete();
            }}
          >
            Delete
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode("view")}>
            Keep
          </Button>
        </div>
      </li>
    );
  }

  return (
    <li className="group/item relative">
      <Link
        to="/steward"
        search={{ session: session.id }}
        onClick={onPick}
        aria-current={active ? "page" : undefined}
        className={cn(
          "grid gap-px rounded-md py-1.5 pr-2 pl-2.5 transition-colors",
          active ? "bg-hover" : "hover:bg-hover/60",
          "group-hover/item:pr-16 group-focus-within/item:pr-16",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[13px] font-medium",
              active ? "text-ink" : "text-ink-muted",
            )}
          >
            {title}
          </span>
          {session.pendingProposalCount > 0 && (
            <span className="shrink-0 rounded-full bg-ochre-soft px-1.5 text-[10px] font-semibold text-ochre tabular-nums group-hover/item:hidden">
              {session.pendingProposalCount}
            </span>
          )}
        </span>
        <span className="text-[11.5px] text-ink-faint">
          {session.running ? (
            <span className="font-medium text-accent">Working…</span>
          ) : (
            <time dateTime={session.updatedAt}>
              {formatRelativeTime(session.updatedAt)}
            </time>
          )}
        </span>
      </Link>
      <span className="absolute top-1/2 right-1 flex -translate-y-1/2 gap-0.5 opacity-0 transition-opacity group-focus-within/item:opacity-100 group-hover/item:opacity-100">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Rename ${title}`}
          title="Rename"
          onClick={() => setMode("rename")}
        >
          <Pencil className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Delete ${title}`}
          title="Delete"
          disabled={session.running}
          onClick={() => setMode("confirm")}
          className="hover:text-terracotta"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </span>
    </li>
  );
}

export function SessionRail({
  sessions,
  list,
  selected,
  open,
  onPick,
  onNew,
  onRename,
  onDelete,
}: {
  sessions: UseQueryResult<unknown>;
  list: readonly AgentSessionSummary[];
  selected: string | undefined;
  open: boolean;
  onPick: () => void;
  onNew: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <aside
      aria-label="Conversations"
      className={cn(
        "absolute inset-y-0 left-0 z-30 w-[min(17rem,85%)] flex-col border-r border-border bg-surface shadow-[var(--shadow-pop)] lg:static lg:z-auto lg:flex lg:w-auto lg:shadow-none",
        open ? "flex" : "hidden",
      )}
    >
      <div className="flex h-12 shrink-0 items-center border-b border-border px-2.5">
        <Button
          variant="secondary"
          size="sm"
          onClick={onNew}
          className="w-full justify-center"
        >
          <Plus className="h-3.5 w-3.5" />
          New chat
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
        {sessions.isPending && (
          <div className="space-y-1.5 p-1">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-11 animate-pulse rounded-md bg-subtle"
              />
            ))}
          </div>
        )}
        {sessions.isError && (
          <div className="space-y-2 p-2 text-[12.5px] text-terracotta">
            <p>Couldn&apos;t load chats.</p>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void sessions.refetch()}
            >
              Retry
            </Button>
          </div>
        )}
        {sessions.isSuccess && list.length === 0 && (
          <p className="p-2.5 text-[12.5px] text-ink-faint">
            No chats yet. Start one with a question or rule idea.
          </p>
        )}
        {list.length > 0 && (
          <ul className="grid gap-px">
            {list.map((session) => (
              <SessionItem
                key={session.id}
                session={session}
                active={session.id === selected}
                onPick={onPick}
                onRename={(title) => onRename(session.id, title)}
                onDelete={() => onDelete(session.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
