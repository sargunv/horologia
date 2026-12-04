import {
  LSPClient,
  LSPPlugin,
  serverDiagnostics,
  Workspace,
  type Transport,
  type WorkspaceFile,
} from "@codemirror/lsp-client";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { useSyncExternalStore } from "react";

/**
 * The page's one connection to Horologia's Starlark language server at
 * `/api/v1/rules/lsp`, shared by every rule editor.
 *
 * It connects lazily when an editor opens, reconnects with backoff while
 * editors stay open, and closes shortly after the last one goes. When the
 * server can't be reached, editors keep working without language
 * features: requests resolve to nothing instead of throwing.
 */

export type LspStatus = "idle" | "connecting" | "ready" | "offline";

/** The URI the language server sees for a rule buffer. */
export function ruleUri(key: string): string {
  return `file:///rules/${encodeURIComponent(key)}.star`;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

class RuleFile implements WorkspaceFile {
  readonly uri: string;
  readonly languageId: string;
  version: number;
  doc: Text;
  view: EditorView;

  constructor(
    uri: string,
    languageId: string,
    version: number,
    doc: Text,
    view: EditorView,
  ) {
    this.uri = uri;
    this.languageId = languageId;
    this.version = version;
    this.doc = doc;
    this.view = view;
  }

  getView(): EditorView {
    return this.view;
  }
}

class RuleWorkspace extends Workspace {
  files: RuleFile[] = [];
  private versions = new Map<string, number>();
  private readonly hooks: { opened: () => void; closed: () => void };

  constructor(
    client: LSPClient,
    hooks: { opened: () => void; closed: () => void },
  ) {
    super(client);
    this.hooks = hooks;
  }

  private nextVersion(uri: string): number {
    const version = (this.versions.get(uri) ?? -1) + 1;
    this.versions.set(uri, version);
    return version;
  }

  syncFiles() {
    const updates = [];
    for (const file of this.files) {
      const plugin = LSPPlugin.get(file.view);
      if (plugin === null || plugin.unsyncedChanges.empty) continue;
      updates.push({
        file,
        prevDoc: file.doc,
        changes: plugin.unsyncedChanges,
      });
      file.doc = file.view.state.doc;
      file.version = this.nextVersion(file.uri);
      plugin.clear();
    }
    return updates;
  }

  openFile(uri: string, languageId: string, view: EditorView) {
    const existing = this.files.find((file) => file.uri === uri);
    if (existing !== undefined) {
      this.client.didClose(uri);
      existing.view = view;
      existing.doc = view.state.doc;
      existing.version = this.nextVersion(uri);
      this.client.didOpen(existing);
      return;
    }
    const file = new RuleFile(
      uri,
      languageId,
      this.nextVersion(uri),
      view.state.doc,
      view,
    );
    this.files.push(file);
    this.client.didOpen(file);
    this.hooks.opened();
  }

  closeFile(uri: string, view: EditorView) {
    const file = this.files.find((item) => item.uri === uri);
    if (file === undefined || file.view !== view) return;
    this.files = this.files.filter((item) => item !== file);
    this.client.didClose(uri);
    this.hooks.closed();
  }
}

const IDLE_CLOSE_MS = 20_000;
const MAX_BACKOFF_MS = 30_000;

function socketUrl(): string | null {
  if (typeof window === "undefined" || typeof WebSocket === "undefined")
    return null;
  const { protocol, host } = window.location;
  return `${protocol === "https:" ? "wss:" : "ws:"}//${host}/api/v1/rules/lsp`;
}

function isJsonRpc(text: string): boolean {
  try {
    return record(JSON.parse(text)) !== null;
  } catch {
    return false;
  }
}

const ALLOWED_TAGS = new Set([
  "A",
  "B",
  "BLOCKQUOTE",
  "BR",
  "CODE",
  "DIV",
  "EM",
  "H1",
  "H2",
  "H3",
  "H4",
  "HR",
  "I",
  "LI",
  "OL",
  "P",
  "PRE",
  "SPAN",
  "STRONG",
  "TABLE",
  "TBODY",
  "TD",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);
const DROPPED_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "NOSCRIPT",
  "SVG",
  "MATH",
  "TEMPLATE",
]);
const XHTML_NS = "http://www.w3.org/1999/xhtml";

function cleanTree(node: Node) {
  for (const child of Array.from(node.childNodes)) {
    if (!(child instanceof Element)) {
      if (child.nodeType !== Node.TEXT_NODE) child.remove();
      continue;
    }
    const tag = child.tagName.toUpperCase();
    if (child.namespaceURI !== XHTML_NS || DROPPED_TAGS.has(tag)) {
      child.remove();
      continue;
    }
    cleanTree(child);
    if (!ALLOWED_TAGS.has(tag)) {
      child.replaceWith(...Array.from(child.childNodes));
      continue;
    }
    for (const attr of Array.from(child.attributes)) {
      const keep =
        (attr.name === "class" && tag === "SPAN") ||
        (attr.name === "href" &&
          tag === "A" &&
          /^https?:\/\//i.test(attr.value));
      if (!keep) child.removeAttribute(attr.name);
    }
    if (tag === "A") {
      child.setAttribute("target", "_blank");
      child.setAttribute("rel", "noreferrer noopener");
    }
  }
}

/** Keeps formatting tags and http(s) links from server Markdown; drops the rest. */
export function sanitizeLspHtml(html: string): string {
  if (typeof document === "undefined") return "";
  const template = document.createElement("template");
  template.innerHTML = html;
  cleanTree(template.content);
  return template.innerHTML;
}

class LspConnection {
  readonly client: LSPClient;
  private socket: WebSocket | null = null;
  private retries = 0;
  private openFiles = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private statusValue: LspStatus = "idle";
  private listeners = new Set<() => void>();

  constructor() {
    this.client = new LSPClient({
      timeout: 4000,
      sanitizeHTML: sanitizeLspHtml,
      workspace: (client) =>
        new RuleWorkspace(client, {
          opened: () => this.retain(),
          closed: () => this.release(),
        }),
      extensions: [serverDiagnostics()],
      notificationHandlers: {
        "window/logMessage": () => true,
        "window/showMessage": () => true,
      },
    });
  }

  get status(): LspStatus {
    return this.statusValue;
  }

  /** Whether the server has answered `initialize` on the live socket. */
  get ready(): boolean {
    return this.client.serverCapabilities !== null;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setStatus(next: LspStatus) {
    if (next === this.statusValue) return;
    this.statusValue = next;
    for (const listener of this.listeners) listener();
  }

  private retain() {
    this.openFiles += 1;
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.socket === null && this.retryTimer === null) {
      this.retries = 0;
      this.open();
    }
  }

  private release() {
    this.openFiles = Math.max(0, this.openFiles - 1);
    if (this.openFiles === 0 && this.idleTimer === null) {
      this.idleTimer = setTimeout(() => {
        this.idleTimer = null;
        this.close();
      }, IDLE_CLOSE_MS);
    }
  }

  private open() {
    const url = socketUrl();
    if (url === null || this.socket !== null) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.setStatus("offline");
      return;
    }
    this.socket = socket;
    this.setStatus("connecting");
    const handlers = new Set<(message: string) => void>();
    const transport: Transport = {
      send: (message) => {
        if (socket.readyState !== WebSocket.OPEN) {
          throw new Error("The language server connection is closed.");
        }
        socket.send(message);
      },
      subscribe: (handler) => {
        handlers.add(handler);
      },
      unsubscribe: (handler) => {
        handlers.delete(handler);
      },
    };
    let connected = false;
    socket.addEventListener("open", () => {
      connected = true;
      this.client.connect(transport);
      this.client.initializing.then(
        () => {
          this.retries = 0;
          this.setStatus("ready");
        },
        () => socket.close(),
      );
    });
    socket.addEventListener("message", (event) => {
      const data: unknown = event.data;
      if (typeof data !== "string" || !isJsonRpc(data)) return;
      for (const handler of handlers) handler(data);
    });
    socket.addEventListener("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (connected) this.client.disconnect();
      this.setStatus(this.openFiles > 0 ? "offline" : "idle");
      this.scheduleRetry();
    });
    // A failed socket also fires `close`; listening keeps the error handled.
    socket.addEventListener("error", () => {});
  }

  private scheduleRetry() {
    if (this.openFiles === 0 || this.retryTimer !== null) return;
    const delay = Math.min(
      MAX_BACKOFF_MS,
      1000 * 2 ** Math.min(this.retries, 5),
    );
    this.retries += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.openFiles > 0) this.open();
    }, delay);
  }

  private close() {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const socket = this.socket;
    this.socket = null;
    if (socket !== null) {
      this.client.disconnect();
      socket.close();
    }
    this.setStatus("idle");
  }
}

let connection: LspConnection | null = null;

/** The shared language-server connection, created on first use. */
export function lspConnection(): LspConnection {
  connection ??= new LspConnection();
  return connection;
}

/** Live connection status for the editor's status bar. */
export function useLspStatus(): LspStatus {
  const conn = lspConnection();
  return useSyncExternalStore(
    conn.subscribe,
    () => conn.status,
    () => "idle",
  );
}

export type { LspConnection };
