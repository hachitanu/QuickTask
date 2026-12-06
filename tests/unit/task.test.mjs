import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTask, applyPatch, validateTask, TaskValidationError, LIMITS, TASK_COLORS, colorLabel, normalizeColorLabels, validateColorLabels,
} from '../../src/domain/task.js';
import { newId } from '../../src/domain/id.js';

const NOW = '2026-12-03T01:00:00.000Z';
const LATER = '2026-12-03T02:00:00.000Z';
const ctx = { id: 'task-1', now: NOW };

test('createTask: タスク名だけで作成でき、既定値が入る', () => {
  const t = createTask({ title: '  見積書の修正  ' }, ctx);
  assert.deepEqual(t, {
    id: 'task-1', title: '見積書の修正', description: '', status: 'inbox', priority: 'medium',
    category: null, color: null, scheduledDate: null, dueDate: null, createdAt: NOW, updatedAt: NOW, completedAt: null,
  });
});

test('createTask: 空のタスク名・長すぎるタスク名は拒否', () => {
  assert.throws(() => createTask({ title: '   ' }, ctx), TaskValidationError);
  assert.throws(() => createTask({ title: 'あ'.repeat(LIMITS.title + 1) }, ctx), TaskValidationError);
  assert.doesNotThrow(() => createTask({ title: 'あ'.repeat(LIMITS.title) }, ctx));
  assert.doesNotThrow(() => createTask({ title: '😀'.repeat(LIMITS.title) }, ctx), '絵文字は1文字として数える');
});

test('createTask: 改行は空白に置き換える', () => {
  assert.equal(createTask({ title: '一行目\r\n二行目' }, ctx).title, '一行目 二行目');
});

test('createTask: カレンダー等からの追加（ステータス・予定日指定）', () => {
  const t = createTask({ title: 'A', status: 'todo', scheduledDate: '2026-12-05' }, ctx);
  assert.equal(t.status, 'todo');
  assert.equal(t.scheduledDate, '2026-12-05');
});

test('createTask: 不正な日付・列挙値は拒否', () => {
  assert.throws(() => createTask({ title: 'A', dueDate: '2026-02-30' }, ctx), TaskValidationError);
  assert.throws(() => createTask({ title: 'A', status: 'later' }, ctx), TaskValidationError);
  assert.throws(() => createTask({ title: 'A', priority: 'urgent' }, ctx), TaskValidationError);
});

test('applyPatch: 完了で completedAt を記録し、戻すと消去する', () => {
  const t = createTask({ title: 'A' }, ctx);
  const done = applyPatch(t, { status: 'done' }, LATER);
  assert.equal(done.completedAt, LATER);
  assert.equal(done.updatedAt, LATER);
  const reopened = applyPatch(done, { status: 'todo' }, '2026-12-03T03:00:00.000Z');
  assert.equal(reopened.completedAt, null);
  // 完了のまま他の項目を変えても completedAt は変わらない
  const edited = applyPatch(done, { title: 'B' }, '2026-12-03T04:00:00.000Z');
  assert.equal(edited.completedAt, LATER);
});

test('applyPatch: 変更がなければ同じオブジェクトを返す（書き込み不要）', () => {
  const t = createTask({ title: 'A', category: 'X' }, ctx);
  assert.equal(applyPatch(t, { title: ' A ' }, LATER), t);
  assert.equal(applyPatch(t, { category: ' X ' }, LATER), t);
  assert.equal(applyPatch(t, { dueDate: '' }, LATER), t, '空文字の日付は null と同じ');
});

test('applyPatch: カテゴリの空文字は null、タスク名を空にはできない', () => {
  const t = createTask({ title: 'A', category: 'X' }, ctx);
  assert.equal(applyPatch(t, { category: '  ' }, LATER).category, null);
  assert.throws(() => applyPatch(t, { title: '  ' }, LATER), TaskValidationError);
});

test('applyPatch: 編集できない項目は拒否', () => {
  const t = createTask({ title: 'A' }, ctx);
  assert.throws(() => applyPatch(t, { id: 'x' }, LATER), TaskValidationError);
  assert.throws(() => applyPatch(t, { createdAt: LATER }, LATER), TaskValidationError);
});

test('applyPatch: 時計が戻っても updatedAt は createdAt 以降', () => {
  const t = createTask({ title: 'A' }, ctx);
  const n = applyPatch(t, { title: 'B' }, '2026-12-01T00:00:00.000Z');
  assert.equal(n.updatedAt, NOW);
});

test('validateTask: 不変条件の違反を検出する', () => {
  const ok = createTask({ title: 'A' }, ctx);
  assert.deepEqual(validateTask(ok), []);
  const fields = (t) => validateTask(t).map((e) => e.field);
  assert.deepEqual(fields({ ...ok, status: 'done' }), ['completedAt'], '完了なのに完了日時なし');
  assert.deepEqual(fields({ ...ok, completedAt: NOW }), ['completedAt'], '未完了なのに完了日時あり');
  assert.deepEqual(fields({ ...ok, updatedAt: '2026-12-01T00:00:00.000Z' }), ['updatedAt']);
  assert.deepEqual(fields({ ...ok, createdAt: '2026/12/03' }), ['createdAt']);
  assert.deepEqual(fields({ ...ok, id: '<script>' }), ['id']);
  assert.deepEqual(fields({ ...ok, title: 'A\nB' }), ['title']);
  assert.deepEqual(fields({ ...ok, category: '' }), ['category']);
  assert.deepEqual(fields({ ...ok, description: 1 }), ['description']);
  assert.deepEqual(fields(null), ['(task)']);
  assert.deepEqual(fields([]), ['(task)']);
});

test('newId: randomUUID がない環境（http 配置）でも UUID v4 を生成', () => {
  const fake = { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = (i * 37 + 11) & 0xff; return a; } };
  const id = newId(fake);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.match(newId(), /^[0-9a-f-]{36}$/);
});

test('色: なし（null）か 8 色のどれか。変更でき、なしに戻せる', () => {
  assert.equal(TASK_COLORS.length, 8);
  const t = createTask({ title: 'A', color: 'blue' }, ctx);
  assert.equal(t.color, 'blue');
  assert.throws(() => createTask({ title: 'A', color: 'gold' }, ctx), /不明な色です/);
  assert.deepEqual(validateTask({ ...t, color: undefined }).map((e) => e.field), ['color'], '色の項目がないものは不正（移行で null にする）');
  const red = applyPatch(t, { color: 'red' }, LATER);
  assert.equal(red.color, 'red');
  assert.equal(red.updatedAt, LATER);
  assert.equal(applyPatch(red, { color: 'red' }, LATER), red, '同じ色なら変更なし');
  assert.equal(applyPatch(red, { color: null }, LATER).color, null);
  assert.equal(applyPatch(red, { color: '' }, LATER).color, null);
});

test('色の名前: 整形・検証・表示名', () => {
  assert.deepEqual(normalizeColorLabels({ blue: ' 社内 ', red: '案件\nA社', green: '', gold: 'x', pink: 'あ'.repeat(25) }), {
    red: '案件 A社', blue: '社内', pink: 'あ'.repeat(20),
  });
  assert.deepEqual(normalizeColorLabels(null), {});
  assert.deepEqual(validateColorLabels({ red: '案件', blue: '社内' }), []);
  assert.equal(validateColorLabels({ red: '😀'.repeat(20) }).length, 0, '絵文字は 1 文字として数える');
  assert.equal(validateColorLabels([]).length, 1);
  assert.equal(colorLabel('red', { red: '案件' }), '案件');
  assert.equal(colorLabel('blue', { red: '案件' }), '青', '名前がなければ色の名前');
});
