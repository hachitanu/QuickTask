// タスクのデータ定義・検証・正規化（ブラウザ API に依存しない純粋関数）
//
// すべての書き込み（新規作成・更新・インポート）はこのモジュールを通し、
// 不正なデータが IndexedDB に入らないことを保証する。

import { isValidDateKey } from './dates.js';

export const STATUSES = ['inbox', 'todo', 'doing', 'waiting', 'done'];
export const STATUS_LABELS = { inbox: 'Inbox', todo: '未着手', doing: '進行中', waiting: '確認待ち', done: '完了' };

export const PRIORITIES = ['high', 'medium', 'low'];
export const PRIORITY_LABELS = { high: '高', medium: '中', low: '低' };
export const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

/**
 * タスクの色（2026-12-05 追加、決定 Q12）。null は色なし。
 * 色には利用者が名前（例: 「案件」「社内」）を付けられる（全タスク共通。colorLabels）。
 */
export const TASK_COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'];
/** 名前を付けていない色の呼び方 */
export const COLOR_NAMES = { red: '赤', orange: 'オレンジ', yellow: '黄', green: '緑', teal: '青緑', blue: '青', purple: '紫', pink: 'ピンク' };

export const LIMITS = { title: 200, description: 10_000, category: 50, colorLabel: 20 };

/** 保存・エクスポートの対象となる項目（これ以外は保存しない） */
export const TASK_FIELDS = [
  'id', 'title', 'description', 'status', 'priority', 'category', 'color',
  'scheduledDate', 'dueDate', 'createdAt', 'updatedAt', 'completedAt',
];

/** 利用者が編集できる項目 */
export const EDITABLE_FIELDS = ['title', 'description', 'status', 'priority', 'category', 'color', 'scheduledDate', 'dueDate'];

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const LINE_BREAK_RE = /[\r\n]/;

export class TaskValidationError extends Error {
  constructor(errors) {
    super(errors.map((e) => `${e.field}: ${e.message}`).join(' / '));
    this.name = 'TaskValidationError';
    this.errors = errors;
  }
}

/** 文字数（サロゲートペアを1文字として数える） */
export const charLength = (s) => [...s].length;

export function isValidIso(value) {
  return typeof value === 'string' && ISO_RE.test(value) && !Number.isNaN(Date.parse(value));
}

/**
 * タスクを検証し、問題の一覧を返す（問題がなければ空配列）。
 * @returns {{field: string, message: string}[]}
 */
export function validateTask(task) {
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });

  if (!task || typeof task !== 'object' || Array.isArray(task)) {
    fail('(task)', 'タスクの形式ではありません');
    return errors;
  }

  if (typeof task.id !== 'string' || !ID_RE.test(task.id)) fail('id', 'ID の形式が不正です');

  if (typeof task.title !== 'string') fail('title', 'タスク名が文字列ではありません');
  else if (task.title.trim() === '') fail('title', 'タスク名が空です');
  else if (task.title !== task.title.trim()) fail('title', 'タスク名の前後に空白があります');
  else if (LINE_BREAK_RE.test(task.title)) fail('title', 'タスク名に改行が含まれています');
  else if (charLength(task.title) > LIMITS.title) fail('title', `タスク名が ${LIMITS.title} 文字を超えています`);

  if (typeof task.description !== 'string') fail('description', '詳細説明が文字列ではありません');
  else if (charLength(task.description) > LIMITS.description) fail('description', `詳細説明が ${LIMITS.description} 文字を超えています`);

  if (!STATUSES.includes(task.status)) fail('status', `不明なステータスです（${JSON.stringify(task.status)}）`);
  if (!PRIORITIES.includes(task.priority)) fail('priority', `不明な優先度です（${JSON.stringify(task.priority)}）`);

  if (task.category !== null) {
    if (typeof task.category !== 'string') fail('category', 'カテゴリが文字列ではありません');
    else if (task.category.trim() === '' || task.category !== task.category.trim()) fail('category', 'カテゴリの形式が不正です（空、または前後に空白）');
    else if (LINE_BREAK_RE.test(task.category)) fail('category', 'カテゴリに改行が含まれています');
    else if (charLength(task.category) > LIMITS.category) fail('category', `カテゴリが ${LIMITS.category} 文字を超えています`);
  }

  if (task.color !== null && !TASK_COLORS.includes(task.color)) fail('color', `不明な色です（${JSON.stringify(task.color) ?? 'ありません'}）`);

  for (const field of ['scheduledDate', 'dueDate']) {
    const v = task[field];
    if (v !== null && !isValidDateKey(v)) fail(field, `日付が不正です（${JSON.stringify(v)}）`);
  }

  const createdOk = isValidIso(task.createdAt);
  const updatedOk = isValidIso(task.updatedAt);
  if (!createdOk) fail('createdAt', '作成日時が不正です');
  if (!updatedOk) fail('updatedAt', '更新日時が不正です');
  if (createdOk && updatedOk && Date.parse(task.updatedAt) < Date.parse(task.createdAt)) {
    fail('updatedAt', '更新日時が作成日時より前です');
  }

  if (task.status === 'done') {
    if (!isValidIso(task.completedAt)) fail('completedAt', '完了タスクの完了日時が不正です');
  } else if (task.completedAt !== null) {
    fail('completedAt', '未完了タスクに完了日時が設定されています');
  }

  return errors;
}

function assertValid(task) {
  const errors = validateTask(task);
  if (errors.length) throw new TaskValidationError(errors);
  return task;
}

/** タスク名の整形: 改行を空白に置換し、前後の空白を除去 */
export function cleanTitle(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

/** カテゴリの整形: 空なら null */
export function cleanCategory(value) {
  if (value === null || value === undefined) return null;
  const v = String(value).replace(/[\r\n]+/g, ' ').trim();
  return v === '' ? null : v;
}

function cleanDescription(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n');
}

/**
 * 新しいタスクを作る。タスク名以外は省略可能。
 * @param {object} input { title, description?, status?, priority?, category?, color?, scheduledDate?, dueDate? }
 * @param {{id: string, now: string}} ctx
 */
export function createTask(input, { id, now }) {
  const status = input.status ?? 'inbox';
  return assertValid({
    id,
    title: cleanTitle(input.title),
    description: cleanDescription(input.description),
    status,
    priority: input.priority ?? 'medium',
    category: cleanCategory(input.category),
    color: input.color ?? null,
    scheduledDate: input.scheduledDate ?? null,
    dueDate: input.dueDate ?? null,
    createdAt: now,
    updatedAt: now,
    completedAt: status === 'done' ? now : null,
  });
}

/**
 * 変更を適用した新しいタスクを返す。内容が変わらなければ元のオブジェクトをそのまま返す。
 * 完了日時はステータスに合わせて自動で設定・消去する。
 */
export function applyPatch(task, patch, now) {
  for (const key of Object.keys(patch)) {
    if (!EDITABLE_FIELDS.includes(key)) throw new TaskValidationError([{ field: key, message: '編集できない項目です' }]);
  }
  const next = { ...task };
  if ('title' in patch) next.title = cleanTitle(patch.title);
  if ('description' in patch) next.description = cleanDescription(patch.description);
  if ('status' in patch) next.status = patch.status;
  if ('priority' in patch) next.priority = patch.priority;
  if ('category' in patch) next.category = cleanCategory(patch.category);
  if ('color' in patch) next.color = patch.color || null;
  if ('scheduledDate' in patch) next.scheduledDate = patch.scheduledDate || null;
  if ('dueDate' in patch) next.dueDate = patch.dueDate || null;

  if (EDITABLE_FIELDS.every((f) => next[f] === task[f])) return task;

  if (next.status === 'done' && task.status !== 'done') next.completedAt = now;
  if (next.status !== 'done') next.completedAt = null;
  // 端末の時計が戻った場合でも「更新日時 ≥ 作成日時」を守る
  next.updatedAt = Date.parse(now) >= Date.parse(task.createdAt) ? now : task.createdAt;
  return assertValid(next);
}

// ---------------------------------------------------------------------------
// 色の名前（全タスク共通。meta ストアの colorLabels とバックアップに保存する）
// ---------------------------------------------------------------------------

/** 色の名前の整形: 改行を空白に置換し、前後の空白を除去 */
export const cleanColorLabel = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();

/**
 * 色の名前の一覧を検証する（{ red: '案件', blue: '社内' } の形。名前のない色は含めない）。
 * @returns {{field: string, message: string}[]}
 */
export function validateColorLabels(labels) {
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) return [{ field: 'colorLabels', message: '色の名前の形式ではありません' }];
  const errors = [];
  for (const [key, value] of Object.entries(labels)) {
    const field = `colorLabels.${key}`;
    if (!TASK_COLORS.includes(key)) errors.push({ field, message: '不明な色です' });
    else if (typeof value !== 'string') errors.push({ field, message: '名前が文字列ではありません' });
    else if (value === '' || value !== cleanColorLabel(value)) errors.push({ field, message: '名前の形式が不正です（空、前後に空白、または改行）' });
    else if (charLength(value) > LIMITS.colorLabel) errors.push({ field, message: `名前が ${LIMITS.colorLabel} 文字を超えています` });
  }
  return errors;
}

/** 入力された名前から保存する形を作る（空欄の色は名前なし。色の並び順にそろえる） */
export function normalizeColorLabels(input) {
  const out = {};
  for (const color of TASK_COLORS) {
    const label = cleanColorLabel(input?.[color]);
    if (label) out[color] = [...label].slice(0, LIMITS.colorLabel).join('');
  }
  return out;
}

/** 色の表示名: 名前があれば名前、なければ「赤」など */
export const colorLabel = (color, labels) => labels?.[color] || COLOR_NAMES[color] || '';
