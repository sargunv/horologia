import { CalendarDays, Check, Plus, Repeat } from "lucide-react";
import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import type { Ownership } from "../lib/api";
import {
  addDaysPlainDate,
  formatPlainDate,
  todayPlainDate,
} from "../lib/dates";
import { useAreas, useCurrentUser } from "../lib/queries";
import { useTaskActions } from "../lib/useTaskActions";
import { useHotkey, useInspector, useView } from "../lib/view";
import { cn } from "../ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/DropdownMenu";
import { AreaGlyph } from "./AreaDialog";

export type QuickAddDefault = "today" | "tomorrow" | null;

export interface QuickAddHandle {
  focus: () => void;
}

function resolveDefault(kind: QuickAddDefault): string | null {
  const today = todayPlainDate();
  if (kind === "today") return today;
  if (kind === "tomorrow") return addDaysPlainDate(today, 1);
  return null;
}

function dueLabel(due: string | null): string {
  if (!due) return "No date";
  const today = todayPlainDate();
  if (due === today) return "Today";
  if (due === addDaysPlainDate(today, 1)) return "Tomorrow";
  return formatPlainDate(due);
}

const CHIP =
  "inline-flex h-6 items-center gap-1 rounded-md border border-border px-1.5 text-[11px] font-medium text-ink-muted transition-colors hover:border-border-strong hover:text-ink data-[state=open]:border-border-strong";

/**
 * `+ Add task…` at the top of a list. Enter creates a one-off with the
 * view's smart default date (and area); chips adjust area and date, and
 * Repeat… creates the task and opens its schedule in the inspector.
 * Press `n` anywhere to focus it.
 */
export const QuickAdd = forwardRef<
  QuickAddHandle,
  { defaultDue: QuickAddDefault; areaId?: string; showAreaPicker?: boolean }
>(function QuickAdd({ defaultDue, areaId, showAreaPicker = true }, ref) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dateRef = useRef<HTMLInputElement | null>(null);
  const actions = useTaskActions();
  const inspector = useInspector();
  const areas = useAreas().data ?? [];
  const currentUser = useCurrentUser();
  const { person } = useView();

  const [title, setTitle] = useState("");
  const [focused, setFocused] = useState(false);
  const [areaMenuOpen, setAreaMenuOpen] = useState(false);
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const [due, setDue] = useState<string | null>(() =>
    resolveDefault(defaultDue),
  );
  const [chosenArea, setChosenArea] = useState<string | null>(areaId ?? null);
  const [busy, setBusy] = useState(false);

  const focus = useCallback(() => inputRef.current?.focus(), []);
  useImperativeHandle(ref, () => ({ focus }), [focus]);
  useHotkey("n", focus);

  const ownership = (): Ownership | undefined => {
    const target = person === "me" ? currentUser?.id : person;
    if (!target || person === "all") return undefined;
    return { kind: "fixed", userId: target };
  };

  const create = async (openSchedule: boolean) => {
    const clean = title.trim();
    if (!clean || busy) {
      focus();
      return;
    }
    setBusy(true);
    const created = await actions.create({
      title: clean,
      areaId: chosenArea,
      schedule: { kind: "once", due },
      ownership: ownership(),
    });
    setBusy(false);
    if (!created) return;
    setTitle("");
    setDue(resolveDefault(defaultDue));
    setChosenArea(areaId ?? null);
    if (openSchedule) {
      inspector.open(created.id, { editSchedule: true });
    } else {
      focus();
    }
  };

  const active = focused || title.length > 0 || areaMenuOpen || dateMenuOpen;
  const area = areas.find((a) => a.id === chosenArea);

  return (
    <div
      className={cn(
        "relative flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-4 py-1.5 transition-colors",
        active && "bg-surface",
      )}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
    >
      <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
        <Plus
          className={cn(
            "h-5 w-5 shrink-0 p-0.5",
            active ? "text-accent" : "text-ink-faint",
          )}
        />
        <input
          ref={inputRef}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void create(false);
            } else if (e.key === "Escape") {
              setTitle("");
              e.currentTarget.blur();
            }
          }}
          disabled={busy}
          placeholder="Add task…"
          aria-label="Add task"
          className="h-7 min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-faint focus:outline-none"
        />
      </div>

      {active && (
        <div className="flex items-center gap-1.5">
          {showAreaPicker && areas.length > 0 && (
            <DropdownMenu open={areaMenuOpen} onOpenChange={setAreaMenuOpen}>
              <DropdownMenuTrigger className={CHIP}>
                {area ? (
                  <>
                    <AreaGlyph area={area} className="h-3 w-3" />
                    <span className="max-w-24 truncate">{area.name}</span>
                  </>
                ) : (
                  "No area"
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => setChosenArea(null)}>
                  No area
                  {!chosenArea && <Check className="h-3.5 w-3.5 text-accent" />}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {areas.map((a) => (
                  <DropdownMenuItem
                    key={a.id}
                    onSelect={() => setChosenArea(a.id)}
                  >
                    <span className="flex items-center gap-2">
                      <AreaGlyph area={a} />
                      {a.name}
                    </span>
                    {chosenArea === a.id && (
                      <Check className="h-3.5 w-3.5 text-accent" />
                    )}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          <DropdownMenu open={dateMenuOpen} onOpenChange={setDateMenuOpen}>
            <DropdownMenuTrigger className={CHIP}>
              <CalendarDays className="h-3 w-3" />
              {dueLabel(due)}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {(
                [
                  ["No date", null],
                  ["Today", todayPlainDate()],
                  ["Tomorrow", addDaysPlainDate(todayPlainDate(), 1)],
                ] as const
              ).map(([label, value]) => (
                <DropdownMenuItem key={label} onSelect={() => setDue(value)}>
                  {label}
                  {due === value && (
                    <Check className="h-3.5 w-3.5 text-accent" />
                  )}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  const input = dateRef.current;
                  if (!input) return;
                  window.setTimeout(() => {
                    try {
                      input.showPicker();
                    } catch {
                      input.focus();
                    }
                  }, 0);
                }}
              >
                Pick a date…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <input
            ref={dateRef}
            type="date"
            tabIndex={-1}
            aria-hidden="true"
            value={due ?? ""}
            onChange={(e) => setDue(e.target.value || null)}
            className="pointer-events-none absolute h-0 w-0 opacity-0"
          />

          <button
            type="button"
            className={CHIP}
            onClick={() => void create(true)}
            title="Create and set up a repeating schedule"
          >
            <Repeat className="h-3 w-3" />
            Repeat…
          </button>
        </div>
      )}
    </div>
  );
});
