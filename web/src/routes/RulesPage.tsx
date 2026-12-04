import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Code2,
  MoreHorizontal,
  Play,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Pencil,
  WandSparkles,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import type { StarlarkNames } from "../components/editor-lsp";
import {
  StarlarkEditor,
  type DiagnosticCounts,
  type EditorCursor,
} from "../components/StarlarkEditor";
import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  unwrapVoid,
  type RuleMode,
  type RuleRevision,
  type RuleScript,
  type RuleSimulateResponse,
  type SimulateTriggerKind,
} from "../lib/api";
import {
  formatPlainDate,
  formatRelativeTime,
  formatTimestamp,
} from "../lib/dates";
import { computeLineDiff, type DiffLine } from "../lib/diff";
import { formatStarlark } from "../lib/format";
import { useLspStatus } from "../lib/lsp-client";
import { useAreas, useTasks, useUsers } from "../lib/queries";
import { useToast } from "../lib/toast";
import { Button, Kbd } from "../ui/Button";
import { cn } from "../ui/cn";
import { Dialog, DialogContent } from "../ui/Dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/DropdownMenu";
import { Field, InlineNumber, Input, Textarea } from "../ui/Input";
import { Segmented } from "../ui/Segmented";
import { Select } from "../ui/Select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/Tabs";

const TEMPLATES = {
  blank: {
    label: "Blank rule",
    name: "New rule",
    source: `def on_complete(ctx, event):
    return []
`,
  },
  chain: {
    label: "Chained handoff",
    name: "Chained handoff",
    source: `# When one task is done, make the next one due.
def on_complete(ctx, event):
    if event.task.slug != "wash-bedsheets":
        return []

    return [
        schedule_task(
            task="put-fresh-sheets-on-bed",
            due_at=ctx.today(),
            reason="bedsheets washed",
        ),
    ]
`,
  },
  nth: {
    label: "Every-Nth trigger",
    name: "Every-Nth trigger",
    source: `# Every 4th completion of one task triggers another.
def on_complete(ctx, event):
    if event.task.slug != "clean-espresso-grouphead":
        return []

    count = ctx.completion_count("clean-espresso-grouphead")
    if count > 0 and count % 4 == 0:
        return [
            schedule_task(
                task="descale-espresso-machine",
                due_at=ctx.today(),
                reason="every 4th grouphead clean",
            ),
        ]
    return []
`,
  },
} as const;

type TemplateKey = keyof typeof TEMPLATES;

const TEMPLATE_KEYS: ReadonlyArray<TemplateKey> = ["blank", "chain", "nth"];

const NEW_ID = "__new__";

interface Draft {
  name: string;
  description: string;
  mode: RuleMode;
  source: string;
}

const MODE_DOT: Record<RuleMode, string> = {
  enabled: "bg-sage",
  shadow: "bg-ochre",
  disabled: "bg-stone",
};

const MODE_LABEL: Record<RuleMode, string> = {
  enabled: "On",
  shadow: "Dry run",
  disabled: "Off",
};

function draftOf(rule: RuleScript): Draft {
  return {
    name: rule.name,
    description: rule.description,
    mode: rule.mode,
    source: rule.source,
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.name === b.name &&
    a.description === b.description &&
    a.mode === b.mode &&
    a.source === b.source
  );
}

/** The first string literal in the source that names a known task. */
function inferTriggerSlug(
  source: string,
  slugs: ReadonlySet<string>,
): string | null {
  for (const match of source.matchAll(/["']([\w-]+)["']/g)) {
    const slug = match[1];
    if (slug && slugs.has(slug)) return slug;
  }
  return null;
}

export function RulesPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const rulesQuery = useQuery({
    queryKey: queryKeys.rules,
    queryFn: async () => unwrapData(await api.GET("/rules")),
  });
  const tasks = useTasks().data;
  const areas = useAreas().data;
  const users = useUsers().data;
  const rules = useMemo(() => rulesQuery.data ?? [], [rulesQuery.data]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [formatSync, setFormatSync] = useState<{ text: string; seq: number }>();
  const [syncValue, setSyncValue] = useState<{ text: string; seq: number }>();
  const [cursor, setCursor] = useState<EditorCursor>({ line: 1, column: 1 });
  const [diagnostics, setDiagnostics] = useState<DiagnosticCounts>({
    errors: 0,
    warnings: 0,
  });
  const [workbenchTab, setWorkbenchTab] = useState("simulate");
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [simResult, setSimResult] = useState<RuleSimulateResponse | null>(null);
  const simulateRef = useRef<() => void>(() => {});
  const lspStatus = useLspStatus();
  const seq = useRef(0);

  useEffect(() => {
    if (selectedId === null && rules.length > 0)
      setSelectedId(rules[0]?.id ?? null);
  }, [rules, selectedId]);

  const activeRule = rules.find((r) => r.id === selectedId) ?? null;
  const isNew = selectedId === NEW_ID;
  const base: Draft | null = activeRule
    ? draftOf(activeRule)
    : (drafts[NEW_ID] ?? null);
  const draft: Draft | null =
    selectedId !== null ? (drafts[selectedId] ?? base) : null;
  const dirty =
    isNew || (draft !== null && base !== null && !sameDraft(draft, base));

  const dirtyIds = useMemo(() => {
    const set = new Set<string>();
    for (const rule of rules) {
      const d = drafts[rule.id];
      if (d && !sameDraft(d, draftOf(rule))) set.add(rule.id);
    }
    return set;
  }, [drafts, rules]);

  useEffect(() => {
    if (dirtyIds.size === 0 && drafts[NEW_ID] === undefined) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirtyIds, drafts]);

  const names = useMemo<StarlarkNames>(
    () => ({
      tasks: (tasks ?? []).map((t) => ({ slug: t.slug, title: t.title })),
      areas: (areas ?? []).map((a) => ({ slug: a.slug, name: a.name })),
      users: (users ?? []).map((u) => ({
        username: u.username,
        displayName: u.displayName,
      })),
    }),
    [tasks, areas, users],
  );
  const namesRef = useRef(names);
  useEffect(() => {
    namesRef.current = names;
  }, [names]);
  const getNames = useCallback(() => namesRef.current, []);

  const updateDraft = useCallback(
    (patch: Partial<Draft>) => {
      if (selectedId === null || draft === null) return;
      setDrafts((prev) => ({ ...prev, [selectedId]: { ...draft, ...patch } }));
    },
    [draft, selectedId],
  );

  const select = (id: string) => {
    if (id !== selectedId) {
      setSyncValue(undefined);
      setFormatSync(undefined);
    }
    setSelectedId(id);
    setSimResult(null);
  };

  const startNew = (key: TemplateKey) => {
    const template = TEMPLATES[key];
    setDrafts((prev) => ({
      ...prev,
      [NEW_ID]: {
        name: template.name,
        description: "",
        mode: "shadow",
        source: template.source,
      },
    }));
    select(NEW_ID);
    seq.current += 1;
    setSyncValue({ text: template.source, seq: seq.current });
  };

  const invalidateRule = async (id: string) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.rules }),
      queryClient.invalidateQueries({ queryKey: queryKeys.ruleRevisions(id) }),
    ]);
  };

  const save = useMutation({
    mutationFn: async (d: Draft) => {
      if (activeRule) {
        return unwrapData(
          await api.PATCH("/rules/{id}", {
            params: { path: { id: activeRule.id } },
            body: {
              name: d.name.trim(),
              description: d.description,
              mode: d.mode,
              source: d.source,
            },
          }),
        );
      }
      return unwrapData(
        await api.POST("/rules", {
          body: {
            name: d.name.trim(),
            description: d.description,
            mode: d.mode,
            source: d.source,
            summary: "Initial revision",
          },
        }),
      );
    },
    onSuccess: async (saved) => {
      await invalidateRule(saved.id);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[saved.id];
        if (isNew) delete next[NEW_ID];
        return next;
      });
      if (isNew) setSelectedId(saved.id);
      pushToast({ title: `Saved ${saved.name}` }, 2500);
    },
    onError: (err) =>
      pushToast({
        title: "Could not save rule",
        description: getErrorMessage(err),
        tone: "error",
      }),
  });

  const setMode = useMutation({
    mutationFn: async ({ rule, mode }: { rule: RuleScript; mode: RuleMode }) =>
      unwrapData(
        await api.PATCH("/rules/{id}", {
          params: { path: { id: rule.id } },
          body: { mode },
        }),
      ),
    onSuccess: (saved) => invalidateRule(saved.id),
    onError: (err) =>
      pushToast({
        title: "Could not change mode",
        description: getErrorMessage(err),
        tone: "error",
      }),
  });

  const remove = useMutation({
    mutationFn: async (rule: RuleScript) =>
      unwrapVoid(
        await api.DELETE("/rules/{id}", { params: { path: { id: rule.id } } }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.rules });
      setConfirmDelete(false);
      setSelectedId(null);
    },
    onError: (err) =>
      pushToast({
        title: "Could not delete rule",
        description: getErrorMessage(err),
        tone: "error",
      }),
  });

  const canSave =
    draft !== null &&
    dirty &&
    draft.name.trim().length > 0 &&
    diagnostics.errors === 0 &&
    !save.isPending;

  const doSave = () => {
    if (draft && canSave) save.mutate(draft);
  };

  const selectedIdRef = useRef(selectedId);
  const draftSourceRef = useRef(draft?.source ?? null);
  useEffect(() => {
    selectedIdRef.current = selectedId;
    draftSourceRef.current = draft?.source ?? null;
  });

  const doFormat = async () => {
    if (!draft || selectedId === null) return;
    const targetId = selectedId;
    const targetSource = draft.source;
    const result = await formatStarlark(targetSource);
    if (
      selectedIdRef.current !== targetId ||
      draftSourceRef.current !== targetSource
    ) {
      return;
    }
    if (result.status === "error") {
      pushToast({
        title: "Can't format yet",
        description: result.message.split("\n")[0],
        tone: "error",
      });
      return;
    }
    if (result.changed) {
      seq.current += 1;
      setFormatSync({ text: result.text, seq: seq.current });
    }
  };

  const doRevert = () => {
    if (!base || selectedId === null) return;
    if (isNew) {
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[NEW_ID];
        return next;
      });
      setSelectedId(rules[0]?.id ?? null);
      return;
    }
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[selectedId];
      return next;
    });
    seq.current += 1;
    setSyncValue({ text: base.source, seq: seq.current });
  };

  const onRestored = (rule: RuleScript) => {
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[rule.id];
      return next;
    });
    seq.current += 1;
    setSyncValue({ text: rule.source, seq: seq.current });
  };

  const runSimulate = () => {
    setWorkbenchTab("simulate");
    setWorkbenchOpen(true);
    simulateRef.current();
  };

  const newDraft = drafts[NEW_ID];
  const listItems: Array<{
    id: string;
    name: string;
    slug: string;
    mode: RuleMode;
    isDraft: boolean;
  }> = [
    ...(newDraft
      ? [
          {
            id: NEW_ID,
            name: newDraft.name || "Untitled",
            slug: "unsaved",
            mode: newDraft.mode,
            isDraft: true,
          },
        ]
      : []),
    ...rules.map((r) => ({
      id: r.id,
      name: drafts[r.id]?.name ?? r.name,
      slug: r.slug,
      mode: r.mode,
      isDraft: false,
    })),
  ];

  const newRuleMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="New rule">
          <Plus className="h-3.5 w-3.5" />
          New rule
          <ChevronDown className="h-3 w-3 text-ink-faint" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {TEMPLATE_KEYS.map((key) => (
          <DropdownMenuItem key={key} onSelect={() => startNew(key)}>
            {TEMPLATES[key].label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="flex h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))] min-h-0 w-full max-w-full overflow-hidden md:h-dvh">
      {/* Rule rail */}
      <aside className="hidden w-[220px] shrink-0 flex-col border-r border-border md:flex">
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border pr-2 pl-4">
          <h1 className="text-[15px] font-semibold text-ink">Rules</h1>
          {newRuleMenu}
        </div>
        <nav aria-label="Rules" className="min-h-0 flex-1 overflow-y-auto py-1">
          {rulesQuery.isLoading && (
            <p className="px-4 py-2 text-[13px] text-ink-faint">Loading…</p>
          )}
          {listItems.map((item) => {
            const active = item.id === selectedId;
            const itemDirty = item.isDraft || dirtyIds.has(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => select(item.id)}
                className={cn(
                  "flex w-full flex-col gap-0.5 px-4 py-2 text-left transition-colors",
                  active ? "bg-hover" : "hover:bg-subtle",
                )}
              >
                <span className="flex items-center gap-2">
                  <span
                    title={MODE_LABEL[item.mode]}
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rounded-full",
                      MODE_DOT[item.mode],
                    )}
                  />
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-[13px]",
                      active ? "font-medium text-ink" : "text-ink-muted",
                    )}
                  >
                    {item.name}
                  </span>
                  {itemDirty && (
                    <span
                      aria-label="Unsaved changes"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink-muted"
                    />
                  )}
                </span>
                <span className="truncate pl-3.5 font-mono text-[11px] text-ink-faint">
                  {item.slug}
                </span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Editor + workbench */}
      <div className="flex min-w-0 flex-1 flex-col xl:flex-row">
        {draft === null ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <Code2 className="h-6 w-6 text-ink-faint" />
            <div>
              <p className="text-sm font-medium text-ink">
                Automate linked chores
              </p>
              <p className="mt-1 max-w-sm text-[13px] text-ink-muted">
                Let one chore trigger another — like putting on fresh sheets
                after washing laundry, or scheduling a deep clean every few
                times. New rules start in dry run so you can test them safely.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {newRuleMenu}
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  void navigate({
                    to: "/steward",
                    search: {
                      prompt:
                        "Draft a Starlark automation rule for our household: ",
                    },
                  })
                }
              >
                <Sparkles className="h-3.5 w-3.5 text-sage" />
                Draft with Steward
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {/* Toolbar */}
              <div className="flex h-12 shrink-0 items-center gap-1.5 overflow-hidden border-b border-border px-3">
                <div className="flex min-w-0 flex-1 items-center gap-1 md:hidden">
                  <Select
                    size="sm"
                    ariaLabel="Rule"
                    className="min-w-0 flex-1 max-w-[180px]"
                    value={selectedId ?? ""}
                    onValueChange={select}
                    options={listItems.map((i) => ({
                      value: i.id,
                      label: i.name,
                    }))}
                  />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="New rule"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      {TEMPLATE_KEYS.map((key) => (
                        <DropdownMenuItem
                          key={key}
                          onSelect={() => startNew(key)}
                        >
                          {TEMPLATES[key].label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <input
                  value={draft.name}
                  onChange={(e) => updateDraft({ name: e.target.value })}
                  aria-label="Rule name"
                  className="hidden h-7 min-w-0 flex-1 rounded-md bg-transparent px-1.5 text-[15px] font-semibold text-ink hover:bg-subtle/70 focus:bg-surface focus:ring-2 focus:ring-accent/15 focus:outline-none md:block"
                />
                <Segmented<RuleMode>
                  ariaLabel="Mode"
                  value={draft.mode}
                  onChange={(mode) => {
                    if (activeRule && !dirty)
                      setMode.mutate({ rule: activeRule, mode });
                    else updateDraft({ mode });
                  }}
                  options={[
                    {
                      value: "enabled",
                      label: "On",
                      title: "Runs live and updates tasks",
                    },
                    {
                      value: "shadow",
                      label: "Dry run",
                      title: "Logs what it would do without changing tasks",
                    },
                    { value: "disabled", label: "Off", title: "Paused" },
                  ]}
                  className="hidden md:inline-flex"
                />
                <div className="mx-1 hidden h-5 w-px bg-border md:block" />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void navigate({
                      to: "/steward",
                      search: {
                        prompt: activeRule
                          ? `Help me update the "${activeRule.name}" rule (${activeRule.slug}): `
                          : "Draft a Starlark automation rule for our household: ",
                      },
                    })
                  }
                  title="Ask Steward to draft or edit this rule"
                  className="hidden sm:inline-flex"
                >
                  <Sparkles className="h-3.5 w-3.5 text-sage" />
                  <span className="hidden lg:inline">Steward</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void doFormat()}
                  title="Format (Shift+Alt+F)"
                  className="hidden sm:inline-flex"
                >
                  <WandSparkles className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">Format</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={doRevert}
                  disabled={!dirty}
                  title="Revert to saved"
                  className="hidden sm:inline-flex"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">Revert</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={runSimulate}
                  title="Simulate (⌘↵)"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Simulate</span>
                  <Kbd>⌘↵</Kbd>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={doSave}
                  disabled={!canSave}
                  title={
                    diagnostics.errors > 0
                      ? "Fix errors before saving"
                      : "Save (⌘S)"
                  }
                >
                  <Save className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {save.isPending ? "Saving…" : "Save"}
                  </span>
                  <Kbd>⌘S</Kbd>
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Rule options"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    {(["enabled", "shadow", "disabled"] as const).map((m) => (
                      <DropdownMenuItem
                        key={m}
                        className="md:hidden"
                        onSelect={() => {
                          if (activeRule && !dirty)
                            setMode.mutate({ rule: activeRule, mode: m });
                          else updateDraft({ mode: m });
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              MODE_DOT[m],
                            )}
                          />
                          Mode: {MODE_LABEL[m]}
                          {draft.mode === m ? " ✓" : ""}
                        </span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator className="md:hidden" />
                    <DropdownMenuItem
                      className="sm:hidden"
                      onSelect={() => void doFormat()}
                    >
                      <span className="flex items-center gap-2">
                        <WandSparkles className="h-3.5 w-3.5 text-ink-faint" />
                        Format code
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="sm:hidden"
                      disabled={!dirty}
                      onSelect={doRevert}
                    >
                      <span className="flex items-center gap-2">
                        <RotateCcw className="h-3.5 w-3.5 text-ink-faint" />
                        Revert changes
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator className="sm:hidden" />
                    <DropdownMenuItem onSelect={() => setEditingMeta(true)}>
                      <span className="flex items-center gap-2">
                        <Pencil className="h-3.5 w-3.5 text-ink-faint" />
                        Edit name & description
                      </span>
                    </DropdownMenuItem>
                    {activeRule && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          tone="danger"
                          onSelect={() => setConfirmDelete(true)}
                        >
                          <span className="flex items-center gap-2">
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete rule
                          </span>
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              <StarlarkEditor
                key={selectedId ?? "none"}
                docKey={selectedId ?? "none"}
                value={draft.source}
                savedValue={activeRule?.source ?? ""}
                syncValue={syncValue}
                formatSync={formatSync}
                getNames={getNames}
                onChange={(source) => updateDraft({ source })}
                onSave={doSave}
                onFormat={() => void doFormat()}
                onSimulate={runSimulate}
                onCursor={setCursor}
                onDiagnostics={setDiagnostics}
                className="flex-1"
              />

              {/* Status bar */}
              <div className="flex h-7 shrink-0 items-center gap-2.5 overflow-hidden border-t border-border bg-rail px-3 font-mono text-[11px] whitespace-nowrap text-ink-faint tabular-nums sm:gap-3">
                <span className="hidden sm:inline">
                  Ln {cursor.line}, Col {cursor.column}
                </span>
                <span
                  className={cn(
                    "shrink-0",
                    diagnostics.errors > 0 && "text-terracotta",
                    diagnostics.errors === 0 &&
                      diagnostics.warnings > 0 &&
                      "text-ochre",
                  )}
                >
                  {diagnostics.errors} error
                  {diagnostics.errors === 1 ? "" : "s"} · {diagnostics.warnings}{" "}
                  warning
                  {diagnostics.warnings === 1 ? "" : "s"}
                </span>
                {activeRule && (
                  <span className="hidden sm:inline">
                    <RevisionLabel rule={activeRule} />
                  </span>
                )}
                <span className="flex shrink-0 items-center gap-1">
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      MODE_DOT[draft.mode],
                    )}
                  />
                  {MODE_LABEL[draft.mode].toLowerCase()}
                </span>
                {dirty && (
                  <span className="shrink-0 text-ink-muted">unsaved</span>
                )}
                <span className="min-w-0 flex-1" />
                <span
                  title="Language server"
                  className={cn(
                    "shrink-0",
                    lspStatus === "ready"
                      ? "text-sage"
                      : lspStatus === "offline"
                        ? "text-ink-faint"
                        : "",
                  )}
                >
                  {lspStatus === "ready"
                    ? "LSP"
                    : lspStatus === "connecting"
                      ? "LSP…"
                      : lspStatus === "offline"
                        ? "LSP offline"
                        : ""}
                </span>
              </div>
            </div>

            {/* Workbench */}
            <Tabs
              value={workbenchTab}
              onValueChange={(v) => {
                setWorkbenchTab(v);
                setWorkbenchOpen(true);
              }}
              className={cn(
                "flex min-w-0 max-w-full shrink-0 flex-col overflow-hidden border-t border-border bg-canvas xl:h-auto xl:w-[360px] xl:border-t-0 xl:border-l",
                workbenchOpen ? "h-72" : "h-10",
              )}
            >
              <TabsList className="items-center">
                <TabsTrigger value="simulate">Simulate</TabsTrigger>
                <TabsTrigger value="revisions" disabled={!activeRule}>
                  Revisions
                </TabsTrigger>
                <TabsTrigger value="runs" disabled={!activeRule}>
                  Runs
                </TabsTrigger>
                <span className="flex-1" />
                <button
                  type="button"
                  aria-label={workbenchOpen ? "Collapse panel" : "Expand panel"}
                  onClick={() => setWorkbenchOpen((o) => !o)}
                  className="rounded p-1 text-ink-faint hover:bg-hover hover:text-ink xl:hidden"
                >
                  <ChevronDown
                    className={cn(
                      "h-4 w-4 transition-transform",
                      !workbenchOpen && "rotate-180",
                    )}
                  />
                </button>
              </TabsList>
              <div
                className={cn(
                  "min-h-0 flex-1 overflow-y-auto",
                  !workbenchOpen && "max-xl:hidden",
                )}
              >
                <TabsContent
                  value="simulate"
                  forceMount
                  className="data-[state=inactive]:hidden"
                >
                  <SimulatePanel
                    source={draft.source}
                    names={names}
                    result={simResult}
                    onResult={setSimResult}
                    runRef={simulateRef}
                  />
                </TabsContent>
                <TabsContent value="revisions">
                  {activeRule && (
                    <RevisionsPanel rule={activeRule} onRestored={onRestored} />
                  )}
                </TabsContent>
                <TabsContent value="runs">
                  {activeRule && <RunsPanel rule={activeRule} />}
                </TabsContent>
              </div>
            </Tabs>
          </>
        )}
      </div>

      {editingMeta && draft && (
        <MetaDialog
          draft={draft}
          onClose={() => setEditingMeta(false)}
          onApply={(name, description) => {
            updateDraft({ name, description });
            setEditingMeta(false);
          }}
        />
      )}
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent
          size="sm"
          title={`Delete ${activeRule?.name ?? "rule"}?`}
          description="The rule and its revision history will be removed."
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                disabled={remove.isPending || !activeRule}
                onClick={() => activeRule && remove.mutate(activeRule)}
              >
                Delete
              </Button>
            </>
          }
        />
      </Dialog>
    </div>
  );
}

function useRevisions(rule: RuleScript) {
  return useQuery({
    queryKey: queryKeys.ruleRevisions(rule.id),
    queryFn: async () =>
      unwrapData(
        await api.GET("/rules/{id}/revisions", {
          params: { path: { id: rule.id } },
        }),
      ),
  });
}

function RevisionLabel({ rule }: { rule: RuleScript }) {
  const revisions = useRevisions(rule).data;
  const current = revisions?.find((r) => r.id === rule.currentRevisionId);
  return current ? <span>rev {current.revisionNumber}</span> : null;
}

function MetaDialog({
  draft,
  onClose,
  onApply,
}: {
  draft: Draft;
  onClose: () => void;
  onApply: (name: string, description: string) => void;
}) {
  const [name, setName] = useState(draft.name);
  const [description, setDescription] = useState(draft.description);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        size="md"
        title="Rule details"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!name.trim()}
              onClick={() => onApply(name.trim(), description)}
            >
              Apply
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Name" htmlFor="rule-meta-name">
            <Input
              id="rule-meta-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field
            label="Description"
            htmlFor="rule-meta-desc"
            hint="Saved with the rule's next save."
          >
            <Textarea
              id="rule-meta-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SimulatePanel({
  source,
  names,
  result,
  onResult,
  runRef,
}: {
  source: string;
  names: StarlarkNames;
  result: RuleSimulateResponse | null;
  onResult: (r: RuleSimulateResponse | null) => void;
  runRef: RefObject<() => void>;
}) {
  const { pushToast } = useToast();
  const [taskSlug, setTaskSlug] = useState("__auto__");
  const [trigger, setTrigger] = useState<SimulateTriggerKind>("completed");
  const [days, setDays] = useState(30);
  const slugSet = useMemo(
    () => new Set(names.tasks.map((t) => t.slug)),
    [names.tasks],
  );
  const inferred = inferTriggerSlug(source, slugSet);
  const resolved =
    taskSlug === "__auto__"
      ? (inferred ?? undefined)
      : taskSlug === "__none__"
        ? undefined
        : taskSlug;

  const simulate = useMutation({
    mutationFn: async () =>
      unwrapData(
        await api.POST("/rules/simulate", {
          body: {
            source,
            days,
            triggerTaskSlug: resolved,
            triggerKind: trigger,
          },
        }),
      ),
    onSuccess: onResult,
    onError: (err) =>
      pushToast({
        title: "Simulation failed",
        description: getErrorMessage(err),
        tone: "error",
      }),
  });

  useEffect(() => {
    runRef.current = () => simulate.mutate();
  });

  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-2 border-b border-border p-3">
        <div className="grid grid-cols-2 gap-2">
          <Select
            size="sm"
            ariaLabel="Trigger task"
            value={taskSlug}
            onValueChange={setTaskSlug}
            options={[
              {
                value: "__auto__",
                label: inferred ? `Auto: ${inferred}` : "Auto (none found)",
              },
              { value: "__none__", label: "No task" },
              ...names.tasks.map((t) => ({
                value: t.slug,
                label: t.title,
                description: t.slug,
              })),
            ]}
          />
          <Select
            size="sm"
            ariaLabel="Trigger"
            value={trigger}
            onValueChange={(v) => {
              if (
                v === "completed" ||
                v === "skipped" ||
                v === "overdue" ||
                v === "day_tick"
              )
                setTrigger(v);
            }}
            options={[
              {
                value: "completed",
                label: "Completed",
                description: "on_complete",
              },
              { value: "skipped", label: "Skipped", description: "on_skip" },
              { value: "overdue", label: "Overdue", description: "on_overdue" },
              {
                value: "day_tick",
                label: "Daily check",
                description: "on_day_tick",
              },
            ]}
          />
        </div>
        <div className="flex items-center justify-between gap-2 text-[13px] text-ink-muted">
          <span className="flex items-center gap-1.5">
            Over
            <InlineNumber
              ariaLabel="Days"
              min={1}
              max={365}
              value={days}
              onChange={setDays}
            />
            days
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={simulate.isPending}
            onClick={() => simulate.mutate()}
          >
            <Play className="h-3.5 w-3.5" />
            {simulate.isPending ? "Running…" : "Run"}
          </Button>
        </div>
      </div>

      {result === null ? (
        <p className="p-3 text-[13px] text-ink-faint">
          Runs the current buffer against a trigger without changing anything.
          ⌘↵ from the editor.
        </p>
      ) : (
        <div className="flex flex-col">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-[13px]">
            {result.valid ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-sage" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 text-terracotta" />
            )}
            <span className="font-medium text-ink">
              {result.valid
                ? `${result.timeline.length} action${result.timeline.length === 1 ? "" : "s"}`
                : "Error"}
            </span>
          </div>
          {result.error && (
            <pre className="overflow-x-auto border-b border-border bg-terracotta-soft px-3 py-2 font-mono text-xs whitespace-pre-wrap text-terracotta">
              {result.error}
            </pre>
          )}
          {result.valid && result.timeline.length === 0 && (
            <p className="px-3 py-2 text-[13px] text-ink-muted">
              Ran cleanly with no actions for this trigger.
            </p>
          )}
          <ol className="divide-y divide-border">
            {result.timeline.map((step, idx) => (
              <li
                key={`${step.date}-${step.hook}-${idx}`}
                className="px-3 py-2 text-xs"
              >
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-ink-faint tabular-nums">
                    +{step.dayOffset}d
                  </span>
                  <span className="font-mono font-medium text-accent">
                    {step.actionKind}
                  </span>
                  <span className="truncate text-ink">{step.targetTask}</span>
                  <span className="ml-auto shrink-0 text-ink-faint">
                    {formatPlainDate(step.date)}
                  </span>
                </div>
                {step.detail && (
                  <p className="mt-0.5 pl-9 text-ink-muted">{step.detail}</p>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/** Diff lines with only three lines of context around each change. */
function withContext(
  lines: ReadonlyArray<DiffLine>,
  context = 3,
): Array<DiffLine | null> {
  const keep = new Set<number>();
  lines.forEach((line, i) => {
    if (line.kind === "same") return;
    for (
      let k = Math.max(0, i - context);
      k <= Math.min(lines.length - 1, i + context);
      k += 1
    ) {
      keep.add(k);
    }
  });
  const out: Array<DiffLine | null> = [];
  let skipped = false;
  lines.forEach((line, i) => {
    if (keep.has(i)) {
      out.push(line);
      skipped = false;
    } else if (!skipped) {
      out.push(null);
      skipped = true;
    }
  });
  return out;
}

function RevisionsPanel({
  rule,
  onRestored,
}: {
  rule: RuleScript;
  onRestored: (rule: RuleScript) => void;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const revisions = useRevisions(rule);
  const [selected, setSelected] = useState<string | null>(null);
  const list = revisions.data ?? [];
  const inspected: RuleRevision | undefined =
    list.find((r) => r.id === selected) ??
    list.find((r) => r.id !== rule.currentRevisionId);
  const diff = useMemo(
    () =>
      inspected
        ? withContext(computeLineDiff(inspected.source, rule.source))
        : [],
    [inspected, rule.source],
  );

  const restore = useMutation({
    mutationFn: async (revision: RuleRevision) =>
      unwrapData(
        await api.POST("/rules/{id}/rollback", {
          params: { path: { id: rule.id } },
          body: { revisionId: revision.id },
        }),
      ),
    onSuccess: async (updated, revision) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.rules }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.ruleRevisions(rule.id),
        }),
      ]);
      onRestored(updated);
      pushToast(
        { title: `Restored revision ${revision.revisionNumber}` },
        2500,
      );
    },
    onError: (err) =>
      pushToast({
        title: "Could not restore",
        description: getErrorMessage(err),
        tone: "error",
      }),
  });

  if (revisions.isLoading)
    return <p className="p-3 text-[13px] text-ink-faint">Loading…</p>;
  if (list.length === 0)
    return <p className="p-3 text-[13px] text-ink-faint">No revisions yet.</p>;

  return (
    <div className="flex flex-col">
      <ol className="divide-y divide-border border-b border-border">
        {list.map((rev) => {
          const current = rev.id === rule.currentRevisionId;
          const active = inspected?.id === rev.id;
          return (
            <li key={rev.id}>
              <button
                type="button"
                onClick={() => setSelected(rev.id)}
                className={cn(
                  "flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-[13px]",
                  active ? "bg-hover" : "hover:bg-subtle",
                )}
              >
                <span className="font-mono text-xs text-ink-muted tabular-nums">
                  rev {rev.revisionNumber}
                </span>
                <span className="min-w-0 flex-1 truncate text-ink">
                  {rev.summary || "Updated"}
                </span>
                {current ? (
                  <span className="shrink-0 text-[11px] text-sage">
                    current
                  </span>
                ) : (
                  <span
                    className="shrink-0 text-[11px] text-ink-faint"
                    title={formatTimestamp(rev.createdAt)}
                  >
                    {formatRelativeTime(rev.createdAt)}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      {inspected && inspected.id !== rule.currentRevisionId && (
        <div className="flex flex-col">
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <span className="text-xs text-ink-muted">
              rev {inspected.revisionNumber} → current
            </span>
            <Button
              variant="secondary"
              size="xs"
              disabled={restore.isPending}
              onClick={() => restore.mutate(inspected)}
            >
              <RotateCcw className="h-3 w-3" />
              Restore
            </Button>
          </div>
          <pre className="overflow-x-auto border-t border-border bg-surface py-1 font-mono text-[11.5px] leading-relaxed">
            {diff.length === 0 ? (
              <div className="px-3 text-ink-faint">Identical to current.</div>
            ) : (
              diff.map((line, idx) =>
                line === null ? (
                  <div key={idx} className="px-3 text-ink-faint select-none">
                    ⋯
                  </div>
                ) : (
                  <div
                    key={idx}
                    className={cn(
                      "px-3",
                      line.kind === "added" && "bg-sage-soft text-sage",
                      line.kind === "removed" &&
                        "bg-terracotta-soft text-terracotta",
                      line.kind === "same" && "text-ink-muted",
                    )}
                  >
                    <span className="mr-2 inline-block w-2 select-none">
                      {line.kind === "added"
                        ? "+"
                        : line.kind === "removed"
                          ? "−"
                          : " "}
                    </span>
                    {line.text || " "}
                  </div>
                ),
              )
            )}
          </pre>
        </div>
      )}
    </div>
  );
}

function RunsPanel({ rule }: { rule: RuleScript }) {
  const runs = useQuery({
    queryKey: queryKeys.ruleRuns(rule.id),
    queryFn: async () =>
      unwrapData(
        await api.GET("/rules/{id}/runs", {
          params: { path: { id: rule.id } },
        }),
      ),
  });
  const list = runs.data ?? [];
  if (runs.isLoading)
    return <p className="p-3 text-[13px] text-ink-faint">Loading…</p>;
  if (list.length === 0)
    return (
      <p className="p-3 text-[13px] text-ink-faint">
        This rule hasn't run yet.
      </p>
    );
  return (
    <ol className="divide-y divide-border">
      {list.map((run) => (
        <li key={run.id} className="flex flex-col gap-1 px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-mono font-medium text-accent">
              {run.hook}
            </span>
            {run.shadow && <span className="text-ochre">dry run</span>}
            {run.error && <span className="text-terracotta">error</span>}
            <span
              className="ml-auto text-ink-faint"
              title={formatTimestamp(run.occurredAt)}
            >
              {formatRelativeTime(run.occurredAt)}
            </span>
          </div>
          {run.error ? (
            <p className="font-mono whitespace-pre-wrap text-terracotta">
              {run.error}
            </p>
          ) : (
            <pre className="overflow-x-auto font-mono text-[11px] text-ink-muted">
              {run.actionsJson}
            </pre>
          )}
        </li>
      ))}
    </ol>
  );
}
