// バックアップ形式・インポートの検証・取り込み計画（FR-BK-01〜06, 10）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_FORMAT, BACKUP_SCHEMA_VERSION, MAX_REPORTED_ERRORS, backupFileName, backupStatus, countByStatus,
  createBackup, describeProblem, mergeColorLabels, parseBackup, planMerge, sameTask, serializeBackup,
} from '../../src/domain/backup.js';
import { LIMITS, TASK_FIELDS } from '../../src/domain/task.js';
import { parseSyncMessage } from '../../src/data/sync.js';

let seq = 0;
function task(overrides = {}) {
  seq++;
  const created = new Date(Date.UTC(2026, 10, 1, 0, 0, seq)).toISOString();
  return {
    id: `t-${seq}`, title: `タスク${seq}`, description: '', status: 'todo', priority: 'medium', category: null, color: null,
    scheduledDate: null, dueDate: null, createdAt: created, updatedAt: created, completedAt: null, ...overrides,
  };
}

const NOW = '2026-12-05T01:00:00.000Z';
const fileOf = (tasks, overrides = {}) => ({
  format: BACKUP_FORMAT, schemaVersion: 2, appVersion: '0.1.0', exportedAt: NOW, taskCount: tasks.length, tasks, ...overrides,
});
const parse = (data) => parseBackup(typeof data === 'string' ? data : JSON.stringify(data));

// ---------------------------------------------------------------------------
// エクスポート
// ---------------------------------------------------------------------------

test('createBackup: 形式・件数・項目。未知の項目は含めず、作成日時順に並べる', () => {
  const a = task({ createdAt: '2026-11-02T00:00:00.000Z', updatedAt: '2026-11-02T00:00:00.000Z' });
  const b = { ...task({ createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }), extra: 'x' };
  const backup = createBackup([a, b], { appVersion: '0.1.0', now: NOW });
  assert.equal(backup.format, 'quicktask-backup');
  assert.equal(backup.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.equal(backup.exportedAt, NOW);
  assert.equal(backup.taskCount, 2);
  assert.deepEqual(backup.tasks.map((t) => t.id), [b.id, a.id]);
  assert.deepEqual(Object.keys(backup.tasks[0]), TASK_FIELDS);
});

test('serializeBackup → parseBackup で同じ内容に戻る（往復）', () => {
  const tasks = [
    task({ title: '見積書の修正（A社）', category: 'A社', priority: 'high', scheduledDate: '2026-12-05', dueDate: '2026-12-08' }),
    task({ status: 'done', completedAt: '2026-12-04T00:00:00.000Z', description: '1行目\n2行目 "引用" \\ 😀' }),
    task({ status: 'inbox' }),
  ];
  const text = serializeBackup(createBackup(tasks, { appVersion: '0.1.0', now: NOW }));
  assert.match(text, /^\{\n {2}"format": "quicktask-backup",/, '人が読める整形済みの JSON');
  const result = parseBackup(text);
  assert.equal(result.ok, true);
  assert.deepEqual(result.backup.tasks, tasks);
  assert.equal(result.backup.exportedAt, NOW);
});

test('backupFileName: quicktask-backup-YYYYMMDD-HHmm.json（ローカル時刻）', () => {
  assert.equal(backupFileName(new Date(2026, 11, 5, 9, 7)), 'quicktask-backup-20261205-0907.json');
  assert.equal(backupFileName(new Date(2027, 0, 1, 23, 59), '-before-import'), 'quicktask-backup-20270101-2359-before-import.json');
});

// ---------------------------------------------------------------------------
// インポート: ファイル全体の検証
// ---------------------------------------------------------------------------

test('parseBackup: BOM 付き UTF-8 も読める', () => {
  const result = parseBackup(`﻿${JSON.stringify(fileOf([task()]))}`);
  assert.equal(result.ok, true);
});

test('parseBackup: 空・JSON でない・形式が違うファイルは取り込まない', () => {
  const cases = [
    ['', 'ファイルが空です'],
    ['   \n', 'ファイルが空です'],
    ['{"format": "quicktask-backup", ', 'JSON として読めません'],
    ['これはテキストです', 'JSON として読めません'],
    ['[]', '全体の形式が違います'],
    ['null', '全体の形式が違います'],
    ['"quicktask-backup"', '全体の形式が違います'],
    [JSON.stringify({ tasks: [] }), 'format が ありません'],
    [JSON.stringify(fileOf([], { format: 'other-app' })), 'format が "other-app"'],
  ];
  for (const [text, expected] of cases) {
    const result = parseBackup(text);
    assert.equal(result.ok, false, text);
    assert.ok(result.problems[0].message.includes(expected), `${JSON.stringify(text)} → ${result.problems[0].message}`);
  }
  assert.ok(parseBackup('{').problems[0].technical, 'JSON の解析エラーの詳細も残す');
});

test('parseBackup: データ形式のバージョン', () => {
  const newer = parse(fileOf([task()], { schemaVersion: 3 }));
  assert.equal(newer.ok, false);
  assert.match(newer.problems[0].message, /新しいバージョンの QuickTask/);
  for (const v of [0, -1, 1.5, '1', null, undefined]) {
    const result = parse(fileOf([task()], { schemaVersion: v }));
    assert.equal(result.ok, false, `schemaVersion=${v}`);
    assert.equal(result.problems[0].path, 'schemaVersion');
  }
});

test('parseBackup: エクスポート日時・アプリのバージョン・tasks・件数', () => {
  assert.equal(parse(fileOf([task()], { exportedAt: '2026-12-05' })).problems[0].path, 'exportedAt');
  assert.equal(parse(fileOf([task()], { exportedAt: undefined })).problems[0].path, 'exportedAt');
  assert.equal(parse(fileOf([task()], { appVersion: 1 })).problems[0].path, 'appVersion');
  assert.equal(parse(fileOf([task()], { appVersion: undefined })).ok, true, 'appVersion は省略可');
  assert.equal(parse(fileOf([], { tasks: {} })).problems.at(-1).path, 'tasks');
  assert.equal(parse(fileOf([], { tasks: undefined })).problems.at(-1).path, 'tasks');
  const mismatch = parse(fileOf([task(), task()], { taskCount: 3 }));
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.problems[0].message, /taskCount は 3 件、実際は 2 件/);
  assert.equal(parse(fileOf([task()], { taskCount: '1' })).problems[0].path, 'taskCount');
  assert.equal(parse(fileOf([])).ok, true, '0 件のファイルは正しい形式');
});

// ---------------------------------------------------------------------------
// インポート: 各タスクの検証（1 件でも不正なら取り込まない）
// ---------------------------------------------------------------------------

test('parseBackup: 不正なタスクが 1 件でもあれば取り込まず、何件目のどの項目かを示す', () => {
  const longTitle = 'あ'.repeat(LIMITS.title + 1);
  const cases = [
    [{ id: '' }, 'id', /ID の形式/],
    [{ id: 'a/b' }, 'id', /ID の形式/],
    [{ id: 123 }, 'id', /ID の形式/],
    [{ title: '' }, 'title', /空/],
    [{ title: '  前後に空白 ' }, 'title', /前後に空白/],
    [{ title: '改行\nあり' }, 'title', /改行/],
    [{ title: longTitle }, 'title', /200 文字を超えて/],
    [{ title: 1 }, 'title', /文字列ではありません/],
    [{ description: 'あ'.repeat(LIMITS.description + 1) }, 'description', /10000 文字を超えて/],
    [{ description: null }, 'description', /文字列ではありません/],
    [{ status: 'later' }, 'status', /不明なステータス/],
    [{ priority: 'urgent' }, 'priority', /不明な優先度/],
    [{ category: '' }, 'category', /形式が不正/],
    [{ category: 'あ'.repeat(LIMITS.category + 1) }, 'category', /50 文字を超えて/],
    [{ scheduledDate: '2026-02-30' }, 'scheduledDate', /日付が不正/],
    [{ dueDate: '2026/12/05' }, 'dueDate', /日付が不正/],
    [{ dueDate: '2028-02-29' }, null, null], // うるう年の 2/29 は正しい
    [{ dueDate: '2027-02-29' }, 'dueDate', /日付が不正/],
    [{ createdAt: '2026-12-05 10:00' }, 'createdAt', /作成日時/],
    [{ updatedAt: '2026-10-01T00:00:00.000Z' }, 'updatedAt', /作成日時より前/],
    [{ status: 'done', completedAt: null }, 'completedAt', /完了日時が不正/],
    [{ status: 'todo', completedAt: '2026-12-01T00:00:00.000Z' }, 'completedAt', /未完了タスクに完了日時/],
  ];
  for (const [overrides, field, message] of cases) {
    const tasks = [task(), task(overrides), task()];
    const result = parse(fileOf(tasks));
    if (field === null) {
      assert.equal(result.ok, true, JSON.stringify(overrides));
      continue;
    }
    assert.equal(result.ok, false, JSON.stringify(overrides));
    const problem = result.problems.find((p) => p.field === field);
    assert.ok(problem, `${JSON.stringify(overrides)} → ${JSON.stringify(result.problems)}`);
    assert.equal(problem.index, 1);
    assert.equal(problem.path, `tasks[1].${field}`);
    assert.match(problem.message, message);
  }
});

test('parseBackup: 項目の欠落・タスクでない要素・ID の重複', () => {
  const missing = task();
  delete missing.priority;
  delete missing.completedAt;
  const result = parse(fileOf([task(), missing]));
  assert.equal(result.ok, false);
  assert.deepEqual(result.problems.map((p) => [p.path, p.message]), [
    ['tasks[1].priority', '必須の項目がありません'],
    ['tasks[1].completedAt', '必須の項目がありません'],
  ]);

  for (const value of [null, 'タスク', 1, []]) {
    const r = parse(fileOf([task(), value]));
    assert.equal(r.problems[0].path, 'tasks[1]', JSON.stringify(value));
    assert.match(r.problems[0].message, /タスクの形式ではありません/);
  }

  const a = task();
  const dup = parse(fileOf([a, task(), { ...a, title: '別名' }]));
  assert.equal(dup.ok, false);
  assert.equal(dup.problems[0].path, 'tasks[2].id');
  assert.match(dup.problems[0].message, /1件目と同じ/);
});

test('parseBackup: 問題は最大 20 件まで返し、総数も返す', () => {
  const tasks = Array.from({ length: 30 }, () => task({ status: 'x' }));
  const result = parse(fileOf(tasks));
  assert.equal(result.ok, false);
  assert.equal(result.problems.length, MAX_REPORTED_ERRORS);
  assert.equal(result.total, 30);
});

test('parseBackup: 未知の項目は取り込まない（__proto__ などのキーも持ち込まない）', () => {
  const text = JSON.stringify(fileOf([task({ id: 'x-1' })])).replace('"id":"x-1"', '"id":"x-1","color":"red","__proto__":{"polluted":true}');
  const result = parseBackup(text);
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.backup.tasks[0]), TASK_FIELDS);
  assert.equal(result.backup.tasks[0].polluted, undefined);
  assert.equal({}.polluted, undefined);
});

test('describeProblem: 何件目・タスク名・項目・理由を 1 行に', () => {
  const result = parse(fileOf([task(), task({ title: '見積書の修正（A社）', dueDate: '2026-02-30' })]));
  assert.equal(describeProblem(result.problems[0]), '2件目「見積書の修正（A社）」の期限（dueDate）: 日付が不正です（"2026-02-30"）');
  const noTitle = parse(fileOf([task({ title: '' })]));
  assert.equal(describeProblem(noTitle.problems[0]), '1件目のタスク名（title）: タスク名が空です');
  const long = parse(fileOf([task({ title: 'あ'.repeat(40), status: 'x' })]));
  assert.match(describeProblem(long.problems[0]), /^1件目「あ{30}…」のステータス/);
  assert.equal(describeProblem({ path: 'taskCount', message: '件数が不正です' }), 'taskCount: 件数が不正です');
});

test('countByStatus: ステータスごとの件数', () => {
  assert.deepEqual(countByStatus([task({ status: 'inbox' }), task(), task(), task({ status: 'done', completedAt: NOW })]), { inbox: 1, todo: 2, doing: 0, waiting: 0, done: 1 });
});

// ---------------------------------------------------------------------------
// 取り込み計画（追加・マージ）
// ---------------------------------------------------------------------------

test('planMerge: 新しい ID は追加、同じ ID は更新日時が新しい方を採用', () => {
  const base = task();
  const older = task();
  const same = task();
  const current = [base, older, same];
  const incoming = [
    { ...base, title: '新しい方', updatedAt: '2026-12-01T00:00:00.000Z' }, // ファイルの方が新しい → 更新
    { ...older, title: '古い方', updatedAt: older.createdAt }, // 同じ更新日時 → 変更なし
    task({ id: 'new-1' }), // 新規
  ];
  // 現在の方が新しいもの
  current[2] = { ...same, title: 'このPCで編集', updatedAt: '2026-12-02T00:00:00.000Z' };
  incoming.push({ ...same });

  const plan = planMerge(current, incoming);
  assert.equal(plan.added, 1);
  assert.equal(plan.updated, 1);
  assert.equal(plan.unchanged, 2);
  assert.equal(plan.keptNewer, 1);
  assert.equal(plan.total, 4);
  assert.deepEqual(plan.toPut.map((t) => t.title), ['新しい方', incoming[2].title]);
});

test('planMerge: 保存されている側が不正な形式なら、ファイルの内容で置き換える', () => {
  const broken = { ...task(), status: 'unknown' };
  const plan = planMerge([broken], [{ ...broken, status: 'todo' }]);
  assert.equal(plan.updated, 1);
});

test('sameTask: 保存対象の項目がすべて同じか', () => {
  const a = task();
  assert.equal(sameTask(a, { ...a }), true);
  assert.equal(sameTask(a, { ...a, title: '変更' }), false);
});

// ---------------------------------------------------------------------------
// 最終バックアップの表示（FR-BK-10、決定 Q6）
// ---------------------------------------------------------------------------

test('backupStatus: 今日・昨日・N日前、7日以上で注意表示', () => {
  const today = '2026-12-05';
  const at = (iso) => backupStatus({ lastExportAt: iso, tasks: [], today });
  assert.equal(at('2026-12-04T23:00:00.000Z').label, '今日'); // 日本時間 12/5 08:00
  assert.equal(at('2026-12-04T01:00:00.000Z').label, '昨日');
  assert.deepEqual(at('2026-11-29T01:00:00.000Z'), { label: '6日前', stale: false, days: 6 });
  assert.deepEqual(at('2026-11-28T01:00:00.000Z'), { label: '7日前', stale: true, days: 7 });
  assert.equal(at('2026-12-10T01:00:00.000Z').label, '今日', '時計が戻った場合も負の日数にしない');
});

test('backupStatus: 未実施なら、一番古いタスクから 7 日以上で注意表示（使い始めは出さない）', () => {
  const today = '2026-12-05';
  assert.deepEqual(backupStatus({ lastExportAt: null, tasks: [], today }), { label: 'なし', stale: false, days: null });
  const recent = task({ createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' });
  assert.equal(backupStatus({ lastExportAt: null, tasks: [recent], today }).stale, false);
  const old = task({ createdAt: '2026-11-28T00:00:00.000Z', updatedAt: '2026-11-28T00:00:00.000Z' });
  assert.equal(backupStatus({ lastExportAt: null, tasks: [recent, old], today }).stale, true);
});

// ---------------------------------------------------------------------------
// タブ間同期のメッセージ
// ---------------------------------------------------------------------------

test('parseSyncMessage: 正しい形のメッセージだけを受け付ける', () => {
  assert.deepEqual(parseSyncMessage({ v: 1, type: 'tasks', ids: ['a', 'b'] }), { type: 'tasks', ids: ['a', 'b'] });
  assert.deepEqual(parseSyncMessage({ v: 1, type: 'reset' }), { type: 'reset' });
  assert.deepEqual(parseSyncMessage({ v: 1, type: 'meta' }), { type: 'meta' });
  for (const bad of [
    null, 'tasks', { type: 'tasks', ids: ['a'] }, { v: 2, type: 'reset' }, { v: 1, type: 'tasks' }, { v: 1, type: 'tasks', ids: [] },
    { v: 1, type: 'tasks', ids: [1] }, { v: 1, type: 'tasks', ids: ['x'.repeat(65)] }, { v: 1, type: 'tasks', ids: Array(1001).fill('a') },
    { v: 1, type: 'delete-all' },
  ]) {
    assert.equal(parseSyncMessage(bad), null, JSON.stringify(bad)?.slice(0, 60));
  }
});

// ---------------------------------------------------------------------------
// タスクの色・色の名前（2026-12-05 追加、データ形式 2）
// ---------------------------------------------------------------------------

test('データ形式 2: 色と色の名前を書き出し、読み戻せる', () => {
  const tasks = [task({ color: 'red' }), task({ color: 'blue', status: 'inbox' }), task()];
  const backup = createBackup(tasks, { appVersion: '0.2.0', now: NOW, colorLabels: { blue: '社内', red: '案件', bogus: 'x', pink: '  ' } });
  assert.equal(backup.schemaVersion, 2);
  assert.deepEqual(backup.colorLabels, { red: '案件', blue: '社内' }, '既知の色の名前だけを、色の並び順で');
  const result = parseBackup(serializeBackup(backup));
  assert.equal(result.ok, true);
  assert.deepEqual(result.backup.tasks.map((t) => t.color), ['red', 'blue', null]);
  assert.deepEqual(result.backup.colorLabels, { red: '案件', blue: '社内' });
  assert.deepEqual(createBackup([], { appVersion: '0.2.0', now: NOW }).colorLabels, {}, '名前がなければ空');
});

test('データ形式 1 のファイル（色の項目がない）は、色なしとして取り込める。色の名前は「ファイルにない」扱い', () => {
  const { color, ...v1task } = task({ title: '形式1のタスク' });
  const result = parse(fileOf([v1task], { schemaVersion: 1 }));
  assert.equal(result.ok, true);
  assert.equal(result.backup.tasks[0].color, null);
  assert.equal(result.backup.colorLabels, null);
});

test('データ形式 2 のファイルで、色がない・不明な色・不正な色の名前は取り込まない', () => {
  const { color, ...noColor } = task();
  const missing = parse(fileOf([noColor]));
  assert.equal(missing.ok, false);
  assert.deepEqual([missing.problems[0].field, missing.problems[0].message], ['color', '必須の項目がありません']);

  const unknown = parse(fileOf([task({ color: 'gold' })]));
  assert.equal(unknown.ok, false);
  assert.match(describeProblem(unknown.problems[0]), /の色（color）: 不明な色です（"gold"）/);

  for (const [labels, pattern] of [
    [['案件'], /色の名前の形式ではありません/],
    [{ gold: '案件' }, /不明な色です/],
    [{ red: 1 }, /文字列ではありません/],
    [{ red: ' 案件' }, /形式が不正です/],
    [{ red: '' }, /形式が不正です/],
    [{ red: 'あ'.repeat(21) }, /20 文字を超えています/],
  ]) {
    const result = parse(fileOf([task()], { colorLabels: labels }));
    assert.equal(result.ok, false, JSON.stringify(labels));
    assert.match(result.problems[0].message, pattern);
  }
});

test('mergeColorLabels: 上書きはファイルの名前、追加は今の名前を残して空いている色だけ補う。ファイルにない場合は今のまま', () => {
  const current = { red: '案件', blue: '社内' };
  const file = { red: 'A社', green: '個人' };
  assert.deepEqual(mergeColorLabels(current, file, 'replace'), { red: 'A社', green: '個人' });
  assert.deepEqual(mergeColorLabels(current, file, 'merge'), { red: '案件', green: '個人', blue: '社内' });
  assert.deepEqual(mergeColorLabels(current, null, 'replace'), current);
  assert.deepEqual(mergeColorLabels(null, null, 'merge'), {});
  assert.deepEqual(mergeColorLabels(null, {}, 'replace'), {});
});
