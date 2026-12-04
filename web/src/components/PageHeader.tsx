import { Check, Plus, Search, Users, X } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode } from "react";

import { useCurrentUser, useUsers } from "../lib/queries";
import { useHotkey, useView } from "../lib/view";
import { Button, Kbd } from "../ui/Button";
import { cn } from "../ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/DropdownMenu";
import { Segmented } from "../ui/Segmented";

/**
 * The 48px sticky bar every list page shares: a 15px title on the left,
 * and the person filter, `/` search and `+ New task` on the right.
 */
export function PageHeader({
  title,
  leading,
  search,
  onSearchChange,
  personFilter = true,
  onNewTask,
  actions,
}: {
  title: ReactNode;
  leading?: ReactNode;
  search?: string;
  onSearchChange?: (next: string) => void;
  personFilter?: boolean;
  onNewTask?: () => void;
  actions?: ReactNode;
}) {
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [mobileSearch, setMobileSearch] = useState(false);
  const hasSearch = onSearchChange !== undefined;

  const focusSearch = useCallback(() => {
    setMobileSearch(true);
    window.requestAnimationFrame(() => searchRef.current?.focus());
  }, []);
  useHotkey("/", focusSearch, hasSearch);

  return (
    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b border-border bg-canvas/95 px-4 backdrop-blur-sm">
      <div
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2",
          mobileSearch && "max-sm:hidden",
        )}
      >
        {leading}
        <h1 className="truncate text-[15px] font-semibold text-ink">{title}</h1>
      </div>

      {personFilter && (
        <div className={cn(mobileSearch && "max-sm:hidden")}>
          <PersonFilter />
        </div>
      )}

      {hasSearch && (
        <div
          className={cn(
            "relative items-center",
            mobileSearch ? "flex max-sm:flex-1" : "hidden sm:flex",
          )}
        >
          <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-ink-faint" />
          <input
            ref={searchRef}
            type="search"
            value={search ?? ""}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                onSearchChange("");
                setMobileSearch(false);
                e.currentTarget.blur();
              }
            }}
            onBlur={() => {
              if (!search) setMobileSearch(false);
            }}
            placeholder="Search"
            aria-label="Search tasks"
            className="h-7 w-full rounded-md border border-border bg-surface pr-7 pl-7 text-[13px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none sm:w-40 lg:w-48"
          />
          {search ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                onSearchChange("");
                setMobileSearch(false);
              }}
              className="absolute right-1.5 rounded p-0.5 text-ink-faint hover:text-ink"
            >
              <X className="h-3 w-3" />
            </button>
          ) : (
            <span className="pointer-events-none absolute right-1.5 hidden sm:block">
              <Kbd>/</Kbd>
            </span>
          )}
        </div>
      )}
      {hasSearch && !mobileSearch && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Search"
          onClick={focusSearch}
          className="sm:hidden"
        >
          <Search className="h-4 w-4" />
        </Button>
      )}

      {actions}

      {onNewTask && (
        <Button
          variant="primary"
          size="sm"
          onClick={onNewTask}
          aria-label="New task"
          className={cn(mobileSearch && "max-sm:hidden")}
        >
          <Plus className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">New task</span>
        </Button>
      )}
    </header>
  );
}

/** Everyone | Me | <each other member>, as a segmented control or a menu on phones. */
export function PersonFilter() {
  const { person, setPerson } = useView();
  const currentUser = useCurrentUser();
  const users = useUsers().data ?? [];
  const others = users.filter((u) => u.id !== currentUser?.id && !u.disabled);
  if (users.length < 2) return null;

  const options = [
    { value: "all", label: "Everyone" },
    { value: "me", label: "Me" },
    ...others.map((u) => ({ value: u.id, label: u.displayName })),
  ];
  const active = options.find((o) => o.value === person) ?? options[0];

  return (
    <>
      <Segmented
        ariaLabel="Show tasks for"
        value={active?.value ?? "all"}
        onChange={setPerson}
        options={options}
        className="hidden md:inline-flex"
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Show tasks for"
            className="md:hidden"
          >
            <Users className="h-3.5 w-3.5" />
            <span className="max-w-20 truncate">{active?.label}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {options.map((opt) => (
            <DropdownMenuItem
              key={opt.value}
              onSelect={() => setPerson(opt.value)}
            >
              {opt.label}
              {opt.value === active?.value && (
                <Check className="h-3.5 w-3.5 text-accent" />
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
