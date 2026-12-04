import { Link } from "@tanstack/react-router";
import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";

import { AreaDialog, AreaGlyph } from "../components/AreaDialog";
import { PageHeader } from "../components/PageHeader";
import { EmptyState, ListSkeleton } from "../components/TaskList";
import { getErrorMessage, type AreaSummary } from "../lib/api";
import { useAreas } from "../lib/queries";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";

/** "2 due · 6 open", tinted by the most urgent part. */
export function AreaCounts({ area }: { area: AreaSummary }) {
  const parts: Array<{ text: string; className: string }> = [];
  if (area.dueCount > 0) {
    parts.push({
      text: `${area.dueCount} due`,
      className:
        area.overdueCount > 0
          ? "text-terracotta font-medium"
          : "text-ochre font-medium",
    });
  }
  if (area.anytimeCount > 0) {
    parts.push({
      text: `${area.anytimeCount} open`,
      className: "text-ink-muted",
    });
  }
  if (parts.length === 0) {
    parts.push({
      text:
        area.taskCount === 0
          ? "No tasks"
          : `${area.taskCount} task${area.taskCount === 1 ? "" : "s"}`,
      className: "text-ink-faint",
    });
  }
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums">
      {parts.map((part, i) => (
        <span key={part.text} className="flex items-center gap-1.5">
          {i > 0 && <span className="text-ink-faint">·</span>}
          <span className={part.className}>{part.text}</span>
        </span>
      ))}
    </span>
  );
}

/** A flat list of areas: the mobile home for area navigation. */
export function AreasPage() {
  const areasQuery = useAreas();
  const [adding, setAdding] = useState(false);
  const areas = [...(areasQuery.data ?? [])].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader
        title="Areas"
        personFilter={false}
        actions={
          <Button variant="primary" size="sm" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" />
            New area
          </Button>
        }
      />
      {areasQuery.isLoading ? (
        <ListSkeleton rows={4} />
      ) : areasQuery.error ? (
        <EmptyState title="Could not load areas">
          {getErrorMessage(areasQuery.error)}
        </EmptyState>
      ) : areas.length === 0 ? (
        <EmptyState title="No areas yet">
          Group tasks by room or zone, like Kitchen, Yard or Admin.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border border-b border-border">
          {areas.map((area) => (
            <li key={area.id}>
              <Link
                to="/areas/$areaId"
                params={{ areaId: area.id }}
                className={cn(
                  "flex h-12 items-center gap-3 px-4 transition-colors hover:bg-subtle/70",
                )}
              >
                <AreaGlyph area={area} className="h-4 w-4" />
                <span className="min-w-0 flex-1 truncate text-sm text-ink">
                  {area.name}
                </span>
                <AreaCounts area={area} />
                <ChevronRight className="h-3.5 w-3.5 text-ink-faint" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <AreaDialog open={adding} onOpenChange={setAdding} />
    </div>
  );
}
