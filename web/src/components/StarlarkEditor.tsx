import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import {
  HighlightStyle,
  bracketMatching,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { forEachDiagnostic } from "@codemirror/lint";
import { EditorState, Transaction } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef } from "react";

import { FORMAT_LINE_WIDTH, STARLARK_INDENT } from "../lib/format";
import { cn } from "../ui/cn";
import { diffGutter, setDiffOriginal } from "./editor-diff-gutter";
import { starlarkLanguageFeatures, type StarlarkNames } from "./editor-lsp";

/** Syntax colours as `--syn-*` variables, so themes switch without a rebuild. */
const highlight = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.definitionKeyword,
      tags.operatorKeyword,
    ],
    color: "var(--syn-keyword)",
  },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--syn-string)" },
  {
    tag: [tags.number, tags.bool, tags.null, tags.atom],
    color: "var(--syn-number)",
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment],
    color: "var(--syn-comment)",
    fontStyle: "italic",
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.definition(tags.function(tags.variableName)),
      tags.definition(tags.variableName),
    ],
    color: "var(--syn-function)",
  },
  {
    tag: [tags.propertyName, tags.attributeName],
    color: "var(--syn-property)",
  },
  {
    tag: [tags.heading, tags.typeName, tags.className, tags.namespace],
    color: "var(--syn-heading)",
    fontWeight: "600",
  },
  {
    tag: [tags.operator, tags.punctuation, tags.bracket, tags.separator],
    color: "var(--syn-punct)",
  },
  { tag: tags.variableName, color: "var(--ink)" },
  { tag: tags.invalid, color: "var(--terracotta)" },
]);

const theme = EditorView.theme({
  "&": {
    height: "100%",
    width: "100%",
    maxWidth: "100%",
    overflow: "hidden",
    fontSize: "13px",
    backgroundColor: "var(--bg-surface)",
    color: "var(--ink)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.65",
    overflow: "auto",
  },
  ".cm-content": {
    padding: "10px 0",
    caretColor: "var(--ink)",
    minHeight: "100%",
    position: "relative",
  },
  ".cm-content::after": {
    content: '""',
    position: "absolute",
    top: "0",
    bottom: "0",
    left: `calc(12px + ${FORMAT_LINE_WIDTH}ch)`,
    width: "1px",
    backgroundColor: "color-mix(in oklab, var(--border) 80%, transparent)",
    pointerEvents: "none",
  },
  ".cm-line": { padding: "0 16px 0 12px" },
  ".cm-gutters": {
    backgroundColor: "var(--bg-surface)",
    color: "var(--ink-faint)",
    border: "none",
    borderRight: "1px solid var(--border)",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    padding: "0 8px 0 12px",
    minWidth: "36px",
    fontVariantNumeric: "tabular-nums",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in oklab, var(--bg-subtle) 65%, transparent)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in oklab, var(--bg-subtle) 65%, transparent)",
    color: "var(--ink)",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--ink)",
    borderLeftWidth: "1.5px",
  },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection":
    {
      backgroundColor:
        "color-mix(in oklab, var(--accent) 22%, transparent) !important",
    },
  ".cm-matchingBracket": {
    backgroundColor: "color-mix(in oklab, var(--accent) 14%, transparent)",
    outline: "1px solid color-mix(in oklab, var(--accent) 40%, transparent)",
  },

  ".cm-tooltip": {
    backgroundColor: "var(--bg-surface)",
    color: "var(--ink)",
    border: "1px solid var(--border-strong)",
    borderRadius: "6px",
    boxShadow: "var(--shadow-pop)",
    fontFamily: "var(--font-sans)",
    fontSize: "12.5px",
    lineHeight: "1.5",
  },
  ".cm-tooltip-hover, .cm-tooltip-lint": { overflow: "hidden" },
  ".cm-tooltip-section:not(:first-child)": {
    borderTop: "1px solid var(--border)",
  },
  ".cm-lsp-documentation": {
    padding: "7px 10px",
    maxWidth: "min(440px, 80vw)",
    maxHeight: "320px",
    overflowY: "auto",
    overflowWrap: "anywhere",
    color: "var(--ink-muted)",
  },
  ".cm-lsp-documentation p, .cm-lsp-documentation ul, .cm-lsp-documentation pre":
    {
      margin: "0 0 6px",
    },
  ".cm-lsp-documentation > :last-child": { marginBottom: "0" },
  ".cm-lsp-documentation code": {
    fontFamily: "var(--font-mono)",
    fontSize: "11.5px",
    color: "var(--ink)",
    backgroundColor: "var(--bg-subtle)",
    borderRadius: "3px",
    padding: "0 3px",
  },
  ".cm-lsp-documentation pre": {
    backgroundColor: "var(--bg-canvas)",
    border: "1px solid var(--border)",
    borderRadius: "4px",
    padding: "6px 8px",
    overflowX: "auto",
  },
  ".cm-lsp-documentation pre code": {
    backgroundColor: "transparent",
    padding: "0",
  },

  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--font-mono)",
    fontSize: "12.5px",
    maxHeight: "16em",
    minWidth: "220px",
    maxWidth: "min(440px, 80vw)",
    padding: "3px",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "baseline",
    gap: "12px",
    padding: "2px 8px",
    borderRadius: "4px",
    color: "var(--ink)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--accent-soft)",
    color: "var(--ink)",
  },
  ".cm-completionLabel": { flex: "none" },
  ".cm-completionMatchedText": {
    textDecoration: "none",
    fontWeight: "600",
    color: "var(--accent)",
  },
  ".cm-completionDetail": {
    flex: "1 1 auto",
    minWidth: "0",
    marginLeft: "0",
    textAlign: "right",
    fontFamily: "var(--font-sans)",
    fontSize: "11.5px",
    fontStyle: "normal",
    color: "var(--ink-faint)",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  ".cm-tooltip.cm-completionInfo": {
    padding: "7px 10px",
    maxWidth: "min(360px, 70vw)",
    color: "var(--ink-muted)",
  },

  ".cm-lintRange": {
    backgroundImage: "none",
    textDecorationLine: "underline",
    textDecorationStyle: "wavy",
    textDecorationSkipInk: "none",
    textDecorationThickness: "1px",
    textUnderlineOffset: "3px",
  },
  ".cm-lintRange-error": { textDecorationColor: "var(--terracotta)" },
  ".cm-lintRange-warning": { textDecorationColor: "var(--ochre)" },
  ".cm-lintRange-info": { textDecorationColor: "var(--accent)" },
  ".cm-lintRange-hint": {
    textDecorationStyle: "dotted",
    textDecorationColor: "var(--ink-faint)",
  },
  ".cm-tooltip-lint": { padding: "0" },
  ".cm-diagnostic": {
    padding: "6px 10px 6px 9px",
    marginLeft: "0",
    borderLeft: "3px solid var(--ink-faint)",
    fontSize: "12.5px",
    color: "var(--ink)",
    whiteSpace: "pre-wrap",
    maxWidth: "min(440px, 80vw)",
  },
  ".cm-diagnostic-error": { borderLeftColor: "var(--terracotta)" },
  ".cm-diagnostic-warning": { borderLeftColor: "var(--ochre)" },
  ".cm-diagnostic-info": { borderLeftColor: "var(--accent)" },
});

export interface EditorCursor {
  line: number;
  column: number;
}

export interface DiagnosticCounts {
  errors: number;
  warnings: number;
}

function countDiagnostics(state: EditorState): DiagnosticCounts {
  let errors = 0;
  let warnings = 0;
  forEachDiagnostic(state, (d) => {
    if (d.severity === "error") errors += 1;
    else if (d.severity === "warning") warnings += 1;
  });
  return { errors, warnings };
}

/**
 * The Starlark rule editor. The document starts from `value` and resets
 * when `docKey` changes; after that the editor owns the text and reports
 * each change. `savedValue` drives the change gutter, `syncValue` pushes an
 * outside change (e.g. a rollback) without undo history, and `formatSync`
 * applies a format result as one undoable transaction.
 */
export function StarlarkEditor({
  docKey,
  value,
  savedValue,
  syncValue,
  formatSync,
  getNames,
  onChange,
  onSave,
  onFormat,
  onSimulate,
  onCursor,
  onDiagnostics,
  className,
}: {
  docKey: string;
  value: string;
  savedValue: string;
  syncValue?: { text: string; seq: number };
  formatSync?: { text: string; seq: number };
  getNames: () => StarlarkNames;
  onChange: (text: string) => void;
  onSave: () => void;
  onFormat: () => void;
  onSimulate: () => void;
  onCursor?: (cursor: EditorCursor) => void;
  onDiagnostics?: (counts: DiagnosticCounts) => void;
  className?: string;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef({
    onChange,
    onSave,
    onFormat,
    onSimulate,
    onCursor,
    onDiagnostics,
    getNames,
  });
  const initial = useRef({ value, savedValue });
  const lastCounts = useRef<DiagnosticCounts>({ errors: 0, warnings: 0 });
  const lastFormatSeq = useRef<number | null>(null);
  const lastSyncSeq = useRef<number | null>(null);

  useEffect(() => {
    handlers.current = {
      onChange,
      onSave,
      onFormat,
      onSimulate,
      onCursor,
      onDiagnostics,
      getNames,
    };
    initial.current = { value, savedValue };
  });

  useEffect(() => {
    const parent = host.current;
    if (parent === null) return;
    const start = initial.current;
    const run = (fn: () => void) => () => {
      fn();
      return true;
    };
    const next = new EditorView({
      parent,
      state: EditorState.create({
        doc: start.value,
        extensions: [
          lineNumbers(),
          diffGutter(start.savedValue),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          syntaxHighlighting(highlight),
          python(),
          indentUnit.of(" ".repeat(STARLARK_INDENT)),
          EditorState.tabSize.of(STARLARK_INDENT),
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: run(() => handlers.current.onSave()),
            },
            {
              key: "Mod-Enter",
              preventDefault: true,
              run: run(() => handlers.current.onSimulate()),
            },
            {
              key: "Shift-Alt-f",
              preventDefault: true,
              run: run(() => handlers.current.onFormat()),
            },
            {
              key: "Mod-Shift-f",
              preventDefault: true,
              run: run(() => handlers.current.onFormat()),
            },
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          starlarkLanguageFeatures(docKey, () => handlers.current.getNames()),
          EditorView.contentAttributes.of({
            "aria-label": "Starlark rule source",
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged)
              handlers.current.onChange(update.state.doc.toString());
            if (update.selectionSet || update.docChanged) {
              const head = update.state.selection.main.head;
              const line = update.state.doc.lineAt(head);
              handlers.current.onCursor?.({
                line: line.number,
                column: head - line.from + 1,
              });
            }
            const counts = countDiagnostics(update.state);
            if (
              counts.errors !== lastCounts.current.errors ||
              counts.warnings !== lastCounts.current.warnings
            ) {
              lastCounts.current = counts;
              handlers.current.onDiagnostics?.(counts);
            }
          }),
          theme,
        ],
      }),
    });
    view.current = next;
    lastCounts.current = { errors: 0, warnings: 0 };
    handlers.current.onDiagnostics?.(lastCounts.current);
    handlers.current.onCursor?.({ line: 1, column: 1 });
    return () => {
      next.destroy();
      view.current = null;
    };
  }, [docKey]);

  useEffect(() => {
    view.current?.dispatch({ effects: setDiffOriginal.of(savedValue) });
  }, [savedValue]);

  useEffect(() => {
    const current = view.current;
    if (!syncValue || current === null || lastSyncSeq.current === syncValue.seq)
      return;
    lastSyncSeq.current = syncValue.seq;
    const doc = current.state.doc.toString();
    if (doc !== syncValue.text) {
      current.dispatch({
        changes: { from: 0, to: doc.length, insert: syncValue.text },
        annotations: Transaction.addToHistory.of(false),
      });
    }
  }, [syncValue]);

  useEffect(() => {
    const current = view.current;
    if (
      !formatSync ||
      current === null ||
      lastFormatSeq.current === formatSync.seq
    )
      return;
    lastFormatSeq.current = formatSync.seq;
    const doc = current.state.doc.toString();
    if (doc !== formatSync.text) {
      current.dispatch({
        changes: { from: 0, to: doc.length, insert: formatSync.text },
        userEvent: "format",
        scrollIntoView: true,
      });
    }
  }, [formatSync]);

  return (
    <div
      ref={host}
      className={cn(
        "min-h-0 w-full max-w-full min-w-0 overflow-hidden",
        className,
      )}
    />
  );
}
