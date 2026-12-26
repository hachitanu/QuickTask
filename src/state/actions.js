// 状態を変更する操作。画面からは必ずここを通して保存・変更する。
//
// 書き込みは「IndexedDB への保存が完了してから画面の状態を更新する」。
// 失敗した場合は状態を変えずに通知し、保存されたように見える状態を作らない。
// 保存したら他のタブ・ウィンドウに知らせ、受け取った側は DB から読み直す（data/sync.js）。

/* global __APP_VERSION__ */

import { getState, setState } from './store.js';
import { openDatabase, StorageError } from '../data/db.js';
import { createTaskRepository, TaskNotFoundError } from '../data/taskRepository.js';
import { createMetaRepository } from '../data/metaRepository.js';
import { createSync } from '../data/sync.js';
import { FileSaveError, saveTextFile } from '../data/files.js';
import { applyPatch, createTask, normalizeColorLabels, TaskValidationError, validateTask } from '../domain/task.js';
import { backupFileName, createBackup, sameTask, serializeBackup } from '../domain/backup.js';
import { isValidTodayOrder } from '../domain/selectors.js';
import { todayKey } from '../domain/dates.js';
import { newId } from '../domain/id.js';

/** @type {ReturnType<typeof createTaskRepository>|null} */
let repo = null;
/** @type {ReturnType<typeof createMetaRepository>|null} */
let metaRepo = null;
/** @type {ReturnType<typeof createSync>} */
let sync = { available: false, post() {}, close() {} };

const isValid = (task) => validateTask(task).length === 0;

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
    metaRepo = createMetaRepository(db);
    const [stored, meta] = await Promise.all([repo.getAll(), readMeta().catch(() => null)]);
    const tasks = stored.filter(isValid);
    const invalid = stored.length - tasks.length;
    setState((s) => ({
      phase: 'ready',
      tasks,
      storage: { ...s.storage, invalidCount: invalid },
      ...(meta ?? {}),
    }));
    if (invalid > 0) {
      showToast({ kind: 'error', message: `${invalid}件のデータが不正な形式のため表示していません`, detail: 'データは削除していません。' });
    }
    startSync();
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
    setState((s) => ({ storage: { ...s.storage, persisted } }));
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
 * 追加した直後のタスクの期限・色などを決める画面を開く（決定 Q14）。タスクは保存済みなので、何も選ばずに閉じてもよい。
 * @returns {Promise<'done'|'detail'>} 閉じたときに解決する。'detail' は「詳しく入力」で詳細画面へ移った場合
 */
export function openSetup(taskId) {
  return new Promise((resolve) => {
    getState().setup?.resolve('done');
    // 前のタスクの「追加しました」が、次のタスクの設定画面に残らないようにする
    setState((s) => ({ setup: { taskId, resolve }, toasts: s.toasts.filter((t) => t.key !== 'quick-add') }));
  });
}

export function closeSetup(result = 'done') {
  const current = getState().setup;
  if (!current) return;
  setState(result === 'detail' ? { setup: null, detailTaskId: current.taskId } : { setup: null });
  current.resolve(result);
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
  return !!(s.detailTaskId || s.setup || s.confirm || s.desktopGuideOpen || s.shortcutsOpen || s.dataManagerOpen || s.colorLabelsOpen);
};

export function openColorLabels() {
  setState({ colorLabelsOpen: true });
}

export function closeColorLabels() {
  setState({ colorLabelsOpen: false });
}

export function openDataManager() {
  setState({ dataManagerOpen: true });
}

export function closeDataManager() {
  setState({ dataManagerOpen: false });
}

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
    showToast({
      kind: 'error',
      message: '保存容量が不足しているため保存できませんでした',
      detail: '変更は反映されていません。不要なタスクを削除して空きを作ってください（削除の前にデータ管理からのエクスポートをおすすめします）。',
    });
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
    setState((s) => ({ tasks: upsert(s.tasks, task) }));
    sync.post({ type: 'tasks', ids: [task.id] });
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
    sync.post({ type: 'tasks', ids: [id] });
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
    sync.post({ type: 'tasks', ids: [task.id] });
    showToast({ kind: 'success', message: 'タスクを削除しました', detail: `「${task.title}」` });
    return true;
  });
}

// ---------------------------------------------------------------------------
// 複数タブ・ウィンドウの同期（TECHNICAL_DESIGN §5.3）
// ---------------------------------------------------------------------------

/** 他のタブからの変更を、届いた順に 1 つずつ反映する */
let syncQueue = Promise.resolve();
const enqueueSync = (job) => {
  syncQueue = syncQueue.then(job).catch(() => {
    // 読み直しに失敗しても、次にタブへ戻ったときの読み直しで揃う
  });
  return syncQueue;
};

function startSync() {
  sync = createSync((message) => {
    if (message.type === 'tasks') enqueueSync(() => reloadTasks(message.ids));
    else if (message.type === 'reset') enqueueSync(reloadAllTasks);
    else if (message.type === 'meta') enqueueSync(reloadMeta);
  });
  // 念のため、タブに戻ったときにも DB と見比べる（通知を受け取れなかった場合の備え。変化がなければ何もしない）
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && getState().phase === 'ready') {
      enqueueSync(reloadAllTasks);
      enqueueSync(reloadMeta);
    }
  });
}

/**
 * 読み直した内容を画面の状態に反映する。内容が同じタスクは元のオブジェクトを使い、再描画を最小限にする。
 * 開いている詳細のタスクが削除されていたら、詳細を閉じて知らせる。
 */
function applyTasks(update) {
  let closedDetail = false;
  setState((s) => {
    const tasks = update(s.tasks);
    if (tasks === s.tasks) return null;
    const patch = { tasks };
    if (s.detailTaskId && !tasks.some((t) => t.id === s.detailTaskId)) {
      patch.detailTaskId = null;
      closedDetail = true;
    }
    return patch;
  });
  if (closedDetail) showToast({ kind: 'info', message: '開いていたタスクは、別のタブ・ウィンドウで削除されました' });
}

/** 指定したタスクを DB から読み直す（不正な形式・削除済みのものは表示から外す） */
async function reloadTasks(ids) {
  if (!repo) return;
  const records = await repo.getMany(ids);
  applyTasks((current) => {
    let tasks = current;
    ids.forEach((id, i) => {
      const record = records[i];
      const existing = tasks.find((t) => t.id === id);
      if (record && isValid(record)) {
        if (!existing || !sameTask(existing, record)) tasks = upsert(tasks, record);
      } else if (existing) {
        tasks = tasks.filter((t) => t.id !== id);
      }
    });
    return tasks;
  });
}

/** すべてのタスクを DB から読み直す（インポート後・タブに戻ったとき） */
async function reloadAllTasks() {
  if (!repo) return;
  const stored = await repo.getAll();
  const valid = [];
  let invalid = 0;
  applyTasks((current) => {
    const byId = new Map(current.map((t) => [t.id, t]));
    let changed = false;
    for (const record of stored) {
      const existing = byId.get(record.id);
      if (existing && sameTask(existing, record)) valid.push(existing);
      else if (isValid(record)) {
        valid.push(record);
        changed = true;
      } else invalid++;
    }
    return changed || valid.length !== current.length ? valid : current;
  });
  if (invalid !== getState().storage.invalidCount) setState((s) => ({ storage: { ...s.storage, invalidCount: invalid } }));
}

/** meta ストアの記録・設定を読み、画面の状態の形にする（不正な値は既定値として扱う） */
async function readMeta() {
  const [lastExportAt, colorLabels, todayOrder] = await Promise.all([
    metaRepo.get('lastExportAt'),
    metaRepo.get('colorLabels'),
    metaRepo.get('todayOrder'),
  ]);
  return {
    backup: { lastExportAt: typeof lastExportAt === 'string' ? lastExportAt : null },
    colorLabels: normalizeColorLabels(colorLabels),
    todayOrder: isValidTodayOrder(todayOrder) ? { date: todayOrder.date, ids: [...todayOrder.ids] } : null,
  };
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function reloadMeta() {
  if (!metaRepo) return;
  const meta = await readMeta();
  const s = getState();
  const patch = {};
  if (meta.backup.lastExportAt !== s.backup.lastExportAt) patch.backup = meta.backup;
  if (!sameJson(meta.colorLabels, s.colorLabels)) patch.colorLabels = meta.colorLabels;
  if (!sameJson(meta.todayOrder, s.todayOrder)) patch.todayOrder = meta.todayOrder;
  if (Object.keys(patch).length) setState(patch);
}

// ---------------------------------------------------------------------------
// 色の名前・今日のやる順（meta ストア。保存してから画面に反映し、ほかのタブにも知らせる）
// ---------------------------------------------------------------------------

/** meta ストアへの書き込み。失敗時は通知して false */
async function writeMeta(key, value) {
  if (!metaRepo) {
    reportWriteError(new StorageError('write'));
    return false;
  }
  pendingWrites++;
  try {
    await metaRepo.set(key, value);
    return true;
  } catch (error) {
    reportWriteError(error);
    return false;
  } finally {
    pendingWrites--;
  }
}

/**
 * 色の名前を保存する（全タスク共通）。
 * @param {Record<string, string>} input 色ごとの名前（空欄は名前なし）
 * @returns {Promise<boolean>}
 */
export async function saveColorLabels(input) {
  const labels = normalizeColorLabels(input);
  if (!(await writeMeta('colorLabels', labels))) return false;
  setState({ colorLabels: labels });
  sync.post({ type: 'meta' });
  return true;
}

/**
 * 今日のやる順を保存する（その日だけ有効。決定 Q13）。ids: 今日のタスクの ID を並べたもの
 * @returns {Promise<boolean>}
 */
export async function saveTodayOrder(ids) {
  const order = { date: getState().today, ids: [...ids] };
  if (!isValidTodayOrder(order)) return false;
  if (!(await writeMeta('todayOrder', order))) return false;
  setState({ todayOrder: order });
  sync.post({ type: 'meta' });
  return true;
}

/** 今日のやる順をやめて、自動の並びに戻す */
export async function resetTodayOrder() {
  if (!(await writeMeta('todayOrder', null))) return false;
  setState({ todayOrder: null });
  sync.post({ type: 'meta' });
  return true;
}

// ---------------------------------------------------------------------------
// バックアップ（エクスポート・インポート）
// ---------------------------------------------------------------------------

/**
 * 全タスクを JSON ファイルにエクスポートし、最終バックアップ日時を記録する（FR-BK-01, FR-BK-10）。
 * 保存先を選ぶ画面で保存し、書き込みを確認できたときだけ「保存した」とみなす（決定 Q9）。
 * 画面が使えない環境ではダウンロードで保存する（保存されたかは分からない）。
 * 画面の状態ではなく DB から読み直して書き出す（他のタブの変更も含めるため）。
 * 不正な形式で表示していないデータは含めない（含めるとそのファイルを取り込めなくなるため）。
 * @param {{suffix?: string, quiet?: boolean}} [options] suffix: ファイル名の末尾 / quiet: 成功の通知を出さない
 * @returns {Promise<{status: 'saved'|'downloaded', fileName: string, count: number, skipped: number, fallbackReason?: string} | {status: 'cancelled'} | null>}
 *   失敗時は null（通知済み）。キャンセルされた場合は何も記録しない
 */
export async function exportBackup({ suffix = '', quiet = false } = {}) {
  if (!repo) {
    showToast({ kind: 'error', message: 'エクスポートに失敗しました', detail: 'データベースに接続していません。' });
    return null;
  }
  let built = null;
  const buildText = async () => {
    const [stored, colorLabels] = await Promise.all([repo.getAll(), metaRepo.get('colorLabels')]);
    const tasks = stored.filter(isValid);
    const backup = createBackup(tasks, { appVersion: __APP_VERSION__, now: nowIso(), colorLabels });
    built = { count: tasks.length, skipped: stored.length - tasks.length, exportedAt: backup.exportedAt };
    return serializeBackup(backup);
  };

  let saved;
  try {
    saved = await saveTextFile(buildText, backupFileName(new Date(), suffix));
  } catch (error) {
    showToast({
      kind: 'error',
      message: 'エクスポートに失敗しました',
      detail: `${error instanceof FileSaveError ? `${error.message}。` : ''}最終バックアップは更新していません。${error?.technical ? `（${error.technical}）` : ''}`,
    });
    return null;
  }
  if (saved.status === 'cancelled') return saved;
  const result = { ...saved, ...built };

  // 最終バックアップ日時の記録（失敗してもファイルの保存自体は済んでいる）
  try {
    await metaRepo.set('lastExportAt', result.exportedAt);
    setState({ backup: { lastExportAt: result.exportedAt } });
    sync.post({ type: 'meta' });
  } catch {
    showToast({ kind: 'error', message: '最終バックアップ日時を記録できませんでした', detail: 'ファイルの保存は完了しています。' });
  }
  if (!quiet) {
    const where =
      result.status === 'saved'
        ? `${result.fileName} に保存しました。`
        : `${result.fileName} をダウンロードしました（${result.fallbackReason === 'blocked' ? '保存先を選ぶ画面が使えないため' : 'この環境では保存先を選べないため'}）。保存されたかは Edge のダウンロード一覧で確認してください。`;
    const skippedNote = result.skipped > 0 ? ` 不正な形式のため表示していない ${result.skipped}件は含めていません。` : '';
    showToast({ kind: 'success', message: `エクスポートしました（${result.count}件）`, detail: `${where}${skippedNote}` });
  }
  return result;
}

/**
 * バックアップを取り込む（FR-BK-06〜09）。1 トランザクションで行い、失敗した場合は何も変更しない。
 * 上書きで backupFirst が true の場合は、先に現在のデータをエクスポートする（失敗したら取り込まない）。
 * @param {{mode: 'merge'|'replace', tasks: object[], colorLabels?: object|null, backupFirst?: boolean}} options
 *   tasks・colorLabels は parseBackup で検証済みのもの（colorLabels はファイルにない場合 null）
 * @returns {Promise<object|null>} 取り込み結果（失敗時は null。通知済み）
 */
export async function importBackup({ mode, tasks, colorLabels = null, backupFirst = false }) {
  if (!repo) {
    showToast({ kind: 'error', message: '取り込みに失敗しました', detail: 'データベースに接続していません。' });
    return null;
  }
  let before = null;
  if (mode === 'replace' && backupFirst) {
    // 上書き前のバックアップ。保存を確認できてから置き換える（決定 Q9）
    before = await exportBackup({ suffix: '-before-import', quiet: true });
    if (!before) {
      showToast({ kind: 'error', message: '上書き前のバックアップに失敗したため、取り込みを中止しました', detail: 'データは変更していません。' });
      return null;
    }
    if (before.status === 'cancelled') {
      showToast({
        kind: 'info',
        message: '上書き前のバックアップを保存しなかったため、取り込みを中止しました',
        detail: 'データは変更していません。保存せずに上書きする場合は「実行前に現在のデータを保存する」のチェックを外してください。',
      });
      return null;
    }
    if (before.status === 'downloaded') {
      // ダウンロードでは保存されたかが分からないため、利用者に確かめてもらう
      const confirmed = await requestConfirm({
        title: '上書き前のバックアップを確認してください',
        message: `現在のデータを ${before.fileName} としてダウンロードしました。Edge のダウンロード一覧で保存が完了したことを確認してから「上書きする」を押してください。確認できない場合は「キャンセル」を押してください（データは変更しません）。`,
        confirmLabel: '上書きする',
        danger: true,
      });
      if (!confirmed) {
        showToast({ kind: 'info', message: '取り込みを中止しました', detail: 'データは変更していません。' });
        return null;
      }
    }
  }

  pendingWrites++;
  let result;
  try {
    result = await repo.importTasks(mode, tasks, colorLabels);
  } catch (error) {
    const quota = error instanceof StorageError && error.kind === 'quota';
    showToast({
      kind: 'error',
      message: quota ? '保存容量が不足しているため取り込めませんでした' : '取り込みに失敗しました',
      detail: `データは変更していません。${quota ? '' : error?.technical ?? ''}`.trim(),
    });
    return null;
  } finally {
    pendingWrites--;
  }

  setState({ colorLabels: result.colorLabels });
  sync.post({ type: 'reset' });
  sync.post({ type: 'meta' });
  try {
    await reloadAllTasks();
  } catch {
    showToast({ kind: 'error', message: '取り込みは完了しましたが、表示を更新できませんでした', detail: 'ページを再読み込みしてください。' });
  }

  if (mode === 'replace') {
    showToast({
      kind: 'success',
      message: `${result.total}件のタスクに置き換えました`,
      detail: before
        ? before.status === 'saved'
          ? `上書き前のデータは ${before.fileName} に保存しました（保存を確認済み）。`
          : `上書き前のデータは ${before.fileName} としてダウンロードしました。`
        : undefined,
    });
  } else if (result.added + result.updated === 0) {
    showToast({ kind: 'info', message: '取り込む変更はありませんでした', detail: `${result.unchanged}件はすべて変更なしです。` });
  } else {
    showToast({ kind: 'success', message: `${result.added + result.updated}件を取り込みました（新規 ${result.added}・更新 ${result.updated}）` });
  }
  return { ...result, before };
}
