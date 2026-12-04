import {
  autocompletion,
  snippetCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { lintGutter } from "@codemirror/lint";
import { LSPPlugin, serverCompletionSource } from "@codemirror/lsp-client";
import type { Extension, Text } from "@codemirror/state";
import {
  EditorView,
  hoverTooltip,
  keymap,
  type Tooltip,
} from "@codemirror/view";

import { lspConnection, ruleUri } from "../lib/lsp-client";

/** Live names the editor can offer inside string literals. */
export interface StarlarkNames {
  tasks: ReadonlyArray<{ slug: string; title: string }>;
  areas: ReadonlyArray<{ slug: string; name: string }>;
  users: ReadonlyArray<{ username: string; displayName: string }>;
}

type LspPosition = { line: number; character: number };

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

function offsetOf(doc: Text, pos: LspPosition): number {
  const line = doc.line(Math.min(Math.max(pos.line + 1, 1), doc.lines));
  return line.from + Math.min(Math.max(pos.character, 0), line.length);
}

function readyPlugin(view: EditorView): LSPPlugin | null {
  const plugin = LSPPlugin.get(view);
  return plugin !== null && lspConnection().ready ? plugin : null;
}

function positionParams(plugin: LSPPlugin, pos: number) {
  return {
    textDocument: { uri: plugin.uri },
    position: plugin.toPosition(pos),
  };
}

function hoverHtml(plugin: LSPPlugin, contents: unknown): string {
  if (typeof contents === "string")
    return plugin.docToHTML(contents, "markdown");
  if (Array.isArray(contents)) {
    return contents
      .map((part) => hoverHtml(plugin, part))
      .filter((html) => html !== "")
      .join("<hr>");
  }
  const item = record(contents);
  if (item === null || typeof item["value"] !== "string") return "";
  if (typeof item["language"] === "string") {
    return plugin.docToHTML(
      `\`\`\`${item["language"]}\n${item["value"]}\n\`\`\``,
      "markdown",
    );
  }
  return plugin.docToHTML(
    item["value"],
    item["kind"] === "plaintext" ? "plaintext" : "markdown",
  );
}

function readPosition(value: unknown): LspPosition | null {
  const pos = record(value);
  if (pos === null) return null;
  const line = pos["line"];
  const character = pos["character"];
  return typeof line === "number" && typeof character === "number"
    ? { line, character }
    : null;
}

function hoverSource(view: EditorView, pos: number): Promise<Tooltip | null> {
  const plugin = readyPlugin(view);
  if (plugin === null) return Promise.resolve(null);
  plugin.client.sync();
  return plugin.client
    .request<ReturnType<typeof positionParams>, unknown>(
      "textDocument/hover",
      positionParams(plugin, pos),
    )
    .then(
      (result): Tooltip | null => {
        const hover = record(result);
        if (hover === null) return null;
        const html = hoverHtml(plugin, hover["contents"]);
        if (html.trim() === "") return null;
        const range = record(hover["range"]);
        const start = readPosition(range?.["start"]);
        const end = readPosition(range?.["end"]);
        const doc = view.state.doc;
        const from = start ? offsetOf(doc, start) : pos;
        const to = end ? offsetOf(doc, end) : pos;
        return {
          pos: Math.min(from, pos),
          end: Math.max(to, pos),
          above: true,
          create() {
            const dom = document.createElement("div");
            dom.className = "cm-lsp-documentation";
            dom.innerHTML = html;
            return { dom };
          },
        };
      },
      () => null,
    );
}

function goToDefinition(view: EditorView, pos: number): boolean {
  const plugin = readyPlugin(view);
  if (
    plugin === null ||
    !plugin.client.serverCapabilities?.definitionProvider
  ) {
    return false;
  }
  plugin.client.sync();
  void plugin.client
    .request<ReturnType<typeof positionParams>, unknown>(
      "textDocument/definition",
      positionParams(plugin, pos),
    )
    .then(
      (result) => {
        const first: unknown = Array.isArray(result) ? result[0] : result;
        const item = record(first);
        if (item === null || !view.dom.isConnected) return;
        const uri = item["uri"] ?? item["targetUri"];
        if (uri !== plugin.uri) return;
        const range = record(item["range"] ?? item["targetSelectionRange"]);
        const start = readPosition(range?.["start"]);
        if (!start) return;
        const target = offsetOf(view.state.doc, start);
        view.dispatch({
          selection: { anchor: target },
          effects: EditorView.scrollIntoView(target, { y: "center" }),
        });
        view.focus();
      },
      () => {},
    );
  return true;
}

/* ---------------------------------------------------------------------------
 * Local completions: used whenever the language server isn't available.
 * ------------------------------------------------------------------------- */

const CTX_MEMBERS: ReadonlyArray<Completion> = [
  {
    label: "task",
    type: "method",
    detail: "(slug) → dict | None",
    info: "Look up a task by slug or id.",
  },
  {
    label: "user",
    type: "method",
    detail: "(username) → dict | None",
    info: "Look up a member by username or id.",
  },
  {
    label: "area",
    type: "method",
    detail: "(slug) → dict | None",
    info: "Look up an area by slug or id.",
  },
  {
    label: "completion_count",
    type: "method",
    detail: "(task_slug) → int",
    info: "How many times a task has been completed.",
  },
  {
    label: "today",
    type: "method",
    detail: "() → str",
    info: "Today's household date, YYYY-MM-DD.",
  },
  {
    label: "now",
    type: "method",
    detail: "() → str",
    info: "The current instant, RFC 3339.",
  },
  {
    label: "is_away",
    type: "method",
    detail: "(date=None) → bool",
    info: "Whether the household is away on a date (default today).",
  },
  {
    label: "next_morning",
    type: "method",
    detail: "(date, hour=9, minute=0) → str",
    info: "A local morning time on a date, RFC 3339.",
  },
  { label: "add_hours", type: "method", detail: "(rfc3339, hours) → str" },
  { label: "add_days", type: "method", detail: "(date, days) → str" },
];

const EVENT_MEMBERS: ReadonlyArray<Completion> = [
  {
    label: "kind",
    type: "property",
    detail: "str",
    info: "completed, skipped, overdue or day_tick.",
  },
  { label: "task", type: "property", detail: "struct(id, slug, title)" },
  { label: "actor_user_id", type: "property", detail: "str | None" },
  { label: "occurred_at", type: "property", detail: "str (UTC)" },
  {
    label: "occurred_at_local",
    type: "property",
    detail: "struct(date, hour, minute, rfc3339)",
  },
];

const EVENT_TASK_MEMBERS: ReadonlyArray<Completion> = [
  { label: "id", type: "property", detail: "str" },
  { label: "slug", type: "property", detail: "str" },
  { label: "title", type: "property", detail: "str" },
];

const EVENT_LOCAL_MEMBERS: ReadonlyArray<Completion> = [
  { label: "date", type: "property", detail: "str" },
  { label: "hour", type: "property", detail: "int" },
  { label: "minute", type: "property", detail: "int" },
  { label: "rfc3339", type: "property", detail: "str" },
  { label: "add_hours", type: "method", detail: "(hours) → str" },
];

const GLOBALS: ReadonlyArray<Completion> = [
  snippetCompletion(
    'schedule_task(task="${slug}", due_at=${ctx.today()}, reason="${}")',
    {
      label: "schedule_task",
      type: "function",
      detail: '(task, due_at, assignee=None, reason="")',
      info: "Make an existing task due at a time.",
    },
  ),
  snippetCompletion('spawn_task(title="${title}", area=None, due_at=None)', {
    label: "spawn_task",
    type: "function",
    detail: '(title, area=None, due_at=None, assignee=None, notes="")',
    info: "Create a new one-off task.",
  }),
  snippetCompletion(
    'snooze_task(task="${slug}", until=${until}, reason="${}")',
    {
      label: "snooze_task",
      type: "function",
      detail: '(task, until, reason="")',
    },
  ),
  snippetCompletion(
    'reassign_task(task="${slug}", user="${username}", reason="${}")',
    {
      label: "reassign_task",
      type: "function",
      detail: '(task, user, reason="")',
    },
  ),
  snippetCompletion('complete_task(task="${slug}", reason="${}")', {
    label: "complete_task",
    type: "function",
    detail: '(task, reason="")',
  }),
  ...(
    [
      ["on_complete", "event"],
      ["on_skip", "event"],
      ["on_overdue", "event"],
      ["on_day_tick", "date"],
    ] as const
  ).map(([hook, arg]) =>
    snippetCompletion(`def ${hook}(ctx, ${arg}):\n\t\${}\n\treturn []`, {
      label: hook,
      type: "keyword",
      detail: "hook",
    }),
  ),
  { label: "ctx", type: "variable" },
  { label: "event", type: "variable" },
  ...[
    "def",
    "return",
    "if",
    "elif",
    "else",
    "for",
    "in",
    "not",
    "and",
    "or",
    "None",
    "True",
    "False",
    "len",
    "range",
    "str",
    "int",
  ].map((kw): Completion => ({ label: kw, type: "keyword" })),
];

function localSource(getNames: () => StarlarkNames): CompletionSource {
  return (context: CompletionContext): CompletionResult | null => {
    const node = syntaxTree(context.state).resolveInner(context.pos, -1);
    if (node.name === "String" || node.name === "FormatString") {
      const quoted = context.matchBefore(/["'][\w-]*$/);
      if (!quoted) return null;
      const names = getNames();
      return {
        from: quoted.from + 1,
        validFor: /^[\w-]*$/,
        options: [
          ...names.tasks.map((t): Completion => ({
            label: t.slug,
            type: "constant",
            detail: t.title,
            boost: 2,
          })),
          ...names.areas.map((a): Completion => ({
            label: a.slug,
            type: "namespace",
            detail: `area · ${a.name}`,
          })),
          ...names.users.map((u): Completion => ({
            label: u.username,
            type: "variable",
            detail: `member · ${u.displayName}`,
          })),
        ],
      };
    }
    if (node.name === "Comment") return null;

    const dotted = context.matchBefore(/[\w.]*$/);
    if (!dotted) return null;
    const text = dotted.text;
    const lastDot = text.lastIndexOf(".");
    if (lastDot >= 0) {
      const owner = text.slice(0, lastDot);
      const from = dotted.from + lastDot + 1;
      const options =
        owner === "ctx"
          ? CTX_MEMBERS
          : owner === "event"
            ? EVENT_MEMBERS
            : owner === "event.task"
              ? EVENT_TASK_MEMBERS
              : owner === "event.occurred_at_local"
                ? EVENT_LOCAL_MEMBERS
                : null;
      return options ? { from, options, validFor: /^\w*$/ } : null;
    }
    if (text.length === 0 && !context.explicit) return null;
    return { from: dotted.from, options: GLOBALS, validFor: /^\w*$/ };
  };
}

function combinedSource(getNames: () => StarlarkNames): CompletionSource {
  const local = localSource(getNames);
  return async (context) => {
    if (context.view !== undefined && readyPlugin(context.view) !== null) {
      try {
        const server = await Promise.resolve(serverCompletionSource(context));
        if (server !== null && server.options.length > 0) {
          const node = syntaxTree(context.state).resolveInner(context.pos, -1);
          if (node.name === "String" || node.name === "FormatString") {
            return { ...server, validFor: /^[\w-]*$/ };
          }
          return server;
        }
      } catch {
        // Fall through to local completions.
      }
    }
    return local(context);
  };
}

const lspTheme = EditorView.theme({
  ".cm-lint-marker": { width: "0.7em", height: "0.7em" },
  ".cm-gutter-lint": { width: "12px" },
  ".cm-gutter-lint .cm-gutterElement": { padding: "0 0 0 2px" },
});

/**
 * Language features for one rule buffer: live diagnostics (squiggles and
 * a lint gutter), completion, hover docs and F12 jump to definition from
 * the server, with built-in completions for `ctx.`, `event.`, action
 * builders and live slugs whenever the server is away.
 */
export function starlarkLanguageFeatures(
  docKey: string,
  getNames: () => StarlarkNames,
): Extension {
  const client = lspConnection().client;
  return [
    client.plugin(ruleUri(docKey), "starlark"),
    lintGutter(),
    autocompletion({
      override: [combinedSource(getNames)],
      icons: false,
      activateOnTypingDelay: 100,
    }),
    hoverTooltip(hoverSource, {
      hideOn: (tr) => tr.docChanged,
      hoverTime: 350,
    }),
    keymap.of([
      {
        key: "F12",
        preventDefault: true,
        run: (view) => goToDefinition(view, view.state.selection.main.head),
      },
    ]),
    lspTheme,
  ];
}
