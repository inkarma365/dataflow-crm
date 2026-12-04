"use client";

import type { TodoJob, TodoTask } from "@/domain/priority";
import type { RowProps } from "./row-drag";
import { TodoRowJob } from "./todo-row-job";
import { TodoRowTask } from "./todo-row-task";

export const LIST = "divide-y overflow-hidden rounded-xl border bg-card shadow-xs";

/** A home row of either kind. */
export function TodoRow({ waiting, ...props }: RowProps & { waiting?: boolean }) {
  return props.item.kind === "job" ? (
    <TodoRowJob {...(props as RowProps<TodoJob>)} waiting={waiting} />
  ) : (
    <TodoRowTask {...(props as RowProps<TodoTask>)} />
  );
}
