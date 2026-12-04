import {
  createHorologiaClient,
  type ApiSchemas,
  type HorologiaClient,
} from "@horologia/api-client";

export type AgentMessage = ApiSchemas["AgentMessage"];
export type AgentProposal = ApiSchemas["AgentProposal"];
export type AgentSessionDetail = ApiSchemas["AgentSessionDetail"];
export type AgentSessionSummary = ApiSchemas["AgentSessionSummary"];
export type AgentStatus = ApiSchemas["AgentStatus"];
export type ApiError = ApiSchemas["ApiError"];
export type Area = ApiSchemas["Area"];
export type AreaSummary = ApiSchemas["AreaSummary"];
export type AuthStatus = ApiSchemas["AuthStatus"];
export type AwayPeriod = ApiSchemas["AwayPeriod"];
export type HouseholdSettings = ApiSchemas["HouseholdSettings"];
export type MobileOidcExchangeResponse =
  ApiSchemas["MobileOidcExchangeResponse"];
export type Schedule = ApiSchemas["Schedule"];
export type SchedulePreviewRequest = ApiSchemas["SchedulePreviewRequest"];
export type SchedulePreviewResponse = ApiSchemas["SchedulePreviewResponse"];
export type TaskActionResponse = ApiSchemas["TaskActionResponse"];
export type TaskCreate = ApiSchemas["TaskCreate"];
export type TaskEvent = ApiSchemas["TaskEvent"];
export type TaskModifiers = ApiSchemas["TaskModifiers"];
export type TaskStatusBucket = ApiSchemas["TaskStatusBucket"];
export type TaskUpdate = ApiSchemas["TaskUpdate"];
export type TaskWithProjection = ApiSchemas["TaskWithProjection"];
export type User = ApiSchemas["User"];
export type Weekday = ApiSchemas["Weekday"];
export type WidgetSummary = ApiSchemas["WidgetSummary"];
export type WidgetTaskItem = ApiSchemas["WidgetTaskItem"];

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function createMobileApiClient(
  serverUrl: string,
  token: string | null,
): HorologiaClient {
  const baseUrl = `${normalizeServerUrl(serverUrl)}/api/v1`;
  return createHorologiaClient({
    baseUrl,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isApiError(value: unknown): value is ApiError {
  return (
    isRecord(value) &&
    typeof value["error"] === "string" &&
    typeof value["code"] === "string"
  );
}

export class HorologiaApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = "HorologiaApiError";
    this.code = code;
    this.status = status;
  }
}

interface FetchResult<T> {
  data?: T | ApiError;
  error?: unknown;
  response: Response;
}

export function unwrapData<T>(result: FetchResult<T>): T {
  if (result.error !== undefined) {
    if (isApiError(result.error)) {
      throw new HorologiaApiError(
        result.error.error,
        result.error.code,
        result.response.status,
      );
    }
    throw new HorologiaApiError(
      `Request failed (${result.response.status})`,
      "request_failed",
      result.response.status,
    );
  }
  if (isApiError(result.data)) {
    throw new HorologiaApiError(
      result.data.error,
      result.data.code,
      result.response.status,
    );
  }
  if (!result.response.ok || result.data === undefined) {
    throw new HorologiaApiError(
      `Request failed (${result.response.status})`,
      "request_failed",
      result.response.status,
    );
  }
  return result.data;
}

export function unwrapVoid(result: FetchResult<never>): void {
  if (result.error !== undefined) {
    if (isApiError(result.error)) {
      throw new HorologiaApiError(
        result.error.error,
        result.error.code,
        result.response.status,
      );
    }
    throw new HorologiaApiError(
      `Request failed (${result.response.status})`,
      "request_failed",
      result.response.status,
    );
  }
  if (isApiError(result.data)) {
    throw new HorologiaApiError(
      result.data.error,
      result.data.code,
      result.response.status,
    );
  }
  if (!result.response.ok) {
    throw new HorologiaApiError(
      `Request failed (${result.response.status})`,
      "request_failed",
      result.response.status,
    );
  }
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return "Something went wrong. Please try again.";
}

export const queryKeys = {
  household: ["household"] as const,
  users: ["users"] as const,
  areas: ["areas"] as const,
  tasks: ["tasks"] as const,
  awayPeriods: ["away-periods"] as const,
  widget: ["widget"] as const,
  taskEvents: (taskId: string) => ["events", taskId] as const,
  agentStatus: ["agent", "status"] as const,
  agentSessions: ["agent", "sessions"] as const,
  agentSession: (id: string) => ["agent", "sessions", id] as const,
};
