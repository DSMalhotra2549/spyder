// P105: several tasks in one block. The block keeps one answer; its tasks are joined by ` + ` so every place that
// shows an answer reads "Email + Call" as it is, and the answer box and the block log split it back into tasks.
export const TASK_SEP = ' + ';

export function splitTasks(answer: string): string[] {
  return answer.split(TASK_SEP).map((t) => t.trim()).filter(Boolean);
}

export function joinTasks(tasks: string[]): string {
  return tasks.map((t) => t.trim()).filter(Boolean).join(TASK_SEP);
}
