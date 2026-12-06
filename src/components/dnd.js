// タスクのドラッグ＆ドロップ（HTML のドラッグ＆ドロップ API）
// - 受け入れるのはこのアプリのタスクだけ（ファイルや文字列のドロップは受け付けない）
// - text/plain は設定しない（入力欄にドロップされて文字が入るのを防ぐ）

export const DRAG_TYPE = 'application/x-quicktask-task';

let current = null;

export function beginTaskDrag(e, task, source) {
  current = { id: task.id, source };
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData(DRAG_TYPE, task.id);
}

export function endTaskDrag() {
  current = null;
}

/** ドラッグを始めた場所（'kanban' | 'calendar' | 'today' など）。ドラッグ中でなければ null */
export const draggedSource = () => current?.source ?? null;

export function draggedTaskId(e) {
  return e.dataTransfer?.getData(DRAG_TYPE) || current?.id || null;
}

/** dragover / drop で、このアプリのタスクがドラッグされているか */
export function isTaskDrag(e) {
  return !!current && !!e.dataTransfer && [...e.dataTransfer.types].includes(DRAG_TYPE);
}
