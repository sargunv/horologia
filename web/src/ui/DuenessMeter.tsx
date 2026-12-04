import type { TaskStatusBucket } from "../lib/api";
import { duenessColorVar, duenessToPercent } from "../lib/dueness";
import { cn } from "./cn";

export function DuenessBar({
  dueness,
  bucket,
  className,
}: {
  dueness: number;
  bucket?: TaskStatusBucket;
  className?: string;
}) {
  const pct = duenessToPercent(dueness);
  const color = duenessColorVar(dueness, bucket);

  return (
    <div
      className={cn(
        "h-1.5 w-full overflow-hidden rounded-full bg-subtle",
        className,
      )}
      aria-label={`Dueness ${Math.round(dueness * 100)}%`}
    >
      <div
        className="h-full rounded-full transition-[width,background-color] duration-300"
        style={{ width: `${pct}%`, backgroundColor: color }}
      />
    </div>
  );
}

export function DuenessDot({
  dueness,
  bucket,
  className,
}: {
  dueness: number;
  bucket?: TaskStatusBucket;
  className?: string;
}) {
  const color = duenessColorVar(dueness, bucket);
  return (
    <span
      className={cn(
        "inline-block h-2.5 w-2.5 shrink-0 rounded-full",
        className,
      )}
      style={{ backgroundColor: color }}
      aria-hidden="true"
    />
  );
}

/**
 * Vertical edge bar on each Focus row — quiet, editorial indicator of continuous dueness.
 */
export function DuenessSpine({
  dueness,
  bucket,
}: {
  dueness: number;
  bucket?: TaskStatusBucket;
}) {
  const pct = duenessToPercent(dueness);
  const color = duenessColorVar(dueness, bucket);

  return (
    <div
      className="relative flex h-9 w-1.5 shrink-0 flex-col justify-end overflow-hidden rounded-full bg-subtle"
      aria-hidden="true"
    >
      <div
        className="w-full rounded-full transition-[height,background-color] duration-300"
        style={{ height: `${pct}%`, backgroundColor: color }}
      />
    </div>
  );
}
