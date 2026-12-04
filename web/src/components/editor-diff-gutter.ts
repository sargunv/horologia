import {
  RangeSet,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import { EditorView, GutterMarker, gutter } from "@codemirror/view";

import { lineMarks } from "../lib/diff";

/** Replaces the saved text the change gutter compares the buffer with. */
export const setDiffOriginal = StateEffect.define<string>();

class ChangeMarker extends GutterMarker {
  readonly change: "added" | "modified" | null;
  readonly deletedBefore: boolean;
  readonly deletedAfter: boolean;

  constructor(
    change: "added" | "modified" | null,
    deletedBefore: boolean,
    deletedAfter: boolean,
  ) {
    super();
    this.change = change;
    this.deletedBefore = deletedBefore;
    this.deletedAfter = deletedAfter;
    this.elementClass = [
      change === null ? "" : `cm-change-${change}`,
      deletedBefore ? "cm-change-deleted-before" : "",
      deletedAfter ? "cm-change-deleted-after" : "",
    ]
      .filter(Boolean)
      .join(" ");
  }

  override eq(other: GutterMarker): boolean {
    return (
      other instanceof ChangeMarker &&
      other.change === this.change &&
      other.deletedBefore === this.deletedBefore &&
      other.deletedAfter === this.deletedAfter
    );
  }
}

interface DiffState {
  original: string;
  markers: RangeSet<GutterMarker>;
}

function computeMarkers(
  original: string,
  state: EditorState,
): RangeSet<GutterMarker> {
  const marks = lineMarks(original, state.doc.toString());
  const lines = state.doc.lines;
  const touched = new Set<number>([
    ...marks.added,
    ...marks.modified,
    ...[...marks.deleted].map((line) => Math.min(Math.max(line, 1), lines)),
  ]);
  const ranges = [...touched]
    .filter((line) => line >= 1 && line <= lines)
    .sort((a, b) => a - b)
    .map((line) => {
      const change = marks.added.has(line)
        ? "added"
        : marks.modified.has(line)
          ? "modified"
          : null;
      const marker = new ChangeMarker(
        change,
        line === 1 && marks.deleted.has(0),
        marks.deleted.has(line),
      );
      return marker.range(state.doc.line(line).from);
    });
  return RangeSet.of(ranges);
}

const diffField = StateField.define<DiffState>({
  create: () => ({ original: "", markers: RangeSet.empty }),
  update(value, tr) {
    let original = value.original;
    for (const effect of tr.effects) {
      if (effect.is(setDiffOriginal)) original = effect.value;
    }
    if (original === value.original && !tr.docChanged) return value;
    return { original, markers: computeMarkers(original, tr.state) };
  },
});

const diffTheme = EditorView.theme({
  ".cm-change-gutter": { width: "6px" },
  ".cm-change-gutter .cm-gutterElement": { position: "relative", padding: "0" },
  ".cm-change-gutter .cm-change-added::before, .cm-change-gutter .cm-change-modified::before":
    {
      content: '""',
      position: "absolute",
      top: "0",
      bottom: "0",
      left: "1px",
      width: "3px",
      borderRadius: "1px",
    },
  ".cm-change-gutter .cm-change-added::before": {
    backgroundColor: "var(--sage)",
  },
  ".cm-change-gutter .cm-change-modified::before": {
    backgroundColor: "var(--ochre)",
  },
  ".cm-change-gutter .cm-change-deleted-after::after, .cm-change-gutter .cm-change-deleted-before::before":
    {
      content: '""',
      position: "absolute",
      left: "0",
      width: "0",
      height: "0",
      borderTop: "4px solid transparent",
      borderBottom: "4px solid transparent",
      borderLeft: "5px solid var(--terracotta)",
      zIndex: "1",
    },
  ".cm-change-gutter .cm-change-deleted-after::after": { bottom: "-4px" },
  ".cm-change-gutter .cm-change-deleted-before::before": { top: "-4px" },
});

/**
 * A change gutter against the saved rule: sage bars for added lines, ochre
 * for modified ones, and a terracotta notch where saved lines were
 * deleted. Update the saved text with {@link setDiffOriginal}.
 */
export function diffGutter(original: string): Extension {
  return [
    diffField.init((state) => ({
      original,
      markers: computeMarkers(original, state),
    })),
    gutter({
      class: "cm-change-gutter",
      markers: (view) => view.state.field(diffField).markers,
    }),
    diffTheme,
  ];
}
