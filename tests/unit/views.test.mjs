import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addMonths, daysInMonth, eachDay, endOfMonth, formatMonthLabel, formatWeekRangeLabel, monthGridRange, startOfMonth,
} from '../../src/domain/dates.js';
import {
  adjacentStatus, calendarDate, calendarMove, calendarMoveMessage, isDuePlacement, selectCalendar, selectKanban, selectPlanner,
  tasksOnCalendarDate,
} from '../../src/domain/views.js';

let seq = 0;
function t(overrides = {}) {
  seq++;
  const created = new Date(Date.UTC(2026, 10, 1, 0, 0, seq)).toISOString();
  return {
    id: `t${seq}`, title: `タスク${seq}`, description: '', status: 'todo', priority: 'medium', category: null,
    scheduledDate: null, dueDate: null, createdAt: created, updatedAt: created, completedAt: null, ...overrides,
  };
}
const ids = (list) => list.map((x) => x.title);
// 2026-12-03（木）を今日とする。今週 = 11/30(月)〜12/6(日)
const TODAY = '2026-12-03';

test('月の計算: 月末・うるう年・年またぎ', () => {
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2027, 2), 28);
  assert.equal(daysInMonth(2026, 12), 31);
  assert.equal(startOfMonth('2026-12-17'), '2026-12-01');
  assert.equal(endOfMonth('2028-02-10'), '2028-02-29');
  assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
  assert.equal(addMonths('2027-01-15', -1), '2026-12-15');
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28', '存在しない日は月末に合わせる');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-03-31', -1), '2026-02-28');
  assert.equal(addMonths('2026-05-10', -17), '2024-12-10');
  assert.equal(formatMonthLabel('2027-01-05'), '2027年1月');
});

test('月表示の範囲: 月曜始まりで 4〜6 週', () => {
  const dec = monthGridRange('2026-12-10');
  assert.deepEqual(dec, { start: '2026-11-30', end: '2027-01-03' }, '12/1(火)始まり → 11/30(月)〜1/3(日)');
  assert.equal(eachDay(dec.start, dec.end).length, 35);
  const feb = monthGridRange('2027-02-01');
  assert.deepEqual(feb, { start: '2027-02-01', end: '2027-02-28' }, '2027年2月は月曜始まり・28日 → 4 週');
  const nov = monthGridRange('2026-11-01');
  assert.deepEqual(nov, { start: '2026-10-26', end: '2026-12-06' }, '11/1(日)始まり → 6 週');
  assert.equal(eachDay(nov.start, nov.end).length, 42);
  assert.deepEqual(eachDay('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.equal(formatWeekRangeLabel('2026-11-30', '2026-12-06'), '2026年11月30日 〜 12月6日');
  assert.equal(formatWeekRangeLabel('2026-12-28', '2027-01-03'), '2026年12月28日 〜 2027年1月3日');
});

test('カンバン: 列の並び順と、完了列は直近 14 日（今日を含む）', () => {
  const tasks = [
    t({ title: 'inbox古', status: 'inbox' }),
    t({ title: 'inbox新', status: 'inbox' }),
    t({ title: '低', priority: 'low' }),
    t({ title: '高', priority: 'high' }),
    t({ title: '超過', dueDate: '2026-12-01', priority: 'low' }),
    t({ title: '進行中', status: 'doing' }),
    t({ title: '確認待ち', status: 'waiting' }),
    t({ title: '完了13日前', status: 'done', completedAt: '2026-11-20T03:00:00.000Z' }), // JST 11/20 12:00
    t({ title: '完了14日前', status: 'done', completedAt: '2026-11-19T14:59:00.000Z' }), // JST 11/19 23:59
    t({ title: '完了今日', status: 'done', completedAt: '2026-12-03T00:30:00.000Z' }),
  ];
  const k = selectKanban(tasks, TODAY);
  assert.deepEqual(ids(k.columns.inbox), ['inbox新', 'inbox古']);
  assert.deepEqual(ids(k.columns.todo), ['超過', '高', '低']);
  assert.deepEqual(ids(k.columns.doing), ['進行中']);
  assert.deepEqual(ids(k.columns.waiting), ['確認待ち']);
  assert.deepEqual(ids(k.columns.done), ['完了今日', '完了13日前']);
  assert.equal(k.since, '2026-11-20');
  assert.equal(k.olderDone, 1);
  assert.deepEqual(k.counts, { inbox: 2, todo: 3, doing: 1, waiting: 1, done: 3 });
  const all = selectKanban(tasks, TODAY, { showAllDone: true });
  assert.deepEqual(ids(all.columns.done), ['完了今日', '完了13日前', '完了14日前']);
});

test('カンバン: 隣の列（端では移動しない）', () => {
  assert.equal(adjacentStatus('inbox', -1), null);
  assert.equal(adjacentStatus('inbox', 1), 'todo');
  assert.equal(adjacentStatus('doing', 1), 'waiting');
  assert.equal(adjacentStatus('done', 1), null);
  assert.equal(adjacentStatus('waiting', 1), 'done');
  assert.equal(adjacentStatus('done', -1), 'waiting');
});

const plannerTasks = () => [
  t({ title: '超過', dueDate: '2026-12-01', priority: 'high' }),
  t({ title: '持ち越し', scheduledDate: '2026-12-02' }),
  t({ title: '今日', scheduledDate: '2026-12-03' }),
  t({ title: '明日', scheduledDate: '2026-12-04' }),
  t({ title: '日曜', dueDate: '2026-12-06' }),
  t({ title: '来週', scheduledDate: '2026-12-08' }),
  t({ title: '未設定', status: 'inbox' }),
  t({ title: '今日完了', status: 'done', scheduledDate: '2026-12-03', completedAt: '2026-12-03T01:00:00.000Z' }),
  t({ title: '昨日完了', status: 'done', completedAt: '2026-12-02T01:00:00.000Z' }),
];

test('今日・今週: 区分（期限超過・今日・今週の曜日別・日付未設定）と週ストリップ', () => {
  const p = selectPlanner(plannerTasks(), TODAY);
  assert.equal(p.mode, 'all');
  assert.deepEqual(ids(p.overdue), ['超過']);
  assert.deepEqual(ids(p.today), ['持ち越し', '今日']);
  assert.deepEqual(p.weekGroups.map((g) => [g.date, ids(g.tasks)]), [['2026-12-04', ['明日']], ['2026-12-06', ['日曜']]]);
  assert.equal(p.weekCount, 2);
  assert.deepEqual(ids(p.undated), ['未設定']);
  assert.deepEqual(p.doneToday, [], '完了は showDone のときだけ');
  assert.deepEqual(
    p.strip.map((d) => [d.date, d.count, d.hasOverdue]),
    [
      ['2026-11-30', 0, false],
      ['2026-12-01', 1, true], // 期限 12/1 の超過タスク（基準日 12/1）
      ['2026-12-02', 1, false],
      ['2026-12-03', 3, true], // 今日 = 期限超過 1 + 今日 2
      ['2026-12-04', 1, false],
      ['2026-12-05', 0, false],
      ['2026-12-06', 1, false],
    ],
  );
  const withDone = selectPlanner(plannerTasks(), TODAY, { showDone: true });
  assert.deepEqual(ids(withDone.doneToday), ['今日完了']);
});

test('今日・今週: 日付を選ぶと、その日のタスクだけにする', () => {
  const today = selectPlanner(plannerTasks(), TODAY, { date: TODAY, showDone: true });
  assert.equal(today.mode, 'day');
  assert.deepEqual(ids(today.overdue), ['超過']);
  assert.deepEqual(ids(today.open), ['持ち越し', '今日']);
  assert.deepEqual(ids(today.done), ['今日完了']);
  const tomorrow = selectPlanner(plannerTasks(), TODAY, { date: '2026-12-04' });
  assert.deepEqual(ids(tomorrow.overdue), []);
  assert.deepEqual(ids(tomorrow.open), ['明日']);
  const yesterday = selectPlanner(plannerTasks(), TODAY, { date: '2026-12-02', showDone: true });
  assert.deepEqual(ids(yesterday.open), ['持ち越し'], '過去の日は基準日がその日の未完了タスク');
  assert.deepEqual(ids(yesterday.done), ['昨日完了']);
});

test('今日・今週: 週ストリップは年をまたいでも 7 日', () => {
  const p = selectPlanner([t({ title: '元日', scheduledDate: '2027-01-01' })], TODAY, { stripStart: '2026-12-28' });
  assert.deepEqual(p.strip.map((d) => d.date), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  assert.equal(p.strip[4].count, 1);
});

test('今日・今週: 日曜日は「今週」の残りがない', () => {
  const p = selectPlanner([t({ title: '月曜', scheduledDate: '2026-12-07' })], '2026-12-06');
  assert.equal(p.weekCount, 0);
  assert.equal(p.weekEnd, '2026-12-06');
});

test('カレンダー: 予定日があれば予定日、なければ期限日に表示。範囲外と完了の日付未設定は除く', () => {
  const tasks = [
    t({ title: '予定のみ', scheduledDate: '2026-12-05' }),
    t({ title: '期限のみ', dueDate: '2026-12-05', priority: 'high' }),
    t({ title: '両方', scheduledDate: '2026-12-04', dueDate: '2026-12-10' }),
    t({ title: '完了', status: 'done', scheduledDate: '2026-12-05', completedAt: '2026-12-05T01:00:00.000Z' }),
    t({ title: '範囲外', scheduledDate: '2027-01-10' }),
    t({ title: '未設定', status: 'inbox' }),
    t({ title: '未設定完了', status: 'done', completedAt: '2026-12-01T01:00:00.000Z' }),
  ];
  const c = selectCalendar(tasks, TODAY, '2026-11-30', '2027-01-03');
  assert.deepEqual(ids(c.byDate.get('2026-12-05')), ['期限のみ', '予定のみ', '完了'], '未完了（優先度順）→ 完了');
  assert.deepEqual(ids(c.byDate.get('2026-12-04')), ['両方']);
  assert.equal(c.byDate.has('2026-12-10'), false, '両方あれば予定日のみに表示');
  assert.equal(c.byDate.has('2027-01-10'), false);
  assert.deepEqual(ids(c.undated), ['未設定']);
  assert.equal(calendarDate(tasks[1]), '2026-12-05');
  assert.equal(isDuePlacement(tasks[1]), true);
  assert.equal(isDuePlacement(tasks[2]), false);
  assert.deepEqual(ids(tasksOnCalendarDate(tasks, TODAY, '2027-01-10')), ['範囲外']);
});

test('カレンダー: 別の日へ移したときの変更内容と通知文', () => {
  const scheduled = t({ scheduledDate: '2026-12-04', dueDate: '2026-12-08' });
  const dueOnly = t({ dueDate: '2026-12-05' });
  const inbox = t({ status: 'inbox' });
  const doing = t({ status: 'doing' });
  assert.deepEqual(calendarMove(scheduled, '2026-12-07'), { patch: { scheduledDate: '2026-12-07' }, field: 'scheduledDate', action: 'move' });
  assert.equal(calendarMove(scheduled, '2026-12-04'), null, '同じ日は変更なし');
  assert.deepEqual(calendarMove(dueOnly, '2026-12-09'), { patch: { dueDate: '2026-12-09' }, field: 'dueDate', action: 'move' });
  assert.deepEqual(calendarMove(inbox, '2026-12-09').patch, { scheduledDate: '2026-12-09', status: 'todo' }, 'Inbox は未着手へ');
  assert.deepEqual(calendarMove(doing, '2026-12-09').patch, { scheduledDate: '2026-12-09' });

  const later = calendarMove(scheduled, '2026-12-10');
  assert.deepEqual(calendarMoveMessage(scheduled, later, TODAY), {
    message: '予定日を 12/10(木) に変更しました',
    warning: '予定日が期限（12/8(火)）より後になっています',
  });
  assert.deepEqual(calendarMoveMessage(dueOnly, calendarMove(dueOnly, '2027-01-04'), TODAY), { message: '期限を 2027/1/4(月) に変更しました', warning: null });
  assert.equal(calendarMoveMessage(inbox, calendarMove(inbox, '2026-12-09'), TODAY).message, '予定日を 12/9(水) に設定しました');
});
