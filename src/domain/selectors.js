// 日付による分類・集計・並び順（REQUIREMENTS.md §3 の判定ルールをここに集約する）

import { diffDays, endOfWeek, formatShortDate, isValidDateKey, isoToDateKey, startOfWeek } from './dates.js';
import { PRIORITY_RANK } from './task.js';

/** 基準日: 予定日と期限のうち早い方（どちらもなければ null） */
export function baseDate(task) {
  const { scheduledDate: s, dueDate: d } = task;
  if (s && d) return s < d ? s : d;
  return s ?? d ?? null;
}

export function isOverdue(task, today) {
  return task.status !== 'done' && !!task.dueDate && task.dueDate < today;
}

/**
 * 区分を判定する（上から順に最初に当てはまるもの）。
 * @returns {'done'|'overdue'|'today'|'week'|'later'|'undated'}
 */
export function classify(task, today, weekEnd) {
  if (task.status === 'done') return 'done';
  if (isOverdue(task, today)) return 'overdue';
  const base = baseDate(task);
  if (!base) return 'undated';
  if (base <= today) return 'today';
  if (base <= weekEnd) return 'week';
  return 'later';
}

const byCreatedAsc = (a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1);

/** 未完了タスクの並び順: 期限超過 → 優先度 → 基準日（未設定は最後） → 作成日時 */
export function compareOpenTasks(today) {
  return (a, b) => {
    const oa = isOverdue(a, today) ? 0 : 1;
    const ob = isOverdue(b, today) ? 0 : 1;
    if (oa !== ob) return oa - ob;
    const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (pr !== 0) return pr;
    const ba = baseDate(a);
    const bb = baseDate(b);
    if (ba !== bb) {
      if (!ba) return 1;
      if (!bb) return -1;
      return ba < bb ? -1 : 1;
    }
    return byCreatedAsc(a, b);
  };
}

/** Inbox は新しい順 */
export const compareNewestFirst = (a, b) => -byCreatedAsc(a, b);

/** 完了タスクは完了日時の新しい順 */
export const compareCompletedDesc = (a, b) =>
  a.completedAt === b.completedAt ? compareNewestFirst(a, b) : a.completedAt < b.completedAt ? 1 : -1;

/**
 * 日付の表示用バッジ（予定 → 期限の順）
 * @returns {{kind: 'scheduled'|'due', tone: 'danger'|'warning'|'neutral', text: string}[]}
 */
export function taskDateBadges(task, today) {
  if (task.status === 'done') return [];
  const { scheduledDate: s, dueDate: d } = task;
  const overdue = !!d && d < today;
  const badges = [];
  if (s && !overdue) {
    if (s < today) badges.push({ kind: 'scheduled', tone: 'warning', text: `持ち越し ${diffDays(today, s)}日` });
    else if (s !== d) badges.push({ kind: 'scheduled', tone: 'neutral', text: s === today ? '予定 今日' : `予定 ${formatShortDate(s, today)}` });
  }
  if (d) {
    if (overdue) badges.push({ kind: 'due', tone: 'danger', text: `期限 ${formatShortDate(d, today)} ・ ${diffDays(today, d)}日超過` });
    else if (d === today) badges.push({ kind: 'due', tone: 'warning', text: '期限 今日' });
    else badges.push({ kind: 'due', tone: 'neutral', text: `期限 ${formatShortDate(d, today)}` });
  }
  return badges;
}

const ratio = (done, total) => ({ done, total, percent: total === 0 ? null : Math.round((done / total) * 100) });

/** ダッシュボード表示用のデータをまとめて算出する */
export function selectDashboard(tasks, today, weekStartsOn = 1) {
  const weekStart = startOfWeek(today, weekStartsOn);
  const weekEnd = endOfWeek(today, weekStartsOn);
  const overdue = [];
  const todayList = [];
  const week = [];
  const inbox = [];
  const doneToday = [];
  let open = 0;
  let done = 0;
  let doneThisWeek = 0;

  for (const task of tasks) {
    if (task.status === 'done') {
      done++;
      const completedDay = isoToDateKey(task.completedAt);
      if (completedDay === today) doneToday.push(task);
      if (completedDay >= weekStart && completedDay <= weekEnd) doneThisWeek++;
      continue;
    }
    open++;
    if (task.status === 'inbox') inbox.push(task);
    const kind = classify(task, today, weekEnd);
    if (kind === 'overdue') overdue.push(task);
    else if (kind === 'today') todayList.push(task);
    else if (kind === 'week') week.push(task);
  }

  const cmp = compareOpenTasks(today);
  overdue.sort(cmp);
  todayList.sort(cmp);
  week.sort(cmp);
  inbox.sort(compareNewestFirst);
  doneToday.sort(compareCompletedDesc);

  const weekByDay = new Map();
  for (const task of week) {
    const day = baseDate(task);
    if (!weekByDay.has(day)) weekByDay.set(day, []);
    weekByDay.get(day).push(task);
  }
  const weekGroups = [...weekByDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, list]) => ({ date, tasks: list }));

  return {
    weekStart,
    weekEnd,
    overdue,
    today: todayList,
    doneToday,
    weekGroups,
    weekCount: week.length,
    inbox,
    counts: { open, overdue: overdue.length, done, doneThisWeek, inbox: inbox.length },
    progress: {
      today: ratio(doneToday.length, doneToday.length + overdue.length + todayList.length),
      week: ratio(doneThisWeek, doneThisWeek + overdue.length + todayList.length + week.length),
    },
  };
}

/** 登録済みカテゴリの一覧（重複なし・五十音順） */
export function selectCategories(tasks) {
  return [...new Set(tasks.map((t) => t.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'));
}

export function countInbox(tasks) {
  let n = 0;
  for (const t of tasks) if (t.status === 'inbox') n++;
  return n;
}

// ---------------------------------------------------------------------------
// 今日のやる順（2026-12-05 追加、決定 Q13）
// 今日のタスク（期限超過＋今日）は、ドラッグか Shift+↑/↓ で手動で並べ替えられる。
// 並べた順番は「その日だけ」有効で、翌日は自動の並び（期限超過 → 優先度 → …）に戻る。
// 保存する形: { date: 'YYYY-MM-DD', ids: [タスクの ID, …] }（meta ストアの todayOrder。バックアップには含めない）
// ---------------------------------------------------------------------------

export const MAX_TODAY_ORDER = 1000;

export function isValidTodayOrder(order) {
  return (
    !!order &&
    typeof order === 'object' &&
    isValidDateKey(order.date) &&
    Array.isArray(order.ids) &&
    order.ids.length <= MAX_TODAY_ORDER &&
    order.ids.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)
  );
}

/**
 * 今日のタスクを、その日に手動で並べた順にする。手動の順番がない（別の日のもの、並べたタスクがもう今日の一覧にない）場合は null。
 * 並べたあとで今日に入ったタスクは、自動の並び順のまま末尾に加える。
 * @param {object[]} autoList 自動の並び順の今日のタスク（期限超過 → 今日）
 * @param {{date: string, ids: string[]}|null} order
 * @param {string} today
 * @returns {object[]|null}
 */
export function applyTodayOrder(autoList, order, today) {
  if (!order || order.date !== today) return null;
  const rest = new Map(autoList.map((t) => [t.id, t]));
  const ordered = [];
  for (const id of order.ids) {
    const task = rest.get(id);
    if (task) {
      ordered.push(task);
      rest.delete(id);
    }
  }
  if (ordered.length === 0) return null;
  for (const task of autoList) if (rest.has(task.id)) ordered.push(task);
  return ordered;
}

/**
 * 並びの中で 1 件を移した新しい ID の並びを返す（変わらなければ null）。
 * @param {string[]} ids 今の並び
 * @param {string} id 移すタスク
 * @param {number} toIndex 移したあとの位置（0 始まり。範囲外は端にそろえる）
 */
export function moveInOrder(ids, id, toIndex) {
  const from = ids.indexOf(id);
  if (from === -1) return null;
  const rest = ids.filter((x) => x !== id);
  const to = Math.max(0, Math.min(rest.length, toIndex));
  if (to === from) return null;
  return [...rest.slice(0, to), id, ...rest.slice(to)];
}
