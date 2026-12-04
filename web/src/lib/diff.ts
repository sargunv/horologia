export interface DiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

/**
 * Simple deterministic line diff (LCS) for comparing Starlark rule revisions.
 */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length;
  const m = b.length;

  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: m + 1 }, () => 0),
  );

  for (let i = n - 1; i >= 0; i -= 1) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    if (!row || !nextRow) continue;
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;

  while (i < n && j < m) {
    const aLine = a[i] ?? "";
    const bLine = b[j] ?? "";
    if (aLine === bLine) {
      lines.push({ kind: "same", text: aLine });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      lines.push({ kind: "removed", text: aLine });
      i += 1;
    } else {
      lines.push({ kind: "added", text: bLine });
      j += 1;
    }
  }

  while (i < n) {
    lines.push({ kind: "removed", text: a[i] ?? "" });
    i += 1;
  }
  while (j < m) {
    lines.push({ kind: "added", text: b[j] ?? "" });
    j += 1;
  }

  return lines;
}

/** What the change gutter draws, by 1-based line number in the buffer. */
export interface LineMarks {
  added: ReadonlySet<number>;
  modified: ReadonlySet<number>;
  /** Lines after which saved lines were deleted; 0 means above line 1. */
  deleted: ReadonlySet<number>;
}

/**
 * Line-level change marks for the editor gutter: each run of differing
 * lines pairs removed with added lines as "modified", leftover additions
 * as "added", and leftover removals as a deletion after the previous line.
 */
export function lineMarks(saved: string, current: string): LineMarks {
  const added = new Set<number>();
  const modified = new Set<number>();
  const deleted = new Set<number>();
  if (saved === current) return { added, modified, deleted };

  const diff = computeLineDiff(saved, current);
  let line = 0;
  let i = 0;
  while (i < diff.length) {
    if (diff[i]?.kind === "same") {
      line += 1;
      i += 1;
      continue;
    }
    let removed = 0;
    let inserted = 0;
    while (i < diff.length && diff[i]?.kind !== "same") {
      if (diff[i]?.kind === "removed") removed += 1;
      else inserted += 1;
      i += 1;
    }
    for (let k = 1; k <= inserted; k += 1) {
      if (k <= removed) modified.add(line + k);
      else added.add(line + k);
    }
    if (removed > inserted) deleted.add(line + inserted);
    line += inserted;
  }
  return { added, modified, deleted };
}
