import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AreaIcon } from "../components/AreaIcon";
import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  unwrapVoid,
  type AreaSummary,
} from "../lib/api";
import { AREA_COLOR_SWATCHES, AREA_ICON_OPTIONS } from "../lib/dueness";
import { useToast } from "../lib/toast";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { DuenessBar } from "../ui/DuenessMeter";
import { Field, Input } from "../ui/Input";

export function AreasPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newIcon, setNewIcon] = useState("home");
  const [newColor, setNewColor] = useState(
    AREA_COLOR_SWATCHES[0]?.hex ?? "#2d5a47",
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editIcon, setEditIcon] = useState("home");
  const [editColor, setEditColor] = useState("#2d5a47");

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const areasQuery = useQuery({
    queryKey: queryKeys.areas,
    queryFn: async () => unwrapData(await api.GET("/areas")),
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await api.POST("/areas", {
        body: {
          name: newName.trim(),
          icon: newIcon,
          color: newColor,
        },
      });
      return unwrapData(res);
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.areas });
      pushToast({ title: `Added area “${created.name}”` });
      setNewName("");
      setAdding(false);
    },
    onError: (err) => {
      pushToast({
        title: "Could not add area",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.PATCH("/areas/{id}", {
        params: { path: { id } },
        body: {
          name: editName.trim(),
          icon: editIcon,
          color: editColor,
        },
      });
      return unwrapData(res);
    },
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.areas });
      pushToast({ title: `Updated “${updated.name}”` });
      setEditingId(null);
    },
    onError: (err) => {
      pushToast({
        title: "Could not update area",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (area: AreaSummary) => {
      const res = await api.DELETE("/areas/{id}", {
        params: { path: { id: area.id } },
      });
      unwrapVoid(res);
      return area;
    },
    onSuccess: async (area) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.areas }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      ]);
      pushToast({ title: `Removed “${area.name}”` });
      setConfirmDeleteId(null);
    },
    onError: (err) => {
      pushToast({
        title: "Could not delete area",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const startEdit = (area: AreaSummary) => {
    setEditingId(area.id);
    setEditName(area.name);
    setEditIcon(area.icon);
    setEditColor(area.color);
    setConfirmDeleteId(null);
  };

  const handleCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newName.trim()) return;
    createMutation.mutate();
  };

  const areas = areasQuery.data ?? [];

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8 sm:py-9">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-ink sm:text-4xl">
            Areas
          </h1>
          <p className="mt-1.5 max-w-xl text-sm text-ink-muted">
            Rooms and zones at a glance. Pick any area to jump straight to its
            tasks in Focus.
          </p>
        </div>

        {!adding && (
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />
            New area
          </Button>
        )}
      </div>

      {/* Inline Add Area form */}
      {adding && (
        <form
          onSubmit={handleCreate}
          className="mt-6 rounded-2xl border border-border-strong bg-surface p-5 shadow-[var(--shadow-sm)]"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-medium text-ink">
              Add an area
            </h2>
            <button
              type="button"
              onClick={() => setAdding(false)}
              aria-label="Cancel adding area"
              className="rounded-lg p-1 text-ink-faint hover:bg-hover hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Area name" htmlFor="new-area-name">
              <Input
                id="new-area-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Kitchen, Yard, Admin…"
                required
              />
            </Field>

            <Field label="Accent color">
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {AREA_COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch.hex}
                    type="button"
                    title={swatch.name}
                    onClick={() => setNewColor(swatch.hex)}
                    className={`flex h-7 w-7 items-center justify-center rounded-full transition-transform ${
                      newColor === swatch.hex
                        ? "scale-110 ring-2 ring-ink ring-offset-2 ring-offset-surface"
                        : "hover:scale-105"
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  >
                    {newColor === swatch.hex && (
                      <Check className="h-3.5 w-3.5 text-white" />
                    )}
                  </button>
                ))}
              </div>
            </Field>
          </div>

          <div className="mt-4">
            <p className="mb-2 text-xs font-medium text-ink-muted">Icon</p>
            <div className="flex flex-wrap gap-1.5">
              {AREA_ICON_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setNewIcon(opt.value)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    newIcon === opt.value
                      ? "border-accent bg-accent-soft text-accent"
                      : "border-border bg-canvas text-ink-muted hover:text-ink"
                  }`}
                >
                  <AreaIcon name={opt.value} className="h-3.5 w-3.5" />
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={createMutation.isPending || !newName.trim()}
            >
              {createMutation.isPending ? "Adding…" : "Add area"}
            </Button>
          </div>
        </form>
      )}

      {/* Area Cards Grid */}
      {areasQuery.isLoading ? (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="h-36 animate-pulse rounded-2xl border border-border bg-surface/70"
            />
          ))}
        </div>
      ) : areasQuery.error ? (
        <div className="mt-6 rounded-2xl border border-terracotta/30 bg-terracotta-soft p-5 text-sm text-terracotta">
          Could not load areas: {getErrorMessage(areasQuery.error)}
        </div>
      ) : areas.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-dashed border-border-strong bg-surface/60 px-6 py-12 text-center">
          <p className="font-display text-xl font-medium text-ink">
            No areas yet
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-muted">
            Areas are optional flat groupings—add rooms like Kitchen, Bathroom,
            or Yard to spot what needs attention when you have a spare 15
            minutes.
          </p>
          <Button
            variant="primary"
            className="mt-5"
            onClick={() => setAdding(true)}
          >
            <Plus className="h-4 w-4" />
            Create first area
          </Button>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {areas.map((area) => {
            const isEditing = editingId === area.id;
            const isConfirmingDelete = confirmDeleteId === area.id;

            if (isEditing) {
              return (
                <form
                  key={area.id}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!editName.trim()) return;
                    updateMutation.mutate(area.id);
                  }}
                  className="flex flex-col gap-3 rounded-2xl border border-accent bg-surface p-4 shadow-[var(--shadow-sm)]"
                >
                  <Input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    aria-label="Area name"
                    required
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {AREA_COLOR_SWATCHES.map((s) => (
                      <button
                        key={s.hex}
                        type="button"
                        onClick={() => setEditColor(s.hex)}
                        className={`h-6 w-6 rounded-full ${
                          editColor === s.hex
                            ? "ring-2 ring-ink ring-offset-2 ring-offset-surface"
                            : ""
                        }`}
                        style={{ backgroundColor: s.hex }}
                        aria-label={s.name}
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {AREA_ICON_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setEditIcon(opt.value)}
                        title={opt.label}
                        className={`rounded-lg border p-1.5 ${
                          editIcon === opt.value
                            ? "border-accent bg-accent-soft text-accent"
                            : "border-border bg-canvas text-ink-muted"
                        }`}
                      >
                        <AreaIcon name={opt.value} className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  </div>
                  <div className="flex justify-end gap-1.5 pt-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={updateMutation.isPending}
                    >
                      Save
                    </Button>
                  </div>
                </form>
              );
            }

            return (
              <div
                key={area.id}
                className="group flex flex-col justify-between rounded-2xl border border-border bg-surface p-4.5 shadow-[var(--shadow-sm)] transition-colors hover:border-border-strong"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void navigate({ to: "/", search: { area: area.id } })
                    }
                    className="flex min-w-0 flex-1 items-center gap-3 text-left focus:outline-none"
                  >
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-[var(--shadow-sm)]"
                      style={{ backgroundColor: area.color }}
                    >
                      <AreaIcon name={area.icon} className="h-4.5 w-4.5" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate font-display text-lg font-medium text-ink group-hover:text-accent">
                        {area.name}
                      </h2>
                      <p className="font-mono text-xs text-ink-faint tabular-nums">
                        {area.taskCount}{" "}
                        {area.taskCount === 1 ? "task" : "tasks"}
                      </p>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => startEdit(area)}
                      aria-label={`Edit ${area.name}`}
                      className="rounded-lg p-1.5 text-ink-faint hover:bg-subtle hover:text-ink"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDeleteId(isConfirmingDelete ? null : area.id)
                      }
                      aria-label={`Delete ${area.name}`}
                      className="rounded-lg p-1.5 text-ink-faint hover:bg-terracotta-soft hover:text-terracotta"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {isConfirmingDelete ? (
                  <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-terracotta/30 bg-terracotta-soft px-3 py-2 text-xs">
                    <span className="text-terracotta">
                      Remove area? Tasks stay intact.
                    </span>
                    <div className="flex gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        No
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={deleteMutation.isPending}
                        onClick={() => deleteMutation.mutate(area)}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      void navigate({ to: "/", search: { area: area.id } })
                    }
                    className="mt-4 flex flex-col gap-2.5 text-left focus:outline-none"
                  >
                    <DuenessBar dueness={area.maxDueness} />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {area.overdueCount > 0 && (
                          <Badge
                            tone="terracotta"
                            className="font-mono tabular-nums"
                          >
                            {area.overdueCount} overdue
                          </Badge>
                        )}
                        {area.dueCount > 0 && (
                          <Badge
                            tone="ochre"
                            className="font-mono tabular-nums"
                          >
                            {area.dueCount} due
                          </Badge>
                        )}
                        {area.overdueCount === 0 && area.dueCount === 0 && (
                          <Badge tone="sage">Fresh</Badge>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-ink-faint group-hover:text-accent">
                        View
                        <ArrowRight className="h-3 w-3" />
                      </span>
                    </div>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
