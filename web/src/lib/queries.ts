import { useQuery } from "@tanstack/react-query";

import { api, queryKeys, unwrapData } from "./api";

export function useAuthStatus() {
  return useQuery({
    queryKey: queryKeys.authStatus,
    queryFn: async () => unwrapData(await api.GET("/auth/status")),
    staleTime: 60_000,
    retry: false,
  });
}

/** The signed-in user, once auth status has loaded. */
export function useCurrentUser() {
  return useAuthStatus().data?.user ?? null;
}

/** Every live (non-archived) task, including paused ones. */
export function useTasks() {
  return useQuery({
    queryKey: queryKeys.tasks({ includePaused: true }),
    queryFn: async () =>
      unwrapData(
        await api.GET("/tasks", {
          params: { query: { includePaused: true, includeArchived: false } },
        }),
      ),
    refetchInterval: 60_000,
  });
}

/** Live and archived tasks, for done logs and history filters. */
export function useAllTasksWithArchived(enabled = true) {
  return useQuery({
    queryKey: queryKeys.tasks({ includePaused: true, includeArchived: true }),
    queryFn: async () =>
      unwrapData(
        await api.GET("/tasks", {
          params: { query: { includePaused: true, includeArchived: true } },
        }),
      ),
    enabled,
  });
}

export function useAreas() {
  return useQuery({
    queryKey: queryKeys.areas,
    queryFn: async () => unwrapData(await api.GET("/areas")),
  });
}

export function useUsers() {
  return useQuery({
    queryKey: queryKeys.users,
    queryFn: async () => unwrapData(await api.GET("/users")),
  });
}

export function useHousehold(enabled = true) {
  return useQuery({
    queryKey: queryKeys.household,
    queryFn: async () => unwrapData(await api.GET("/household")),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useAwayPeriods(enabled = true) {
  return useQuery({
    queryKey: queryKeys.awayPeriods,
    queryFn: async () => unwrapData(await api.GET("/away-periods")),
    enabled,
    staleTime: 2 * 60_000,
  });
}

export function useTaskEvents(taskId: string | undefined, limit = 8) {
  return useQuery({
    queryKey: queryKeys.events({ taskId, limit }),
    queryFn: async () =>
      unwrapData(
        await api.GET("/events", {
          params: { query: { taskId, limit } },
        }),
      ),
    enabled: taskId !== undefined,
  });
}

export function useAgentStatus(enabled = true) {
  return useQuery({
    queryKey: queryKeys.agentStatus,
    queryFn: async () => unwrapData(await api.GET("/agent/status")),
    enabled,
    staleTime: 60_000,
  });
}

export function useAgentModels(enabled = true) {
  return useQuery({
    queryKey: queryKeys.agentModels,
    queryFn: async () => unwrapData(await api.GET("/agent/models")),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useAgentSessions(enabled = true) {
  return useQuery({
    queryKey: queryKeys.agentSessions,
    queryFn: async () => unwrapData(await api.GET("/agent/sessions")),
    enabled,
  });
}

export function useAgentSession(sessionId: string | null, enabled = true) {
  return useQuery({
    queryKey: queryKeys.agentSession(sessionId ?? "__none__"),
    queryFn: async () => {
      if (!sessionId) throw new Error("No session selected");
      return unwrapData(
        await api.GET("/agent/sessions/{id}", {
          params: { path: { id: sessionId } },
        }),
      );
    },
    enabled: enabled && sessionId !== null,
  });
}
