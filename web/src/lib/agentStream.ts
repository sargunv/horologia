import { useEffect, useRef, useState } from "react";

import type {
  ActiveAgentRun,
  AgentMessage,
  AgentMessagePart,
  AgentProposal,
} from "./api";

export interface LiveRunState {
  running: boolean;
  activeRun: ActiveAgentRun | null;
  lastError: string | null;
  connected: boolean;
}

const INITIAL_LIVE_STATE: LiveRunState = {
  running: false,
  activeRun: null,
  lastError: null,
  connected: false,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function appendReasoningPart(
  parts: AgentMessagePart[],
  delta: string,
): AgentMessagePart[] {
  const next = [...parts];
  const last = next[next.length - 1];
  if (last && last.type === "reasoning") {
    next[next.length - 1] = { type: "reasoning", text: last.text + delta };
  } else {
    next.push({ type: "reasoning", text: delta });
  }
  return next;
}

function appendTextPart(
  parts: AgentMessagePart[],
  delta: string,
): AgentMessagePart[] {
  const next = [...parts];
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

      switch (parsed["type"]) {
        case "snapshot": {
          const running = Boolean(parsed["running"]);
          const activeRun = isActiveAgentRun(parsed["activeRun"])
            ? parsed["activeRun"]
            : null;
          const lastError =
            typeof parsed["lastError"] === "string"
              ? parsed["lastError"]
              : null;
          setState((prev) => ({
            ...prev,
            connected: true,
            running,
            activeRun,
            lastError,
          }));
          break;
        }
        case "run_started": {
          const startedAt =
            typeof parsed["startedAt"] === "string"
              ? parsed["startedAt"]
              : new Date().toISOString();
          setState((prev) => ({
            ...prev,
            running: true,
            lastError: null,
            activeRun: {
              sessionId,
              startedAt,
              thinking: "",
              text: "",
              toolCalls: [],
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
            if (!prev.activeRun) return prev;
            return {
              ...prev,
              activeRun: {
                ...prev.activeRun,
                thinking: prev.activeRun.thinking + delta,
                parts: appendReasoningPart(prev.activeRun.parts, delta),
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
            if (!prev.activeRun) return prev;
            return {
              ...prev,
              activeRun: {
                ...prev.activeRun,
                text: prev.activeRun.text + delta,
                parts: appendTextPart(prev.activeRun.parts, delta),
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
            if (!prev.activeRun) return prev;
            return {
              ...prev,
              activeRun: {
                ...prev.activeRun,
                toolCalls: [
                  ...prev.activeRun.toolCalls,
                  { id, tool, arguments: args, status: "running" },
                ],
                parts: [
                  ...prev.activeRun.parts,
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
          const status = ok ? "ok" : "error";
          setState((prev) => {
            if (!prev.activeRun) return prev;
            let matchedCall = false;
            const toolCalls = prev.activeRun.toolCalls.map((tc) => {
              if (tc.id === id) {
                matchedCall = true;
                return { ...tc, status, result } as const;
              }
              return tc;
            });
            if (!matchedCall) {
              toolCalls.push({
                id,
                tool,
                arguments: {},
                status,
                result,
              });
            }
            let matchedPart = false;
            const parts = prev.activeRun.parts.map((p) => {
              if (p.type === "tool_call" && p.id === id) {
                matchedPart = true;
                return { ...p, status, result } as const;
              }
              return p;
            });
            if (!matchedPart) {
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
              activeRun: {
                ...prev.activeRun,
                toolCalls,
                parts,
              },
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
            activeRun: null,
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
            activeRun: null,
            lastError: error,
          }));
          cbRef.current.onRunEnded?.();
          break;
        }
        case "run_cancelled": {
          setState((prev) => ({
            ...prev,
            running: false,
            activeRun: null,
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
