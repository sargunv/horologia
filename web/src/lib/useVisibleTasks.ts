import { useMemo, useState } from "react";

import type { TaskWithProjection } from "./api";
import { useCurrentUser, useTasks } from "./queries";
import { matchesSearch, usePersonPredicate } from "./view";

/**
 * Live tasks after the person filter and the page's search box, plus the
 * search state to hand to `PageHeader`.
 */
export function useVisibleTasks(scope?: (task: TaskWithProjection) => boolean) {
  const query = useTasks();
  const currentUser = useCurrentUser();
  const byPerson = usePersonPredicate(currentUser?.id);
  const [search, setSearch] = useState("");

  const tasks = useMemo(
    () =>
      (query.data ?? []).filter(
        (task) =>
          (scope === undefined || scope(task)) &&
          byPerson(task) &&
          matchesSearch(task, search),
      ),
    [query.data, scope, byPerson, search],
  );

  return { query, tasks, search, setSearch };
}
