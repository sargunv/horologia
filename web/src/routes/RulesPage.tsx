import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  GitCompare,
  History,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import { StarlarkEditor } from "../components/StarlarkEditor";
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
import { computeLineDiff } from "../lib/diff";
import { useToast } from "../lib/toast";
import { Badge, type BadgeTone } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Field, Input } from "../ui/Input";
import { Select } from "../ui/Select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/Tabs";

const STARTER_CHAIN_TEMPLATE = `# Chained handoff example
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
`;

const STARTER_NTH_TEMPLATE = `# Every-Nth completion example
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
`;

function modeBadgeTone(mode: RuleMode): BadgeTone {
  switch (mode) {
    case "enabled":
      return "sage";
    case "shadow":
      return "ochre";
    case "disabled":
      return "stone";
  }
}

export function RulesPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const rulesQuery = useQuery({
    queryKey: queryKeys.rules,
    queryFn: async () => unwrapData(await api.GET("/rules")),
  });

  const tasksQuery = useQuery({
    queryKey: queryKeys.tasks({ includePaused: true }),
    queryFn: async () =>
      unwrapData(
        await api.GET("/tasks", {
          params: { query: { includePaused: true, includeArchived: false } },
        }),
      ),
  });

  const rules = rulesQuery.data ?? [];
  const tasks = tasksQuery.data ?? [];

  const [selectedId, setSelectedId] = useState<string | "new" | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<RuleMode>("shadow");
  const [source, setSource] = useState(STARTER_CHAIN_TEMPLATE);
  const [summary, setSummary] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Simulator state
  const [simTaskSlug, setSimTaskSlug] = useState<string>("__none__");
  const [simCustomSlug, setSimCustomSlug] = useState("");
  const [simTriggerKind, setSimTriggerKind] =
    useState<SimulateTriggerKind>("completed");
  const [simDays, setSimDays] = useState<number>(30);
  const [simResult, setSimResult] = useState<RuleSimulateResponse | null>(null);

  // Selected revision for diff preview
  const [selectedRevId, setSelectedRevId] = useState<string | null>(null);

  // Auto-select first rule once loaded if nothing selected yet
  useEffect(() => {
    if (selectedId === null && rules.length > 0) {
      const first = rules[0];
      if (first) {
        setSelectedId(first.id);
        setName(first.name);
        setDescription(first.description);
        setMode(first.mode);
        setSource(first.source);
        setSummary("");
      }
    }
  }, [rules, selectedId]);

  const activeRule: RuleScript | null =
    selectedId && selectedId !== "new"
      ? (rules.find((r) => r.id === selectedId) ?? null)
      : null;

  const selectRule = (rule: RuleScript) => {
    setSelectedId(rule.id);
    setName(rule.name);
    setDescription(rule.description);
    setMode(rule.mode);
    setSource(rule.source);
    setSummary("");
    setConfirmDelete(false);
    setSelectedRevId(null);
    setSimResult(null);
  };

  const startNewRule = (template = STARTER_CHAIN_TEMPLATE) => {
    setSelectedId("new");
    setName("New household rule");
    setDescription("");
    setMode("shadow");
    setSource(template);
    setSummary("Initial revision");
    setConfirmDelete(false);
    setSelectedRevId(null);
    setSimResult(null);
  };

  const revisionsQuery = useQuery({
    queryKey: activeRule
      ? queryKeys.ruleRevisions(activeRule.id)
      : ["rules", "none", "revisions"],
    queryFn: async () => {
      if (!activeRule) return [];
      const res = await api.GET("/rules/{id}/revisions", {
        params: { path: { id: activeRule.id } },
      });
      return unwrapData(res);
    },
    enabled: activeRule !== null,
  });

  const runsQuery = useQuery({
    queryKey: activeRule
      ? queryKeys.ruleRuns(activeRule.id)
      : ["rules", "none", "runs"],
    queryFn: async () => {
      if (!activeRule) return [];
      const res = await api.GET("/rules/{id}/runs", {
        params: { path: { id: activeRule.id } },
      });
      return unwrapData(res);
    },
    enabled: activeRule !== null,
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (activeRule) {
        const res = await api.PATCH("/rules/{id}", {
          params: { path: { id: activeRule.id } },
          body: {
            name: name.trim(),
            description,
            mode,
            source,
            summary: summary.trim() || undefined,
          },
        });
        return unwrapData(res);
      }
      const res = await api.POST("/rules", {
        body: {
          name: name.trim(),
          description,
          mode,
          source,
          summary: summary.trim() || "Initial revision",
        },
      });
      return unwrapData(res);
    },
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.rules }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.ruleRevisions(saved.id),
        }),
      ]);
      selectRule(saved);
      pushToast({ title: `Saved rule “${saved.name}”` });
    },
    onError: (err) => {
      pushToast({
        title: "Could not save rule",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (rule: RuleScript) => {
      const res = await api.DELETE("/rules/{id}", {
        params: { path: { id: rule.id } },
      });
      unwrapVoid(res);
      return rule;
    },
    onSuccess: async (deleted) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.rules });
      pushToast({ title: `Deleted rule “${deleted.name}”` });
      setSelectedId(null);
      setConfirmDelete(false);
    },
    onError: (err) => {
      pushToast({
        title: "Could not delete rule",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const simulateMutation = useMutation({
    mutationFn: async () => {
      const resolvedSlug =
        simTaskSlug === "__custom__"
          ? simCustomSlug.trim() || undefined
          : simTaskSlug === "__none__"
            ? undefined
            : simTaskSlug;

      const res = await api.POST("/rules/simulate", {
        body: {
          source,
          days: Math.max(1, Math.min(365, simDays)),
          triggerTaskSlug: resolvedSlug,
          triggerKind: simTriggerKind,
        },
      });
      return unwrapData(res);
    },
    onSuccess: (data) => {
      setSimResult(data);
    },
    onError: (err) => {
      pushToast({
        title: "Simulation failed",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const rollbackMutation = useMutation({
    mutationFn: async ({
      ruleId,
      revision,
    }: {
      ruleId: string;
      revision: RuleRevision;
    }) => {
      const res = await api.POST("/rules/{id}/rollback", {
        params: { path: { id: ruleId } },
        body: { revisionId: revision.id },
      });
      return { updated: unwrapData(res), revision };
    },
    onSuccess: async ({ updated, revision }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.rules }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.ruleRevisions(updated.id),
        }),
      ]);
      selectRule(updated);
      pushToast({
        title: `Rolled back to revision ${revision.revisionNumber}`,
      });
    },
    onError: (err) => {
      pushToast({
        title: "Could not roll back",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) return;
    saveMutation.mutate();
  };

  const revisions = revisionsQuery.data ?? [];
  const runs = runsQuery.data ?? [];

  const inspectedRevision: RuleRevision | null = useMemo(() => {
    if (revisions.length === 0) return null;
    if (selectedRevId) {
      return (
        revisions.find((r) => r.id === selectedRevId) ?? revisions[0] ?? null
      );
    }
    return revisions[0] ?? null;
  }, [revisions, selectedRevId]);

  const diffLines = useMemo(() => {
    if (!inspectedRevision || !activeRule) return [];
    return computeLineDiff(inspectedRevision.source, activeRule.source);
  }, [inspectedRevision, activeRule]);

  const taskSlugOptions = [
    { value: "__none__", label: "Any / no specific task" },
    ...tasks.map((t) => ({
      value: t.slug,
      label: t.title,
      description: t.slug,
    })),
    { value: "__custom__", label: "Custom task slug…" },
  ];

  const isDirty =
    selectedId === "new" ||
    (activeRule !== null &&
      (name !== activeRule.name ||
        description !== activeRule.description ||
        mode !== activeRule.mode ||
        source !== activeRule.source));

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-9">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-ink sm:text-4xl">
            Rules
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-ink-muted">
            Sandboxed Starlark hooks for chained chores, handoffs, and every-Nth
            maintenance. Test changes with the simulator or run in shadow mode
            before enabling.
          </p>
        </div>

        <Button variant="primary" onClick={() => startNewRule()}>
          <Plus className="h-4 w-4" />
          New rule
        </Button>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[260px_1fr]">
        {/* Left rule list */}
        <aside className="flex flex-col gap-2">
          {rulesQuery.isLoading ? (
            <div className="flex flex-col gap-2">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-16 animate-pulse rounded-xl bg-surface/70"
                />
              ))}
            </div>
          ) : rules.length === 0 && selectedId !== "new" ? (
            <div className="rounded-2xl border border-dashed border-border-strong bg-surface/60 p-5 text-center">
              <Code2 className="mx-auto h-6 w-6 text-accent" />
              <p className="mt-2 text-sm font-medium text-ink">No rules yet</p>
              <p className="mt-1 text-xs text-ink-muted">
                Start from a template to chain chores together.
              </p>
              <Button
                variant="soft"
                size="sm"
                className="mt-3"
                onClick={() => startNewRule()}
              >
                Create first rule
              </Button>
            </div>
          ) : (
            <>
              {selectedId === "new" && (
                <div className="rounded-xl border border-accent bg-accent-soft/60 px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-ink">
                      {name || "Untitled rule"}
                    </span>
                    <Badge tone="accent">Unsaved</Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-ink-muted">New draft</p>
                </div>
              )}
              {rules.map((rule) => {
                const selected = activeRule?.id === rule.id;
                return (
                  <button
                    key={rule.id}
                    type="button"
                    onClick={() => selectRule(rule)}
                    className={`flex flex-col gap-1 rounded-xl border px-3.5 py-3 text-left transition-colors ${
                      selected
                        ? "border-accent bg-surface shadow-[var(--shadow-sm)] ring-1 ring-accent/30"
                        : "border-border bg-surface/70 hover:border-border-strong hover:bg-surface"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-ink">
                        {rule.name}
                      </span>
                      <Badge
                        tone={modeBadgeTone(rule.mode)}
                        className="capitalize"
                      >
                        {rule.mode}
                      </Badge>
                    </div>
                    {rule.description && (
                      <p className="line-clamp-2 text-xs text-ink-muted">
                        {rule.description}
                      </p>
                    )}
                    <p className="font-mono text-[11px] text-ink-faint">
                      {rule.slug}
                    </p>
                  </button>
                );
              })}
            </>
          )}
        </aside>

        {/* Right workbench */}
        <div className="min-w-0">
          {selectedId === null ? (
            <div className="rounded-2xl border border-dashed border-border-strong bg-surface/60 px-6 py-16 text-center">
              <Code2 className="mx-auto h-7 w-7 text-ink-faint" />
              <p className="mt-3 font-display text-xl font-medium text-ink">
                Select or create a Starlark rule
              </p>
              <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
                Write pure hooks (`on_complete`, `on_skip`, `on_overdue`,
                `on_day_tick`) and simulate them over future days before
                activating.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <Button
                  variant="primary"
                  onClick={() => startNewRule(STARTER_CHAIN_TEMPLATE)}
                >
                  Start with chained handoff
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => startNewRule(STARTER_NTH_TEMPLATE)}
                >
                  Start with every-Nth trigger
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {/* Rule metadata & CodeMirror editor */}
              <form
                onSubmit={handleSave}
                className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]"
              >
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[1fr_160px]">
                  <Field label="Rule name" htmlFor="rule-name">
                    <Input
                      id="rule-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Bedsheets handoff"
                      required
                    />
                  </Field>
                  <Field label="Mode" htmlFor="rule-mode">
                    <Select
                      id="rule-mode"
                      value={mode}
                      onValueChange={(v) => {
                        if (
                          v === "enabled" ||
                          v === "shadow" ||
                          v === "disabled"
                        ) {
                          setMode(v);
                        }
                      }}
                      options={[
                        {
                          value: "enabled",
                          label: "Enabled",
                          description: "Applies actions live",
                        },
                        {
                          value: "shadow",
                          label: "Shadow",
                          description: "Logs what it would do",
                        },
                        {
                          value: "disabled",
                          label: "Disabled",
                          description: "Paused",
                        },
                      ]}
                    />
                  </Field>
                </div>

                <Field label="Description" htmlFor="rule-desc">
                  <Input
                    id="rule-desc"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Prompt putting fresh sheets on after washing bedsheets"
                  />
                </Field>

                <div>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ink-muted">
                      Starlark source
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSource(STARTER_CHAIN_TEMPLATE)}
                        className="rounded-lg bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted hover:bg-hover hover:text-ink"
                      >
                        Load handoff template
                      </button>
                      <button
                        type="button"
                        onClick={() => setSource(STARTER_NTH_TEMPLATE)}
                        className="rounded-lg bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted hover:bg-hover hover:text-ink"
                      >
                        Load every-Nth template
                      </button>
                    </div>
                  </div>
                  <StarlarkEditor value={source} onChange={setSource} />
                </div>

                <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
                  <Field
                    label="Revision note (optional)"
                    htmlFor="rule-summary"
                    className="min-w-52 flex-1"
                  >
                    <Input
                      id="rule-summary"
                      value={summary}
                      onChange={(e) => setSummary(e.target.value)}
                      placeholder="What changed in this revision?"
                    />
                  </Field>

                  <div className="flex items-center gap-2">
                    {activeRule && !confirmDelete && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmDelete(true)}
                        className="text-terracotta hover:bg-terracotta-soft hover:text-terracotta"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </Button>
                    )}
                    {activeRule && confirmDelete && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={deleteMutation.isPending}
                          onClick={() => deleteMutation.mutate(activeRule)}
                        >
                          Confirm delete
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDelete(false)}
                        >
                          Cancel
                        </Button>
                      </div>
                    )}

                    <Button
                      type="submit"
                      variant="primary"
                      disabled={
                        saveMutation.isPending || !name.trim() || !isDirty
                      }
                    >
                      <Save className="h-4 w-4" />
                      {saveMutation.isPending ? "Saving…" : "Save rule"}
                    </Button>
                  </div>
                </div>
              </form>

              {/* Lower tabbed inspector: Simulate / Revisions / Runs */}
              <div className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
                <Tabs defaultValue="simulate">
                  <TabsList className="w-full sm:w-auto">
                    <TabsTrigger value="simulate">
                      <Play className="h-3.5 w-3.5" />
                      Simulate
                    </TabsTrigger>
                    <TabsTrigger value="revisions" disabled={!activeRule}>
                      <GitCompare className="h-3.5 w-3.5" />
                      Revisions {activeRule ? `(${revisions.length})` : ""}
                    </TabsTrigger>
                    <TabsTrigger value="runs" disabled={!activeRule}>
                      <History className="h-3.5 w-3.5" />
                      Recent runs {activeRule ? `(${runs.length})` : ""}
                    </TabsTrigger>
                  </TabsList>

                  {/* Simulate tab */}
                  <TabsContent value="simulate">
                    <div className="flex flex-col gap-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.4fr_1fr_100px_auto] sm:items-end">
                        <Field label="Trigger task" htmlFor="sim-task">
                          <Select
                            id="sim-task"
                            value={simTaskSlug}
                            onValueChange={setSimTaskSlug}
                            options={taskSlugOptions}
                          />
                        </Field>
                        <Field label="Trigger event" htmlFor="sim-event">
                          <Select
                            id="sim-event"
                            value={simTriggerKind}
                            onValueChange={(v) => {
                              if (
                                v === "completed" ||
                                v === "skipped" ||
                                v === "overdue" ||
                                v === "day_tick"
                              ) {
                                setSimTriggerKind(v);
                              }
                            }}
                            options={[
                              { value: "completed", label: "on_complete" },
                              { value: "skipped", label: "on_skip" },
                              { value: "overdue", label: "on_overdue" },
                              { value: "day_tick", label: "on_day_tick" },
                            ]}
                          />
                        </Field>
                        <Field label="Days" htmlFor="sim-days">
                          <Input
                            id="sim-days"
                            type="number"
                            min={1}
                            max={365}
                            value={simDays}
                            onChange={(e) => {
                              const parsed = Number.parseInt(
                                e.target.value,
                                10,
                              );
                              setSimDays(
                                Number.isNaN(parsed)
                                  ? 30
                                  : Math.max(1, Math.min(365, parsed)),
                              );
                            }}
                            className="font-mono tabular-nums"
                          />
                        </Field>
                        <Button
                          variant="primary"
                          disabled={simulateMutation.isPending}
                          onClick={() => simulateMutation.mutate()}
                        >
                          <Play className="h-3.5 w-3.5" />
                          {simulateMutation.isPending ? "Running…" : "Simulate"}
                        </Button>
                      </div>

                      {simTaskSlug === "__custom__" && (
                        <Field
                          label="Custom task slug"
                          htmlFor="sim-custom-slug"
                        >
                          <Input
                            id="sim-custom-slug"
                            value={simCustomSlug}
                            onChange={(e) => setSimCustomSlug(e.target.value)}
                            placeholder="wash-bedsheets"
                            className="font-mono"
                          />
                        </Field>
                      )}

                      {simResult && (
                        <div className="rounded-xl border border-border bg-subtle/60 p-4">
                          <div className="flex items-center gap-2">
                            {simResult.valid ? (
                              <CheckCircle2 className="h-4 w-4 text-sage" />
                            ) : (
                              <AlertCircle className="h-4 w-4 text-terracotta" />
                            )}
                            <span className="text-sm font-semibold text-ink">
                              {simResult.valid
                                ? `Valid Starlark — ${simResult.timeline.length} simulated action${simResult.timeline.length === 1 ? "" : "s"}`
                                : "Starlark error"}
                            </span>
                          </div>

                          {simResult.error && (
                            <pre className="mt-2.5 overflow-x-auto rounded-lg border border-terracotta/30 bg-terracotta-soft p-3 font-mono text-xs text-terracotta">
                              {simResult.error}
                            </pre>
                          )}

                          {simResult.valid &&
                            simResult.timeline.length === 0 && (
                              <p className="mt-2 text-xs text-ink-muted">
                                The script ran cleanly without emitting any
                                actions for this trigger.
                              </p>
                            )}

                          {simResult.timeline.length > 0 && (
                            <ol className="mt-3 divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
                              {simResult.timeline.map((step, idx) => (
                                <li
                                  key={`${step.date}-${step.hook}-${idx}`}
                                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                                >
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono font-medium text-ink tabular-nums">
                                      Day +{step.dayOffset} (
                                      {formatPlainDate(step.date)})
                                    </span>
                                    <Badge tone="accent" className="font-mono">
                                      {step.actionKind}
                                    </Badge>
                                    <span className="font-medium text-ink">
                                      {step.targetTask}
                                    </span>
                                  </div>
                                  <span className="text-ink-muted">
                                    {step.detail}
                                  </span>
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>
                      )}
                    </div>
                  </TabsContent>

                  {/* Revisions & Diff tab */}
                  <TabsContent value="revisions">
                    {revisionsQuery.isLoading ? (
                      <div className="h-24 animate-pulse rounded-xl bg-subtle" />
                    ) : revisions.length === 0 ? (
                      <p className="text-sm text-ink-muted">
                        No saved revisions yet.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_1fr]">
                        <ol className="flex flex-col gap-1.5">
                          {revisions.map((rev) => {
                            const isCurrent =
                              rev.id === activeRule?.currentRevisionId;
                            const isSelected = inspectedRevision?.id === rev.id;
                            return (
                              <li key={rev.id}>
                                <button
                                  type="button"
                                  onClick={() => setSelectedRevId(rev.id)}
                                  className={`flex w-full flex-col gap-1 rounded-xl border p-3 text-left transition-colors ${
                                    isSelected
                                      ? "border-accent bg-accent-soft/50"
                                      : "border-border bg-canvas hover:border-border-strong"
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono text-xs font-semibold text-ink">
                                      rev {rev.revisionNumber}
                                    </span>
                                    {isCurrent && (
                                      <Badge tone="sage">Current</Badge>
                                    )}
                                  </div>
                                  <p className="truncate text-xs text-ink-muted">
                                    {rev.summary || "Updated rule"}
                                  </p>
                                  <p className="text-[11px] text-ink-faint">
                                    {formatTimestamp(rev.createdAt)}
                                  </p>
                                </button>
                              </li>
                            );
                          })}
                        </ol>

                        {inspectedRevision && activeRule && (
                          <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-canvas p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="text-sm font-semibold text-ink">
                                  Diff: rev {inspectedRevision.revisionNumber}{" "}
                                  vs current
                                </p>
                                <p className="text-xs text-ink-faint">
                                  {inspectedRevision.summary ||
                                    "No revision note"}
                                </p>
                              </div>
                              {inspectedRevision.id !==
                                activeRule.currentRevisionId && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={rollbackMutation.isPending}
                                  onClick={() =>
                                    rollbackMutation.mutate({
                                      ruleId: activeRule.id,
                                      revision: inspectedRevision,
                                    })
                                  }
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  {rollbackMutation.isPending
                                    ? "Rolling back…"
                                    : `Rollback to rev ${inspectedRevision.revisionNumber}`}
                                </Button>
                              )}
                            </div>

                            <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs leading-relaxed">
                              {diffLines.map((line, idx) => (
                                <div
                                  key={idx}
                                  className={
                                    line.kind === "added"
                                      ? "bg-sage-soft text-sage"
                                      : line.kind === "removed"
                                        ? "bg-terracotta-soft text-terracotta"
                                        : "text-ink-muted"
                                  }
                                >
                                  <span className="mr-2 select-none opacity-60">
                                    {line.kind === "added"
                                      ? "+"
                                      : line.kind === "removed"
                                        ? "-"
                                        : " "}
                                  </span>
                                  {line.text || " "}
                                </div>
                              ))}
                            </pre>
                          </div>
                        )}
                      </div>
                    )}
                  </TabsContent>

                  {/* Recent runs tab */}
                  <TabsContent value="runs">
                    {runsQuery.isLoading ? (
                      <div className="h-24 animate-pulse rounded-xl bg-subtle" />
                    ) : runs.length === 0 ? (
                      <p className="text-sm text-ink-muted">
                        This rule has not executed yet.
                      </p>
                    ) : (
                      <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-canvas">
                        {runs.map((run) => (
                          <li
                            key={run.id}
                            className="flex flex-col gap-1.5 px-4 py-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <Badge tone="accent" className="font-mono">
                                  {run.hook}
                                </Badge>
                                {run.shadow && (
                                  <Badge tone="ochre">Shadow</Badge>
                                )}
                                {run.error && (
                                  <Badge tone="terracotta">Error</Badge>
                                )}
                              </div>
                              <span
                                className="font-mono text-[11px] text-ink-faint"
                                title={formatTimestamp(run.occurredAt)}
                              >
                                {formatRelativeTime(run.occurredAt)}
                              </span>
                            </div>
                            {run.error ? (
                              <p className="font-mono text-terracotta">
                                {run.error}
                              </p>
                            ) : (
                              <pre className="overflow-x-auto rounded-lg bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink-muted">
                                {run.actionsJson}
                              </pre>
                            )}
                          </li>
                        ))}
                      </ol>
                    )}
                  </TabsContent>
                </Tabs>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
