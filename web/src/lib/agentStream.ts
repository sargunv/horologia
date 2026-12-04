import { useEffect, useRef, useState } from "react";

import type {
  ActiveAgentRun,
  ActiveToolStatus,
  AgentMessage,
  AgentMessagePart,
  AgentProposal,
} from "./api";

export type LivePart =
  | {
      type: "reasoning";
      text: string;
      startedAt?: number;
      endedAt?: number;
    }
  | { type: "text"; text: string }
  | {
      type: "tool_call";
      id: string;
      tool: string;
      arguments: Record<string, unknown>;
      status: ActiveToolStatus;
      result?: string | null;
    };

export interface LiveRun {
  sessionId: string;
  startedAt: number;
  parts: LivePart[];
}

export interface LiveRunState {
  running: boolean;
  run: LiveRun | null;
  lastError: string | null;
  connected: boolean;
}

const INITIAL_LIVE_STATE: LiveRunState = {
  running: false,
  run: null,
  lastError: null,
  connected: false,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseTimestampMs(raw: string): number {
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

export function runFromActive(active: ActiveAgentRun): LiveRun {
  const parts: LivePart[] =
    active.parts.length > 0
      ? active.parts.map((part) => {
          if (part.type === "reasoning") {
            return { type: "reasoning", text: part.text };
          }
          if (part.type === "tool_call") {
            return {
              type: "tool_call",
              id: part.id,
              tool: part.tool,
              arguments: part.arguments,
              status: part.status,
              result: part.result ?? null,
            };
          }
          return { type: "text", text: part.text };
        })
      : [
          ...(active.thinking
            ? [{ type: "reasoning" as const, text: active.thinking }]
            : []),
          ...active.toolCalls.map((tc) => ({
            type: "tool_call" as const,
            id: tc.id,
            tool: tc.tool,
            arguments: tc.arguments,
            status: tc.status,
            result: tc.result ?? null,
          })),
          ...(active.text
            ? [{ type: "text" as const, text: active.text }]
            : []),
        ];
  return {
    sessionId: active.sessionId,
    startedAt: parseTimestampMs(active.startedAt),
    parts,
  };
}

export function messageParts(message: AgentMessage): LivePart[] {
  if (message.parts.length > 0) {
    return message.parts.map((part: AgentMessagePart) => {
      if (part.type === "reasoning") {
        return { type: "reasoning", text: part.text };
      }
      if (part.type === "tool_call") {
        return {
          type: "tool_call",
          id: part.id,
          tool: part.tool,
          arguments: part.arguments,
          status: part.status,
          result: part.result ?? null,
        };
      }
      return { type: "text", text: part.text };
    });
  }
  const out: LivePart[] = [];
  if (message.thinking.trim() !== "") {
    out.push({ type: "reasoning", text: message.thinking });
  }
  message.toolCalls.forEach((tc, idx) => {
    out.push({
      type: "tool_call",
      id: `${message.id}-tc-${idx}`,
      tool: tc.tool,
      arguments: tc.arguments,
      status: tc.ok ? "ok" : "error",
      result: tc.result,
    });
  });
  if (message.content.trim() !== "") {
    out.push({ type: "text", text: message.content });
  }
  return out;
}

export type RunPhase =
  | "starting"
  | "thinking"
  | "tools"
  | "writing"
  | "between";

export function runPhase(run: LiveRun | null): RunPhase {
  if (run === null || run.parts.length === 0) return "starting";
  const last = run.parts[run.parts.length - 1];
  if (!last) return "starting";
  if (last.type === "reasoning") {
    return last.endedAt === undefined ? "thinking" : "between";
  }
  if (last.type === "tool_call") {
    return last.status === "running" ? "tools" : "between";
  }
  return "writing";
}

function closeOpenReasoning(parts: LivePart[], now: number): LivePart[] {
  const last = parts[parts.length - 1];
  if (last && last.type === "reasoning" && last.endedAt === undefined) {
    const next = [...parts];
    next[next.length - 1] = { ...last, endedAt: now };
    return next;
  }
  return parts;
}

function appendReasoningPart(
  parts: LivePart[],
  delta: string,
  now: number,
): LivePart[] {
  const next = [...parts];
  const last = next[next.length - 1];
  if (last && last.type === "reasoning" && last.endedAt === undefined) {
    next[next.length - 1] = { ...last, text: last.text + delta };
  } else {
    next.push({ type: "reasoning", text: delta, startedAt: now });
  }
  return next;
}

function appendTextPart(
  parts: LivePart[],
  delta: string,
  now: number,
): LivePart[] {
  const closed = closeOpenReasoning(parts, now);
  const next = [...closed];
  const last = next[next.length - 1];
  if (last && last.type === "text") {
    next[next.length - 1] = { type: "text", text: last.text + delta };
  } else {
    next.push({ type: "text", text: delta });
  }
  return next;
}

function isActiveAgentRun(value: unknown): value is ActiveAgentRun {
  return (
    isRecord(value) &&
    typeof value["sessionId"] === "string" &&
    typeof value["startedAt"] === "string" &&
    typeof value["thinking"] === "string" &&
    typeof value["text"] === "string" &&
    Array.isArray(value["toolCalls"]) &&
    Array.isArray(value["parts"])
  );
}

function isAgentProposal(value: unknown): value is AgentProposal {
  return (
    isRecord(value) &&
    typeof value["id"] === "string" &&
    typeof value["sessionId"] === "string" &&
    typeof value["status"] === "string" &&
    typeof value["title"] === "string"
  );
}

function isAgentMessage(value: unknown): value is AgentMessage {
  return (
    isRecord(value) &&
    typeof value["id"] === "string" &&
    typeof value["sessionId"] === "string" &&
    typeof value["role"] === "string" &&
    typeof value["content"] === "string"
  );
}

export interface AgentStreamCallbacks {
  onProposalCreated?: (proposal: AgentProposal) => void;
  onRunCompleted?: (message: AgentMessage) => void;
  onRunEnded?: () => void;
}

/**
 * Subscribes to the Horologia Steward SSE stream for one session and maintains
 * live streaming state (reasoning deltas, tool calls, and assistant text).
 */
export function useAgentSessionStream(
  sessionId: string | null,
  enabled: boolean,
  callbacks: AgentStreamCallbacks,
): LiveRunState {
  const [state, setState] = useState<LiveRunState>(INITIAL_LIVE_STATE);
  const cbRef = useRef(callbacks);
  cbRef.current = callbacks;

  useEffect(() => {
    if (!enabled || !sessionId) {
      setState(INITIAL_LIVE_STATE);
      return;
    }

    const url = `/api/v1/agent/sessions/${encodeURIComponent(sessionId)}/stream`;
    const source = new EventSource(url, { withCredentials: true });

    source.onopen = () => {
      setState((prev) => ({ ...prev, connected: true }));
    };

    source.onerror = () => {
      setState((prev) => ({ ...prev, connected: false }));
    };

    source.onmessage = (event) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!isRecord(parsed) || typeof parsed["type"] !== "string") return;
      const now = Date.now();

      switch (parsed["type"]) {
        case "snapshot": {
          const running = Boolean(parsed["running"]);
          const active = isActiveAgentRun(parsed["activeRun"])
            ? runFromActive(parsed["activeRun"])
            : null;
          const lastError =
            typeof parsed["lastError"] === "string"
              ? parsed["lastError"]
              : null;
          setState((prev) => ({
            ...prev,
            connected: true,
            running,
            run: active,
            lastError,
          }));
          break;
        }
        case "run_started": {
          const startedAt =
            typeof parsed["startedAt"] === "string"
              ? parseTimestampMs(parsed["startedAt"])
              : now;
          setState((prev) => ({
            ...prev,
            running: true,
            lastError: null,
            run: {
              sessionId,
              startedAt,
              parts: [],
            },
          }));
          break;
        }
        case "thinking_delta": {
          const delta =
            typeof parsed["text"] === "string" ? parsed["text"] : "";
          if (!delta) break;
          setState((prev) => {
            const base = prev.run ?? {
              sessionId,
              startedAt: now,
              parts: [],
            };
            return {
              ...prev,
              running: true,
              run: {
                ...base,
                parts: appendReasoningPart(base.parts, delta, now),
              },
            };
          });
          break;
        }
        case "text_delta": {
          const delta =
            typeof parsed["text"] === "string" ? parsed["text"] : "";
          if (!delta) break;
          setState((prev) => {
            const base = prev.run ?? {
              sessionId,
              startedAt: now,
              parts: [],
            };
            return {
              ...prev,
              running: true,
              run: {
                ...base,
                parts: appendTextPart(base.parts, delta, now),
              },
            };
          });
          break;
        }
        case "tool_call_started": {
          const id = typeof parsed["id"] === "string" ? parsed["id"] : "";
          const tool = typeof parsed["tool"] === "string" ? parsed["tool"] : "";
          const args = isRecord(parsed["arguments"]) ? parsed["arguments"] : {};
          setState((prev) => {
            const base = prev.run ?? {
              sessionId,
              startedAt: now,
              parts: [],
            };
            const closed = closeOpenReasoning(base.parts, now);
            return {
              ...prev,
              running: true,
              run: {
                ...base,
                parts: [
                  ...closed,
                  {
                    type: "tool_call",
                    id,
                    tool,
                    arguments: args,
                    status: "running",
                  },
                ],
              },
            };
          });
          break;
        }
        case "tool_call_finished": {
          const id = typeof parsed["id"] === "string" ? parsed["id"] : "";
          const tool = typeof parsed["tool"] === "string" ? parsed["tool"] : "";
          const ok = Boolean(parsed["ok"]);
          const result =
            typeof parsed["result"] === "string" ? parsed["result"] : "";
          const status: ActiveToolStatus = ok ? "ok" : "error";
          setState((prev) => {
            if (!prev.run) return prev;
            let matched = false;
            const parts = prev.run.parts.map((part) => {
              if (part.type === "tool_call" && part.id === id) {
                matched = true;
                return { ...part, status, result };
              }
              return part;
            });
            if (!matched) {
              parts.push({
                type: "tool_call",
                id,
                tool,
                arguments: {},
                status,
                result,
              });
            }
            return {
              ...prev,
              run: { ...prev.run, parts },
            };
          });
          break;
        }
        case "proposal_created": {
          if (isAgentProposal(parsed["proposal"])) {
            cbRef.current.onProposalCreated?.(parsed["proposal"]);
          }
          break;
        }
        case "run_completed": {
          setState((prev) => ({
            ...prev,
            running: false,
            run: null,
            lastError: null,
          }));
          if (isAgentMessage(parsed["message"])) {
            cbRef.current.onRunCompleted?.(parsed["message"]);
          }
          cbRef.current.onRunEnded?.();
          break;
        }
        case "run_failed": {
          const error =
            typeof parsed["error"] === "string"
              ? parsed["error"]
              : "Steward run failed";
          setState((prev) => ({
            ...prev,
            running: false,
            run: null,
            lastError: error,
          }));
          cbRef.current.onRunEnded?.();
          break;
        }
        case "run_cancelled": {
          setState((prev) => ({
            ...prev,
            running: false,
            run: null,
          }));
          cbRef.current.onRunEnded?.();
          break;
        }
      }
    };

    return () => {
      source.close();
    };
  }, [sessionId, enabled]);

  return state;
}
