import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classify, baseDate, taskDateBadges, selectDashboard, compareOpenTasks, selectCategories, applyTodayOrder, isValidTodayOrder, moveInOrder,
} from '../../src/domain/selectors.js';

// 2026-12-03（木）を「今日」とする。今週 = 11/30(月)〜12/6(日)
const TODAY = '2026-12-03';
const WEEK_END = '2026-12-06';

let seq = 0;
function task(overrides = {}) {
  seq++;
  return {
    id: `t${seq}`, title: `タスク${seq}`, description: '', status: 'todo', priority: 'medium', category: null,
    scheduledDate: null, dueDate: null,
    createdAt: `2026-11-01T00:00:${String(seq % 60).padStart(2, '0')}.000Z`,
    updatedAt: `2026-11-01T00:00:${String(seq % 60).padStart(2, '0')}.000Z`,
    completedAt: null,
    ...overrides,
  };
}

test('baseDate は予定日と期限の早い方', () => {
  assert.equal(baseDate(task({ scheduledDate: '2026-12-05', dueDate: '2026-12-04' })), '2026-12-04');
  assert.equal(baseDate(task({ scheduledDate: '2026-12-04' })), '2026-12-04');
  assert.equal(baseDate(task({ dueDate: '2026-12-09' })), '2026-12-09');
  assert.equal(baseDate(task()), null);
});

test('classify: REQUIREMENTS §3.1 の区分', () => {
  const c = (o) => classify(task(o), TODAY, WEEK_END);
  assert.equal(c({ status: 'done', completedAt: '2026-12-01T00:00:00.000Z', dueDate: '2026-11-01' }), 'done', '完了は期限超過にしない');
  assert.equal(c({ dueDate: '2026-12-02' }), 'overdue');
  assert.equal(c({ dueDate: '2026-12-02', scheduledDate: '2026-12-05' }), 'overdue', '期限超過が優先');
  assert.equal(c({ dueDate: TODAY }), 'today');
  assert.equal(c({ scheduledDate: TODAY }), 'today');
  assert.equal(c({ scheduledDate: '2026-12-01' }), 'today', '持ち越し');
  assert.equal(c({ scheduledDate: '2026-12-01', dueDate: '2026-12-10' }), 'today', '持ち越し（期限は先）');
  assert.equal(c({ scheduledDate: '2026-12-10', dueDate: TODAY }), 'today', '期限が今日');
  assert.equal(c({ scheduledDate: '2026-12-04' }), 'week');
  assert.equal(c({ dueDate: WEEK_END }), 'week', '日曜は今週');
  assert.equal(c({ scheduledDate: '2026-12-07' }), 'later', '翌月曜は来週');
  assert.equal(c({ scheduledDate: '2026-12-08', dueDate: '2026-12-05' }), 'week', '基準日=早い方の期限');
  assert.equal(c({}), 'undated');
  assert.equal(c({ status: 'inbox' }), 'undated');
});

test('taskDateBadges: 表示ルール（SCREEN_DESIGN §5.1）', () => {
  const b = (o) => taskDateBadges(task(o), TODAY).map((x) => `${x.tone}:${x.text}`);
  assert.deepEqual(b({ dueDate: '2026-12-01' }), ['danger:期限 12/1(火) ・ 2日超過']);
  assert.deepEqual(b({ dueDate: '2026-12-01', scheduledDate: '2026-11-28' }), ['danger:期限 12/1(火) ・ 2日超過'], '期限超過時は予定日を出さない');
  assert.deepEqual(b({ dueDate: TODAY }), ['warning:期限 今日']);
  assert.deepEqual(b({ dueDate: '2026-12-05' }), ['neutral:期限 12/5(土)']);
  assert.deepEqual(b({ scheduledDate: '2026-12-02' }), ['warning:持ち越し 1日']);
  assert.deepEqual(b({ scheduledDate: TODAY }), ['neutral:予定 今日']);
  assert.deepEqual(b({ scheduledDate: '2026-12-04', dueDate: '2026-12-05' }), ['neutral:予定 12/4(金)', 'neutral:期限 12/5(土)']);
  assert.deepEqual(b({ scheduledDate: '2026-12-05', dueDate: '2026-12-05' }), ['neutral:期限 12/5(土)'], '同じ日なら期限のみ');
  assert.deepEqual(b({ dueDate: '2027-01-05' }), ['neutral:期限 2027/1/5(火)']);
  assert.deepEqual(b({ status: 'done', completedAt: '2026-12-03T00:00:00.000Z', dueDate: '2026-12-01' }), []);
});

test('compareOpenTasks: 期限超過 → 優先度 → 基準日 → 作成日時', () => {
  const a = task({ priority: 'low', dueDate: '2026-12-01' });
  const b = task({ priority: 'high', scheduledDate: '2026-12-05' });
  const c = task({ priority: 'high', scheduledDate: '2026-12-04' });
  const d = task({ priority: 'high' });
  const e = task({ priority: 'medium', scheduledDate: '2026-12-04' });
  const sorted = [d, e, b, c, a].sort(compareOpenTasks(TODAY)).map((t) => t.id);
  assert.deepEqual(sorted, [a.id, c.id, b.id, d.id, e.id]);
});

test('selectDashboard: 区分・集計・進捗', () => {
  const done = (completedAt, o = {}) => task({ status: 'done', completedAt, ...o });
  const tasks = [
    task({ dueDate: '2026-12-01' }), // 期限超過
    task({ scheduledDate: TODAY }), // 今日
    task({ scheduledDate: '2026-12-02' }), // 今日（持ち越し）
    task({ scheduledDate: '2026-12-05' }), // 今週 12/5
    task({ dueDate: '2026-12-04' }), // 今週 12/4
    task({ scheduledDate: '2026-12-04', priority: 'high' }), // 今週 12/4
    task({ scheduledDate: '2026-12-10' }), // 来週以降
    task({ status: 'inbox' }), // Inbox（日付なし）
    task({ status: 'inbox', createdAt: '2026-11-02T00:00:00.000Z', updatedAt: '2026-11-02T00:00:00.000Z' }), // Inbox（新しい）
    done('2026-12-03T01:00:00.000Z'), // 今日完了（JST 10:00）
    done('2026-12-01T01:00:00.000Z'), // 今週完了
    done('2026-11-20T01:00:00.000Z'), // 先週以前
  ];
  const d = selectDashboard(tasks, TODAY);
  assert.equal(d.weekEnd, WEEK_END);
  assert.equal(d.overdue.length, 1);
  assert.equal(d.today.length, 2);
  assert.deepEqual(d.weekGroups.map((g) => [g.date, g.tasks.length]), [['2026-12-04', 2], ['2026-12-05', 1]]);
  assert.equal(d.weekGroups[0].tasks[0].priority, 'high', '日ごとのグループ内も優先度順');
  assert.equal(d.inbox.length, 2);
  assert.equal(d.inbox[0].createdAt, '2026-11-02T00:00:00.000Z', 'Inbox は新しい順');
  assert.deepEqual(d.counts, { open: 9, overdue: 1, done: 3, doneThisWeek: 2, inbox: 2 });
  assert.equal(d.doneToday.length, 1);
  // 今日の進捗 = 今日完了1 / (1 + 期限超過1 + 今日2) = 25%
  assert.deepEqual(d.progress.today, { done: 1, total: 4, percent: 25 });
  // 今週の進捗 = 今週完了2 / (2 + 1 + 2 + 3) = 25%
  assert.deepEqual(d.progress.week, { done: 2, total: 8, percent: 25 });
});

test('selectDashboard: タスクがなければ進捗は null（0除算しない）', () => {
  const d = selectDashboard([], TODAY);
  assert.equal(d.progress.today.percent, null);
  assert.equal(d.progress.week.percent, null);
});

test('selectDashboard: 日曜日は「今週の残り」がない', () => {
  const d = selectDashboard([task({ scheduledDate: '2026-12-07' })], '2026-12-06');
  assert.equal(d.weekGroups.length, 0);
});

test('selectCategories: 重複なし・並び替え済み', () => {
  assert.deepEqual(selectCategories([task({ category: 'B社' }), task({ category: 'A社' }), task({ category: 'B社' }), task()]), ['A社', 'B社']);
});

// ---------------------------------------------------------------------------
// 今日のやる順（決定 Q13）
// ---------------------------------------------------------------------------

test('applyTodayOrder: その日の順番だけ使う。並べたあとで今日に入ったタスクは末尾、今日にないものは飛ばす', () => {
  const [a, b, c, d] = [task(), task(), task(), task()];
  const auto = [a, b, c, d];
  assert.equal(applyTodayOrder(auto, null, '2026-12-03'), null, '順番がなければ自動の並び');
  assert.equal(applyTodayOrder(auto, { date: '2026-12-02', ids: [d.id, a.id] }, '2026-12-03'), null, '前日の順番は使わない');
  assert.deepEqual(
    applyTodayOrder(auto, { date: '2026-12-03', ids: [c.id, 'deleted', a.id] }, '2026-12-03').map((t) => t.id),
    [c.id, a.id, b.id, d.id],
  );
  assert.equal(applyTodayOrder(auto, { date: '2026-12-03', ids: ['gone'] }, '2026-12-03'), null, '並べたタスクがもう今日にない');
});

test('moveInOrder: 指定した位置へ移す。範囲外は端、変わらなければ null', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(moveInOrder(ids, 'c', 0), ['c', 'a', 'b', 'd']);
  assert.deepEqual(moveInOrder(ids, 'a', 3), ['b', 'c', 'd', 'a']);
  assert.deepEqual(moveInOrder(ids, 'b', 99), ['a', 'c', 'd', 'b']);
  assert.deepEqual(moveInOrder(ids, 'b', -5), ['b', 'a', 'c', 'd']);
  assert.equal(moveInOrder(ids, 'b', 1), null);
  assert.equal(moveInOrder(ids, 'x', 0), null);
});

test('isValidTodayOrder: 保存されている順番の検証（不正なら使わない）', () => {
  assert.equal(isValidTodayOrder({ date: '2026-12-03', ids: ['a'] }), true);
  for (const bad of [null, [], { date: '2026-13-01', ids: [] }, { date: '2026-12-03' }, { date: '2026-12-03', ids: [1] }, { date: '2026-12-03', ids: [''] }]) {
    assert.equal(isValidTodayOrder(bad), false, JSON.stringify(bad));
  }
});
