// 画面ごとの表示データ（カンバン・今日／今週・カレンダー）。判定・並び順は selectors.js のルールを使う。

import { addDays, endOfWeek, formatShortDate, isoToDateKey, startOfWeek } from './dates.js';
import { baseDate, classify, compareCompletedDesc, compareNewestFirst, compareOpenTasks, isOverdue } from './selectors.js';

const pushTo = (map, key, value) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

// ---------------------------------------------------------------------------
// カンバン
// ---------------------------------------------------------------------------

export const KANBAN_COLUMNS = ['inbox', 'todo', 'doing', 'waiting', 'done'];
/** 完了列に既定で表示する期間（今日を含む日数） */
export const DONE_RECENT_DAYS = 14;

/**
 * カンバンの列。Inbox は新しい順、未着手・進行中・確認待ちは 期限超過 → 優先度 → 基準日 → 作成日時、完了は完了日時の新しい順。
 * 完了列は既定で直近 14 日に完了したものだけ（showAllDone で全件）。
 */
export function selectKanban(tasks, today, { showAllDone = false } = {}) {
  const columns = { inbox: [], todo: [], doing: [], waiting: [], done: [] };
  for (const task of tasks) columns[task.status]?.push(task);
  const cmp = compareOpenTasks(today);
  columns.inbox.sort(compareNewestFirst);
  columns.todo.sort(cmp);
  columns.doing.sort(cmp);
  columns.waiting.sort(cmp);
  columns.done.sort(compareCompletedDesc);

  const since = addDays(today, -(DONE_RECENT_DAYS - 1));
  // 完了日時の新しい順なので、直近の範囲は先頭から連続している
  let recent = columns.done.findIndex((t) => isoToDateKey(t.completedAt) < since);
  if (recent === -1) recent = columns.done.length;

  return {
    columns: showAllDone ? columns : { ...columns, done: columns.done.slice(0, recent) },
    counts: { inbox: columns.inbox.length, todo: columns.todo.length, doing: columns.doing.length, waiting: columns.waiting.length, done: columns.done.length },
    olderDone: columns.done.length - recent,
    since,
  };
}

/** 隣の列のステータス（direction: -1 = 左, 1 = 右）。端では null */
export function adjacentStatus(status, direction) {
  const index = KANBAN_COLUMNS.indexOf(status) + direction;
  return index >= 0 && index < KANBAN_COLUMNS.length ? KANBAN_COLUMNS[index] : null;
}

// ---------------------------------------------------------------------------
// 今日・今週
// ---------------------------------------------------------------------------

/**
 * 今日・今週画面のデータ。
 * - date を指定しない: 期限超過／今日／今週（曜日別）／日付未設定
 * - date を指定する: その日のタスク（今日なら 期限超過＋今日、それ以外は基準日がその日の未完了タスク）
 * - showDone: その日に完了したタスクも返す
 * - stripStart: 週ストリップの初日（月曜）
 */
export function selectPlanner(tasks, today, { date = null, showDone = false, stripStart, weekStartsOn = 1 } = {}) {
  const weekEnd = endOfWeek(today, weekStartsOn);
  const overdue = [];
  const todayList = [];
  const week = [];
  const undated = [];
  const openByBase = new Map();
  const doneByDay = new Map();

  for (const task of tasks) {
    if (task.status === 'done') {
      pushTo(doneByDay, isoToDateKey(task.completedAt), task);
      continue;
    }
    const kind = classify(task, today, weekEnd);
    if (kind === 'overdue') overdue.push(task);
    else if (kind === 'today') todayList.push(task);
    else if (kind === 'week') week.push(task);
    else if (kind === 'undated') undated.push(task);
    const base = baseDate(task);
    if (base) pushTo(openByBase, base, task);
  }

  const cmp = compareOpenTasks(today);
  overdue.sort(cmp);
  todayList.sort(cmp);
  week.sort(cmp);
  undated.sort(cmp);
  const doneOn = (day) => (showDone ? [...(doneByDay.get(day) ?? [])].sort(compareCompletedDesc) : []);

  const firstDay = stripStart ?? startOfWeek(today, weekStartsOn);
  const strip = [];
  for (let i = 0; i < 7; i++) {
    const day = addDays(firstDay, i);
    if (day === today) {
      strip.push({ date: day, count: overdue.length + todayList.length, hasOverdue: overdue.length > 0 });
    } else {
      const list = openByBase.get(day) ?? [];
      strip.push({ date: day, count: list.length, hasOverdue: list.some((t) => isOverdue(t, today)) });
    }
  }

  if (date) {
    const isToday = date === today;
    const open = isToday ? todayList : [...(openByBase.get(date) ?? [])].sort(cmp);
    return { mode: 'day', date, strip, overdue: isToday ? overdue : [], open, done: doneOn(date) };
  }

  const byDay = new Map();
  for (const task of week) pushTo(byDay, baseDate(task), task);
  const weekGroups = [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, list]) => ({ date: day, tasks: list }));

  return { mode: 'all', strip, weekEnd, overdue, today: todayList, doneToday: doneOn(today), weekGroups, weekCount: week.length, undated };
}

// ---------------------------------------------------------------------------
// カレンダー
// ---------------------------------------------------------------------------

/** カレンダー上の表示日: 予定日があれば予定日、なければ期限日（REQUIREMENTS FR-CL-02） */
export function calendarDate(task) {
  return task.scheduledDate ?? task.dueDate ?? null;
}

/** 期限日の位置に表示されているか（予定日がなく期限だけを持つ） */
export const isDuePlacement = (task) => !task.scheduledDate && !!task.dueDate;

/** 1日の中の並び: 未完了（通常の並び順）→ 完了（完了日時の新しい順） */
function compareCalendar(today) {
  const open = compareOpenTasks(today);
  return (a, b) => {
    const da = a.status === 'done';
    const db = b.status === 'done';
    if (da !== db) return da ? 1 : -1;
    return da ? compareCompletedDesc(a, b) : open(a, b);
  };
}

/**
 * 表示範囲（start〜end）の日付ごとのタスクと、日付未設定の未完了タスク。
 * @returns {{byDate: Map<string, object[]>, undated: object[]}}
 */
export function selectCalendar(tasks, today, start, end) {
  const byDate = new Map();
  const undated = [];
  for (const task of tasks) {
    const day = calendarDate(task);
    if (!day) {
      if (task.status !== 'done') undated.push(task);
      continue;
    }
    if (day >= start && day <= end) pushTo(byDate, day, task);
  }
  const cmp = compareCalendar(today);
  for (const list of byDate.values()) list.sort(cmp);
  undated.sort(compareOpenTasks(today));
  return { byDate, undated };
}

/** 指定日に表示されるタスク（サイドパネル用） */
export function tasksOnCalendarDate(tasks, today, day) {
  return tasks.filter((t) => calendarDate(t) === day).sort(compareCalendar(today));
}

/**
 * カレンダーで別の日へ移したときの変更内容。
 * - 予定日で表示されているもの → 予定日を変更
 * - 期限日で表示されているもの → 期限を変更
 * - 日付未設定 → 予定日を設定し、Inbox のものは未着手へ
 * 同じ日なら null。
 * @returns {{patch: object, field: 'scheduledDate'|'dueDate', action: 'move'|'set'}|null}
 */
export function calendarMove(task, day) {
  if (task.scheduledDate) return task.scheduledDate === day ? null : { patch: { scheduledDate: day }, field: 'scheduledDate', action: 'move' };
  if (task.dueDate) return task.dueDate === day ? null : { patch: { dueDate: day }, field: 'dueDate', action: 'move' };
  const patch = task.status === 'inbox' ? { scheduledDate: day, status: 'todo' } : { scheduledDate: day };
  return { patch, field: 'scheduledDate', action: 'set' };
}

/** 移動後の通知文（予定日が期限より後になる場合は注意を添える） */
export function calendarMoveMessage(task, move, today) {
  const day = move.patch[move.field];
  const label = move.field === 'dueDate' ? '期限' : '予定日';
  const message = `${label}を ${formatShortDate(day, today)} に${move.action === 'set' ? '設定' : '変更'}しました`;
  const scheduled = move.patch.scheduledDate ?? task.scheduledDate;
  const due = move.patch.dueDate ?? task.dueDate;
  const warning = scheduled && due && scheduled > due ? `予定日が期限（${formatShortDate(due, today)}）より後になっています` : null;
  return { message, warning };
}
