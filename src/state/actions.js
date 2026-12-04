// 状態を変更する操作。画面からは必ずここを通して保存・変更する。
//
// 書き込みは「IndexedDB への保存が完了してから画面の状態を更新する」。
// 失敗した場合は状態を変えずに通知し、保存されたように見える状態を作らない。

import { getState, setState } from './store.js';
import { openDatabase, StorageError } from '../data/db.js';
import { createTaskRepository, TaskNotFoundError } from '../data/taskRepository.js';
import { applyPatch, createTask, TaskValidationError, validateTask } from '../domain/task.js';
import { todayKey } from '../domain/dates.js';
import { newId } from '../domain/id.js';

/** @type {ReturnType<typeof createTaskRepository>|null} */
let repo = null;

const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// 起動
// ---------------------------------------------------------------------------

export async function initApp() {
  startDayWatcher();
  try {
    const db = await openDatabase({
      onVersionChange: () => setState({ phase: 'error', error: { kind: 'versionchange', technical: '' } }),
    });
    repo = createTaskRepository(db);
    const stored = await repo.getAll();
    const tasks = stored.filter((t) => validateTask(t).length === 0);
    setState({ phase: 'ready', tasks });
    const invalid = stored.length - tasks.length;
    if (invalid > 0) {
      showToast({ kind: 'error', message: `${invalid}件のデータが不正な形式のため表示していません`, detail: 'データは削除していません。' });
    }
    requestPersistence();
  } catch (error) {
    setState({
      phase: 'error',
      error: { kind: error instanceof StorageError ? error.kind : 'unknown', technical: error?.technical || `${error?.name ?? 'Error'}: ${error?.message ?? ''}` },
    });
  }
}

/** ディスク逼迫時に自動削除されないよう永続化を要求する（file:// では通常許可されない。結果は表示用に保持） */
async function requestPersistence() {
  try {
    const storage = navigator.storage;
    if (!storage?.persisted) return;
    let persisted = await storage.persisted();
    if (!persisted && storage.persist) persisted = await storage.persist();
    setState({ storage: { persisted } });
  } catch {
    // 状態の取得のみ。失敗しても動作に影響しない
  }
}

/** 日付が変わったら「今日」を更新する（0:00 のタイマー＋タブに戻ったとき） */
function startDayWatcher() {
  const check = () => {
    const today = todayKey();
    if (today !== getState().today) setState({ today });
  };
  const scheduleNext = () => {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    setTimeout(() => {
      check();
      scheduleNext();
    }, next.getTime() - now.getTime());
  };
  scheduleNext();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  window.addEventListener('focus', check);
}

// ---------------------------------------------------------------------------
// 通知・モーダル
// ---------------------------------------------------------------------------

let toastSeq = 0;
const MAX_TOASTS = 3;

/**
 * 通知を表示する。key を指定すると同じ key の通知を置き換える（連続登録で積み重ねない）。
 * key がない場合も、同じ内容の通知は 1 つにまとめて回数を表示する（保存失敗が続いたときなど）。
 * @param {{kind?: 'success'|'info'|'error', message: string, detail?: string, action?: {label: string, run: () => void}, key?: string}} toast
 */
export function showToast({ kind = 'success', message, detail, action, key }) {
  const sameContent = (t) => !t.key && !key && !t.action && !action && t.kind === kind && t.message === message && t.detail === detail;
  setState((s) => {
    const previous = s.toasts.find(sameContent);
    const toast = { id: ++toastSeq, kind, message, detail, action, key, count: (previous?.count ?? 0) + 1 };
    let list = s.toasts.filter((t) => !(key ? t.key === key : sameContent(t)));
    list = [...list, toast];
    while (list.length > MAX_TOASTS) {
      const dropIndex = list.findIndex((t) => t.kind !== 'error');
      list = list.filter((_, i) => i !== (dropIndex === -1 ? 0 : dropIndex));
    }
    return { toasts: list };
  });
  return toastSeq;
}

export function dismissToast(id) {
  setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

export function openDetail(taskId) {
  setState({ detailTaskId: taskId });
}

export function closeDetail() {
  setState({ detailTaskId: null });
}

/**
 * 確認ダイアログを表示し、結果（true=実行）を返す。
 * @param {{title: string, message: string, confirmLabel: string, danger?: boolean}} options
 */
export function requestConfirm(options) {
  return new Promise((resolve) => {
    getState().confirm?.resolve(false);
    setState({ confirm: { ...options, resolve } });
  });
}

export function resolveConfirm(result) {
  const current = getState().confirm;
  if (!current) return;
  setState({ confirm: null });
  current.resolve(result);
}

export const isModalOpen = () => {
  const s = getState();
  return !!(s.detailTaskId || s.confirm || s.desktopGuideOpen || s.shortcutsOpen);
};

export function openShortcuts() {
  setState({ shortcutsOpen: true });
}

export function closeShortcuts() {
  setState({ shortcutsOpen: false });
}

export function openDesktopGuide() {
  setState({ desktopGuideOpen: true });
}

export function closeDesktopGuide() {
  setState({ desktopGuideOpen: false });
}

// ---------------------------------------------------------------------------
// タスクの操作
// ---------------------------------------------------------------------------

function reportWriteError(error) {
  if (error instanceof TaskNotFoundError) {
    setState((s) => ({ tasks: s.tasks.filter((t) => t.id !== error.id) }));
    showToast({ kind: 'error', message: 'このタスクは既に削除されています' });
  } else if (error instanceof TaskValidationError) {
    showToast({ kind: 'error', message: '入力内容に問題があるため保存できませんでした', detail: error.errors[0]?.message });
  } else if (error instanceof StorageError && error.kind === 'quota') {
    showToast({ kind: 'error', message: '保存容量が不足しているため保存できませんでした', detail: '変更は反映されていません。' });
  } else {
    showToast({ kind: 'error', message: '保存に失敗しました。変更は反映されていません', detail: error?.technical || undefined });
  }
}

let pendingWrites = 0;

/** 保存中の書き込みがあるか（ページを離れる前の確認に使う） */
export const hasPendingWrites = () => pendingWrites > 0;

/** 書き込み処理を実行し、失敗時は通知して null を返す */
async function runWrite(operation) {
  if (!repo) {
    reportWriteError(new StorageError('write'));
    return null;
  }
  pendingWrites++;
  try {
    return await operation(repo);
  } catch (error) {
    reportWriteError(error);
    return null;
  } finally {
    pendingWrites--;
  }
}

const upsert = (tasks, task) => {
  const index = tasks.findIndex((t) => t.id === task.id);
  if (index === -1) return [...tasks, task];
  if (tasks[index] === task) return tasks;
  const next = tasks.slice();
  next[index] = task;
  return next;
};

/**
 * タスクを追加する。タスク名以外は省略可能（既定: Inbox・優先度 中）。
 * @returns {Promise<object|null>} 保存したタスク（失敗時は null）
 */
export function addTask(input) {
  return runWrite(async (r) => {
    const task = createTask(input, { id: newId(), now: nowIso() });
    await r.add(task);
    setState((s) => ({ tasks: [...s.tasks, task] }));
    return task;
  });
}

/**
 * タスクを部分更新する（DB 上の最新の内容に変更を適用する）。
 * @returns {Promise<object|null>} 更新後のタスク（失敗時は null）
 */
export function updateTask(id, patch) {
  return runWrite(async (r) => {
    const now = nowIso();
    const next = await r.update(id, (current) => applyPatch(current, patch, now));
    setState((s) => ({ tasks: upsert(s.tasks, next) }));
    return next;
  });
}

export function toggleComplete(task) {
  return updateTask(task.id, { status: task.status === 'done' ? 'todo' : 'done' });
}

/** Inbox から「今日やる」: 予定日を今日にして未着手へ */
export async function planForToday(task) {
  const result = await updateTask(task.id, { status: 'todo', scheduledDate: getState().today });
  if (result) showToast({ kind: 'info', message: '今日のタスクに移動しました', detail: `「${result.title}」` });
  return result;
}

/** Inbox から「未着手へ」 */
export async function moveToTodo(task) {
  const result = await updateTask(task.id, { status: 'todo' });
  if (result) showToast({ kind: 'info', message: '未着手に移動しました', detail: `「${result.title}」` });
  return result;
}

/** 削除の確認ダイアログ（既定フォーカスは「キャンセル」） */
export function confirmDelete(task) {
  return requestConfirm({
    title: 'タスクを削除しますか？',
    message: `「${task.title}」を削除します。この操作は取り消せません。`,
    confirmLabel: '削除する',
    danger: true,
  });
}

/** 削除する（確認は呼び出し側で行う） */
export function deleteTask(task) {
  return runWrite(async (r) => {
    await r.remove(task.id);
    setState((s) => ({
      tasks: s.tasks.filter((t) => t.id !== task.id),
      detailTaskId: s.detailTaskId === task.id ? null : s.detailTaskId,
    }));
    showToast({ kind: 'success', message: 'タスクを削除しました', detail: `「${task.title}」` });
    return true;
  });
}
