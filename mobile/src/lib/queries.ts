import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { useCallback } from "react";

import {
  queryKeys,
  unwrapData,
  unwrapVoid,
  type SchedulePreviewRequest,
  type TaskCreate,
  type TaskUpdate,
} from "./api";
import { useAuth } from "./auth";
import { syncDueWidget } from "./widget";

export function useTasks(enabled = true) {
  const { client, token } = useAuth();
  return useQuery({
    queryKey: queryKeys.tasks,
    queryFn: async () =>
      unwrapData(
        await client.GET("/tasks", {
          params: { query: { includePaused: true, includeArchived: false } },
        }),
      ),
    enabled: enabled && Boolean(token),
    refetchInterval: 60_000,
  });
}

export function useAreas(enabled = true) {
  const { client, token } = useAuth();
  return useQuery({
    queryKey: queryKeys.areas,
    queryFn: async () => unwrapData(await client.GET("/areas")),
    enabled: enabled && Boolean(token),
  });
}

export function useUsers(enabled = true) {
  const { client, token } = useAuth();
  return useQuery({
    queryKey: queryKeys.users,
    queryFn: async () => unwrapData(await client.GET("/users")),
    enabled: enabled && Boolean(token),
  });
}

export function useHousehold(enabled = true) {
  const { client, token } = useAuth();
  return useQuery({
    queryKey: queryKeys.household,
    queryFn: async () => unwrapData(await client.GET("/household")),
    enabled: enabled && Boolean(token),
    staleTime: 5 * 60_000,
  });
}

export function useAwayPeriods(enabled = true) {
  const { client, token } = useAuth();
  return useQuery({
    queryKey: queryKeys.awayPeriods,
    queryFn: async () => unwrapData(await client.GET("/away-periods")),
    enabled: enabled && Boolean(token),
  });
}

export function useWidgetSummary(enabled = true) {
  const { client, token } = useAuth();
  return useQuery({
    queryKey: queryKeys.widget,
    queryFn: async () => {
      const summary = unwrapData(
        await client.GET("/widget", {
          params: { query: { scope: "household", limit: 8 } },
        }),
      );
      syncDueWidget(summary);
      return summary;
    },
    enabled: enabled && Boolean(token),
    refetchInterval: 120_000,
  });
}

export function useTaskEvents(taskId: string | undefined) {
  const { client, token } = useAuth();
  return useQuery({
    queryKey: queryKeys.taskEvents(taskId ?? ""),
    queryFn: async () => {
      if (!taskId) return [];
      return unwrapData(
        await client.GET("/events", {
          params: { query: { taskId, limit: 10 } },
        }),
      );
    },
    enabled: Boolean(token) && Boolean(taskId),
  });
}

export function useAgentStatus(enabled = true) {
  const { client, token } = useAuth();
  return useQuery({
    queryKey: queryKeys.agentStatus,
    queryFn: async () => unwrapData(await client.GET("/agent/status")),
    enabled: enabled && Boolean(token),
    staleTime: 60_000,
  });
}

export function useAgentSessions(enabled = true) {
  const { client, token } = useAuth();
  return useQuery({
    queryKey: queryKeys.agentSessions,
    queryFn: async () => unwrapData(await client.GET("/agent/sessions")),
    enabled: enabled && Boolean(token),
  });
}

export function useAgentSession(sessionId: string | null, enabled = true) {
  const { client, token } = useAuth();
  return useQuery({
    queryKey: queryKeys.agentSession(sessionId ?? "__none__"),
    queryFn: async () => {
      if (!sessionId) throw new Error("No session selected");
      return unwrapData(
        await client.GET("/agent/sessions/{id}", {
          params: { path: { id: sessionId } },
        }),
      );
    },
    enabled: enabled && Boolean(token) && sessionId !== null,
    refetchInterval: (query) => (query.state.data?.running ? 1500 : false),
  });
}

export function useRefreshAll() {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.tasks }),
      queryClient.invalidateQueries({ queryKey: queryKeys.areas }),
      queryClient.invalidateQueries({ queryKey: queryKeys.awayPeriods }),
      queryClient.invalidateQueries({ queryKey: queryKeys.widget }),
    ]);
  }, [queryClient]);
}

export function useCompleteTask() {
  const { client } = useAuth();
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: async (taskId: string) =>
      unwrapData(
        await client.POST("/tasks/{id}/complete", {
          params: { path: { id: taskId } },
          body: {},
        }),
      ),
    onSuccess: () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      void refreshAll();
    },
  });
}

export function useSkipTask() {
  const { client } = useAuth();
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: async (taskId: string) =>
      unwrapData(
        await client.POST("/tasks/{id}/skip", {
          params: { path: { id: taskId } },
          body: {},
        }),
      ),
    onSuccess: () => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      void refreshAll();
    },
  });
}

export function useSnoozeTask() {
  const { client } = useAuth();
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: async ({ taskId, until }: { taskId: string; until: string }) =>
      unwrapData(
        await client.POST("/tasks/{id}/snooze", {
          params: { path: { id: taskId } },
          body: { until },
        }),
      ),
    onSuccess: () => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      void refreshAll();
    },
  });
}

export function useUndoTaskEvent() {
  const { client } = useAuth();
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: async ({
      taskId,
      eventId,
    }: {
      taskId: string;
      eventId: string;
    }) =>
      unwrapData(
        await client.POST("/tasks/{id}/undo", {
          params: { path: { id: taskId } },
          body: { eventId },
        }),
      ),
    onSuccess: () => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      void refreshAll();
    },
  });
}

export function useCreateTask() {
  const { client } = useAuth();
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: async (body: TaskCreate) =>
      unwrapData(await client.POST("/tasks", { body })),
    onSuccess: () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      void refreshAll();
    },
  });
}

export function useUpdateTask() {
  const { client } = useAuth();
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: async ({
      taskId,
      body,
    }: {
      taskId: string;
      body: TaskUpdate;
    }) =>
      unwrapData(
        await client.PATCH("/tasks/{id}", {
          params: { path: { id: taskId } },
          body,
        }),
      ),
    onSuccess: () => {
      void refreshAll();
    },
  });
}

export function usePreviewSchedule() {
  const { client } = useAuth();
  return useMutation({
    mutationFn: async (body: SchedulePreviewRequest) =>
      unwrapData(await client.POST("/schedules/preview", { body })),
  });
}

export function useCreateAwayPeriod() {
  const { client } = useAuth();
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: async (body: {
      label: string;
      startDate: string;
      endDate: string;
    }) => unwrapData(await client.POST("/away-periods", { body })),
    onSuccess: () => {
      void refreshAll();
    },
  });
}

export function useDeleteAwayPeriod() {
  const { client } = useAuth();
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: async (id: string) =>
      unwrapVoid(
        await client.DELETE("/away-periods/{id}", {
          params: { path: { id } },
        }),
      ),
    onSuccess: () => {
      void refreshAll();
    },
  });
}

export function useCreateAgentSession() {
  const { client } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (title?: string) =>
      unwrapData(
        await client.POST("/agent/sessions", {
          body: title ? { title } : {},
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions });
    },
  });
}

export function useSendAgentMessage() {
  const { client } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      sessionId,
      content,
    }: {
      sessionId: string;
      content: string;
    }) =>
      unwrapData(
        await client.POST("/agent/sessions/{id}/messages", {
          params: { path: { id: sessionId } },
          body: { content },
        }),
      ),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.agentSession(vars.sessionId),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions });
    },
  });
}

export function useCancelAgentRun() {
  const { client } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sessionId: string) =>
      unwrapData(
        await client.POST("/agent/sessions/{id}/cancel", {
          params: { path: { id: sessionId } },
        }),
      ),
    onSuccess: (_data, sessionId) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.agentSession(sessionId),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions });
    },
  });
}

export function useApproveProposal() {
  const { client } = useAuth();
  const queryClient = useQueryClient();
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: async ({
      proposalId,
    }: {
      proposalId: string;
      sessionId: string;
    }) =>
      unwrapData(
        await client.POST("/agent/proposals/{id}/approve", {
          params: { path: { id: proposalId } },
        }),
      ),
    onSuccess: (_data, vars) => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.agentSession(vars.sessionId),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions });
      void refreshAll();
    },
  });
}

export function useDismissProposal() {
  const { client } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      proposalId,
    }: {
      proposalId: string;
      sessionId: string;
    }) =>
      unwrapData(
        await client.POST("/agent/proposals/{id}/dismiss", {
          params: { path: { id: proposalId } },
        }),
      ),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.agentSession(vars.sessionId),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions });
    },
  });
}
