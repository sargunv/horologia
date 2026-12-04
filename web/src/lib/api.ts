import { createHorologiaClient, type ApiSchemas } from "@horologia/api-client";

export const api = createHorologiaClient({
  baseUrl: "/api/v1",
  credentials: "include",
});

export type ActiveAgentRun = ApiSchemas["ActiveAgentRun"];
export type ActiveToolCall = ApiSchemas["ActiveToolCall"];
export type ActiveToolStatus = ApiSchemas["ActiveToolStatus"];
export type AgentAutonomy = ApiSchemas["AgentAutonomy"];
export type AgentMessage = ApiSchemas["AgentMessage"];
export type AgentMessagePart = ApiSchemas["AgentMessagePart"];
export type AgentModelsResponse = ApiSchemas["AgentModelsResponse"];
export type AgentProposal = ApiSchemas["AgentProposal"];
export type AgentProposalStatus = ApiSchemas["AgentProposalStatus"];
export type AgentSessionDetail = ApiSchemas["AgentSessionDetail"];
export type AgentSessionSummary = ApiSchemas["AgentSessionSummary"];
export type AgentStatus = ApiSchemas["AgentStatus"];
export type AgentToolCallRecord = ApiSchemas["AgentToolCallRecord"];
export type ApiError = ApiSchemas["ApiError"];
export type ApiToken = ApiSchemas["ApiToken"];
export type Area = ApiSchemas["Area"];
export type AreaSummary = ApiSchemas["AreaSummary"];
export type AuthStatus = ApiSchemas["AuthStatus"];
export type AwayBehavior = ApiSchemas["AwayBehavior"];
export type AwayPeriod = ApiSchemas["AwayPeriod"];
export type CalendarDuration = ApiSchemas["CalendarDuration"];
export type CalendarPattern = ApiSchemas["CalendarPattern"];
export type CreatedApiToken = ApiSchemas["CreatedApiToken"];
export type DayOfMonth = ApiSchemas["DayOfMonth"];
export type DurationUnit = ApiSchemas["DurationUnit"];
export type HouseholdSettings = ApiSchemas["HouseholdSettings"];
export type MissPolicy = ApiSchemas["MissPolicy"];
export type MonthDay = ApiSchemas["MonthDay"];
export type NthWeekday = ApiSchemas["NthWeekday"];
export type Ownership = ApiSchemas["Ownership"];
export type PreferredDays = ApiSchemas["PreferredDays"];
export type PreviewOccurrence = ApiSchemas["PreviewOccurrence"];
export type RuleExecutionRecord = ApiSchemas["RuleExecutionRecord"];
export type RuleMode = ApiSchemas["RuleMode"];
export type RuleRevision = ApiSchemas["RuleRevision"];
export type RuleScript = ApiSchemas["RuleScript"];
export type RuleSimulateResponse = ApiSchemas["RuleSimulateResponse"];
export type Schedule = ApiSchemas["Schedule"];
export type SchedulePreviewRequest = ApiSchemas["SchedulePreviewRequest"];
export type SchedulePreviewResponse = ApiSchemas["SchedulePreviewResponse"];
export type SeasonWindow = ApiSchemas["SeasonWindow"];
export type SimulateTriggerKind = ApiSchemas["SimulateTriggerKind"];
export type SnapMode = ApiSchemas["SnapMode"];
export type TaskActionResponse = ApiSchemas["TaskActionResponse"];
export type TaskCreate = ApiSchemas["TaskCreate"];
export type TaskEvent = ApiSchemas["TaskEvent"];
export type TaskEventKind = ApiSchemas["TaskEventKind"];
export type TaskModifiers = ApiSchemas["TaskModifiers"];
export type TaskStatusBucket = ApiSchemas["TaskStatusBucket"];
export type TaskUpdate = ApiSchemas["TaskUpdate"];
export type TaskWithProjection = ApiSchemas["TaskWithProjection"];
export type User = ApiSchemas["User"];
export type Weekday = ApiSchemas["Weekday"];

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
  authStatus: ["auth", "status"] as const,
  household: ["household"] as const,
  users: ["users"] as const,
  areas: ["areas"] as const,
  tasks: (params?: { includePaused?: boolean; includeArchived?: boolean }) =>
    ["tasks", params ?? {}] as const,
  events: (params?: { taskId?: string; userId?: string; limit?: number }) =>
    ["events", params ?? {}] as const,
  awayPeriods: ["away-periods"] as const,
  rules: ["rules"] as const,
  ruleRevisions: (ruleId: string) => ["rules", ruleId, "revisions"] as const,
  ruleRuns: (ruleId: string) => ["rules", ruleId, "runs"] as const,
  tokens: ["tokens"] as const,
  agentStatus: ["agent", "status"] as const,
  agentModels: ["agent", "models"] as const,
  agentSessions: ["agent", "sessions"] as const,
  agentSession: (id: string) => ["agent", "sessions", id] as const,
};
