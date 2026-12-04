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
