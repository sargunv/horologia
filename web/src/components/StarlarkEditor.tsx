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
  defaultHighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { Compartment, EditorState } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { useEffect, useRef } from "react";

import { useTheme } from "../lib/theme";

const DARK_SYNTAX_COLORS: Record<string, string> = {
  "#404740": "#a59c91",
  "#708": "#d8a6dc",
  "#219": "#8ab8e6",
  "#164": "#7ec49a",
  "#a11": "#e58c73",
  "#e40": "#e8b468",
  "#00f": "#8dc8d8",
  "#30a": "#9bbef0",
  "#085": "#7ec49a",
  "#940": "#92887d",
  "#f00": "#e57373",
};

const darkHighlightStyle = HighlightStyle.define(
  defaultHighlightStyle.specs.map((spec) => {
    const mappedColor =
      typeof spec["color"] === "string"
        ? (DARK_SYNTAX_COLORS[spec["color"]] ?? spec["color"])
        : undefined;
    return mappedColor ? { ...spec, color: mappedColor } : spec;
  }),
);

function buildEditorTheme(isDark: boolean) {
  return EditorView.theme(
    {
      "&": {
        fontSize: "13px",
        fontFamily: "var(--font-mono)",
        backgroundColor: "var(--bg-surface)",
        color: "var(--ink)",
        borderRadius: "12px",
        minHeight: "300px",
      },
      ".cm-content": {
        padding: "12px 0",
        caretColor: "var(--accent)",
      },
      ".cm-line": {
        padding: "0 14px",
      },
      ".cm-gutters": {
        backgroundColor: "var(--bg-subtle)",
        color: "var(--ink-faint)",
        borderRight: "1px solid var(--border)",
        borderTopLeftRadius: "12px",
        borderBottomLeftRadius: "12px",
      },
      ".cm-activeLine": {
        backgroundColor: isDark
          ? "rgba(255, 255, 255, 0.035)"
          : "rgba(35, 32, 28, 0.03)",
      },
      ".cm-activeLineGutter": {
        backgroundColor: isDark
          ? "rgba(255, 255, 255, 0.06)"
          : "rgba(35, 32, 28, 0.05)",
        color: "var(--ink)",
      },
      "&.cm-focused .cm-selectionBackground, ::selection": {
        backgroundColor: isDark
          ? "rgba(110, 168, 140, 0.28)"
          : "rgba(45, 90, 71, 0.16)",
      },
      ".cm-cursor": {
        borderLeftColor: "var(--accent)",
        borderLeftWidth: "2px",
      },
      "&.cm-focused": {
        outline: "none",
      },
    },
    { dark: isDark },
  );
}

export function StarlarkEditor({
  value,
  onChange,
  readOnly = false,
}: {
  value: string;
  onChange?: (next: string) => void;
  readOnly?: boolean;
}) {
  const { resolved } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartmentRef = useRef(new Compartment());
  const highlightCompartmentRef = useRef(new Compartment());
  const readOnlyCompartmentRef = useRef(new Compartment());
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        python(),
        highlightCompartmentRef.current.of(
          syntaxHighlighting(
            resolved === "dark" ? darkHighlightStyle : defaultHighlightStyle,
            { fallback: true },
          ),
        ),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        themeCompartmentRef.current.of(buildEditorTheme(resolved === "dark")),
        readOnlyCompartmentRef.current.of(EditorState.readOnly.of(readOnly)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current?.(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; external value / theme / readOnly updates sync below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        themeCompartmentRef.current.reconfigure(
          buildEditorTheme(resolved === "dark"),
        ),
        highlightCompartmentRef.current.reconfigure(
          syntaxHighlighting(
            resolved === "dark" ? darkHighlightStyle : defaultHighlightStyle,
            { fallback: true },
          ),
        ),
      ],
    });
  }, [resolved]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure(
        EditorState.readOnly.of(readOnly),
      ),
    });
  }, [readOnly]);

  return (
    <div
      ref={containerRef}
      className="overflow-hidden rounded-xl border border-border-strong bg-surface focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20"
    />
  );
}
