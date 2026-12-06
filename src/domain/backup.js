// バックアップ（エクスポート・インポート）の形式・検証・取り込み計画
// ブラウザ API に依存しない純粋関数（TECHNICAL_DESIGN §5.5, §5.6）。
//
// インポートの原則: ファイル全体を検証し、1件でも不正があれば何も取り込まない（FR-BK-03）。
// 取り込むのは既知の項目だけ（未知の項目は除く）。

import { diffDays, isoToDateKey } from './dates.js';
import { isValidIso, normalizeColorLabels, STATUSES, TASK_COLORS, TASK_FIELDS, validateColorLabels, validateTask } from './task.js';

export const BACKUP_FORMAT = 'quicktask-backup';
/**
 * データ形式の版。
 * 1: 最初の形式
 * 2: 2026-12-05。タスクの色（color）と色の名前（colorLabels）を追加。1 のファイルは「色なし」として取り込める
 */
export const BACKUP_SCHEMA_VERSION = 2;
/** 取り込めるファイルの大きさの上限（5,000 件で約 2.5MB。余裕を見て 20MB） */
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
/** 画面に表示する問題の件数の上限（FR-BK-04） */
export const MAX_REPORTED_ERRORS = 20;
/** 最終バックアップからこの日数が経つと注意表示にする（決定 Q6） */
export const BACKUP_STALE_DAYS = 7;

export const FIELD_LABELS = {
  id: 'ID',
  title: 'タスク名',
  description: '詳細説明',
  status: 'ステータス',
  priority: '優先度',
  category: 'カテゴリ',
  color: '色',
  scheduledDate: '予定日',
  dueDate: '期限',
  createdAt: '作成日時',
  updatedAt: '更新日時',
  completedAt: '完了日時',
};

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const pad2 = (n) => String(n).padStart(2, '0');

/** 保存対象の項目だけを取り出す（未知の項目を除く。__proto__ などのキーも持ち込まない） */
export function pickTaskFields(task) {
  const out = {};
  for (const field of TASK_FIELDS) out[field] = task[field];
  return out;
}

/** 2 つのタスクの内容が同じか（保存対象の項目で比較） */
export function sameTask(a, b) {
  return TASK_FIELDS.every((field) => a[field] === b[field]);
}

// ---------------------------------------------------------------------------
// エクスポート
// ---------------------------------------------------------------------------

/**
 * バックアップの内容を作る。並び順は作成日時順（同じなら ID 順）で、毎回同じ順になる。
 * @param {object[]} tasks
 * @param {{appVersion: string, now: string, colorLabels?: object|null}} options now は ISO 日時 / colorLabels: 色の名前
 */
export function createBackup(tasks, { appVersion, now, colorLabels = null }) {
  const list = [...tasks]
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(pickTaskFields);
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion,
    exportedAt: now,
    taskCount: list.length,
    colorLabels: normalizeColorLabels(colorLabels),
    tasks: list,
  };
}

/** 人が読める形（整形済み）の JSON 文字列にする */
export function serializeBackup(backup) {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

/**
 * ファイル名 quicktask-backup-YYYYMMDD-HHmm.json（ローカル時刻）
 * @param {Date} date
 * @param {string} [suffix] 例: '-before-import'
 */
export function backupFileName(date, suffix = '') {
  const ymd = `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
  const hm = `${pad2(date.getHours())}${pad2(date.getMinutes())}`;
  return `quicktask-backup-${ymd}-${hm}${suffix}.json`;
}

// ---------------------------------------------------------------------------
// インポート: 検証
// ---------------------------------------------------------------------------

/**
 * @typedef {object} BackupProblem
 * @property {string} path 例: "tasks[3].dueDate"
 * @property {string} message なぜ不正か
 * @property {number} [index] 何件目か（0 始まり）
 * @property {string} [field] 項目名
 * @property {string|null} [title] そのタスクの名前（分かる場合）
 */

function fileProblem(path, message) {
  return { path, message };
}

function taskProblem(index, task, field, message) {
  return {
    path: field ? `tasks[${index}].${field}` : `tasks[${index}]`,
    index,
    field: field ?? null,
    title: isPlainObject(task) && typeof task.title === 'string' && task.title.trim() !== '' ? task.title : null,
    message,
  };
}

/**
 * バックアップファイルの内容（文字列）を検証する。
 * 成功: { ok: true, backup: { schemaVersion, appVersion, exportedAt, tasks, colorLabels } }
 *   （tasks は既知の項目だけのコピー。colorLabels はファイルにない場合 null。形式 1 のファイルのタスクは色なしとして扱う）
 * 失敗: { ok: false, problems: BackupProblem[]（最大 MAX_REPORTED_ERRORS 件）, total: 問題の総数 }
 * @param {string} text
 */
export function parseBackup(text) {
  const fail = (problems) => ({ ok: false, problems: problems.slice(0, MAX_REPORTED_ERRORS), total: problems.length });

  const source = typeof text === 'string' && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // BOM 付き UTF-8 も読む
  if (typeof source !== 'string' || source.trim() === '') return fail([fileProblem('(ファイル)', 'ファイルが空です')]);

  let data;
  try {
    data = JSON.parse(source);
  } catch (error) {
    const problem = fileProblem('(ファイル)', 'JSON として読めません。ファイルが壊れているか、QuickTask のバックアップファイルではありません');
    problem.technical = String(error?.message ?? error);
    return fail([problem]);
  }

  if (!isPlainObject(data)) return fail([fileProblem('(ファイル)', 'QuickTask のバックアップファイルではありません（全体の形式が違います）')]);
  if (data.format !== BACKUP_FORMAT) {
    return fail([fileProblem('format', `QuickTask のバックアップファイルではありません（format が ${JSON.stringify(data.format) ?? 'ありません'}）`)]);
  }

  const problems = [];
  if (!Number.isInteger(data.schemaVersion) || data.schemaVersion < 1) {
    problems.push(fileProblem('schemaVersion', `データ形式のバージョンが不正です（${JSON.stringify(data.schemaVersion) ?? 'ありません'}）`));
  } else if (data.schemaVersion > BACKUP_SCHEMA_VERSION) {
    return fail([
      fileProblem(
        'schemaVersion',
        `新しいバージョンの QuickTask で作られたファイルです（データ形式 ${data.schemaVersion}。この QuickTask は ${BACKUP_SCHEMA_VERSION} まで対応）。QuickTask を新しい版にしてから取り込んでください`,
      ),
    ]);
  }
  if (!isValidIso(data.exportedAt)) problems.push(fileProblem('exportedAt', 'エクスポート日時が不正です'));
  if (hasOwn(data, 'appVersion') && (typeof data.appVersion !== 'string' || data.appVersion.length > 50)) {
    problems.push(fileProblem('appVersion', 'アプリのバージョンの形式が不正です'));
  }
  if (!Array.isArray(data.tasks)) {
    problems.push(fileProblem('tasks', 'タスクの一覧（tasks）がありません'));
    return fail(problems);
  }
  if (data.taskCount !== data.tasks.length) {
    problems.push(
      fileProblem(
        'taskCount',
        Number.isInteger(data.taskCount)
          ? `件数が一致しません（taskCount は ${data.taskCount} 件、実際は ${data.tasks.length} 件）。ファイルが途中で切れているか、編集された可能性があります`
          : `件数（taskCount）が不正です（${JSON.stringify(data.taskCount) ?? 'ありません'}）`,
      ),
    );
  }

  if (hasOwn(data, 'colorLabels')) {
    for (const error of validateColorLabels(data.colorLabels)) problems.push(fileProblem(error.field, `色の名前: ${error.message}`));
  }

  // 形式 1 のファイルには色の項目がない → 色なしとして扱う
  const upgrade = (task) => (data.schemaVersion === 1 && isPlainObject(task) && !hasOwn(task, 'color') ? { ...task, color: null } : task);
  const tasks = data.tasks.map(upgrade);

  const firstIndexById = new Map();
  tasks.forEach((task, index) => {
    if (!isPlainObject(task)) {
      problems.push(taskProblem(index, task, null, 'タスクの形式ではありません'));
      return;
    }
    const missing = TASK_FIELDS.filter((field) => !hasOwn(task, field));
    for (const field of missing) problems.push(taskProblem(index, task, field, '必須の項目がありません'));
    for (const error of validateTask(task)) {
      if (!missing.includes(error.field)) problems.push(taskProblem(index, task, error.field, error.message));
    }
    if (typeof task.id === 'string') {
      if (firstIndexById.has(task.id)) {
        problems.push(taskProblem(index, task, 'id', `ID が重複しています（${firstIndexById.get(task.id) + 1}件目と同じ）`));
      } else {
        firstIndexById.set(task.id, index);
      }
    }
  });

  if (problems.length) return fail(problems);
  return {
    ok: true,
    backup: {
      schemaVersion: data.schemaVersion,
      appVersion: typeof data.appVersion === 'string' ? data.appVersion : null,
      exportedAt: data.exportedAt,
      tasks: tasks.map(pickTaskFields),
      colorLabels: hasOwn(data, 'colorLabels') ? normalizeColorLabels(data.colorLabels) : null,
    },
  };
}

/**
 * 取り込み後の色の名前。
 * - ファイルに色の名前がない（形式 1）: 今の名前のまま
 * - 上書き（置換）: ファイルの名前にする
 * - 追加（マージ）: 今の名前を残し、名前のない色だけファイルの名前を使う
 */
export function mergeColorLabels(current, incoming, mode) {
  const now = normalizeColorLabels(current);
  if (!incoming) return now;
  const file = normalizeColorLabels(incoming);
  if (mode === 'replace') return file;
  const out = {};
  for (const color of TASK_COLORS) {
    const label = now[color] ?? file[color];
    if (label) out[color] = label;
  }
  return out;
}

/** 問題を 1 行の文にする: "4件目「見積書の修正」の期限（dueDate）: 日付が不正です（…）" */
export function describeProblem(problem) {
  if (problem.index === undefined) return `${problem.path}: ${problem.message}`;
  const title = problem.title ? `「${problem.title.length > 30 ? `${[...problem.title].slice(0, 30).join('')}…` : problem.title}」` : '';
  const field = problem.field ? `の${FIELD_LABELS[problem.field] ?? problem.field}（${problem.field}）` : '';
  return `${problem.index + 1}件目${title}${field}: ${problem.message}`;
}

/** ステータスごとの件数 */
export function countByStatus(tasks) {
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const task of tasks) counts[task.status]++;
  return counts;
}

// ---------------------------------------------------------------------------
// インポート: 取り込み計画
// ---------------------------------------------------------------------------

const time = (iso) => Date.parse(iso);

/**
 * 追加（マージ）の計画。同じ ID は更新日時が新しい方を採用する（TECHNICAL_DESIGN §5.6）。
 * 保存されている側が不正な形式（表示していないデータ）の場合は、ファイルの内容で置き換える。
 * @param {object[]} current 保存されているタスク
 * @param {object[]} incoming ファイルのタスク（検証済み）
 * @returns {{toPut: object[], added: number, updated: number, unchanged: number, keptNewer: number, total: number}}
 *   keptNewer: 変更なしのうち、このPCの方が新しいため採用しなかった件数 / total: 取り込み後の件数
 */
export function planMerge(current, incoming) {
  const byId = new Map(current.map((task) => [task.id, task]));
  const toPut = [];
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  let keptNewer = 0;
  for (const task of incoming) {
    const existing = byId.get(task.id);
    if (!existing) {
      added++;
      toPut.push(task);
    } else if (validateTask(existing).length > 0 || time(task.updatedAt) > time(existing.updatedAt)) {
      updated++;
      toPut.push(task);
    } else {
      unchanged++;
      if (time(task.updatedAt) < time(existing.updatedAt)) keptNewer++;
    }
  }
  return { toPut, added, updated, unchanged, keptNewer, total: current.length + added };
}

// ---------------------------------------------------------------------------
// 最終バックアップの表示（FR-BK-10）
// ---------------------------------------------------------------------------

/**
 * サイドバーに出す最終バックアップの状態。
 * - バックアップ済み: 「今日」「昨日」「N日前」。7日以上で注意表示
 * - 未実施: 「なし」。一番古いタスクの登録から 7 日以上経っていれば注意表示
 *   （使い始めた直後から注意を出さないため）
 * @param {{lastExportAt: string|null, tasks: object[], today: string}} input
 * @returns {{label: string, stale: boolean, days: number|null}}
 */
export function backupStatus({ lastExportAt, tasks, today }) {
  if (lastExportAt && isValidIso(lastExportAt)) {
    const days = Math.max(0, diffDays(today, isoToDateKey(lastExportAt)));
    const label = days === 0 ? '今日' : days === 1 ? '昨日' : `${days}日前`;
    return { label, stale: days >= BACKUP_STALE_DAYS, days };
  }
  let oldest = null;
  for (const task of tasks) if (oldest === null || task.createdAt < oldest) oldest = task.createdAt;
  const stale = oldest !== null && diffDays(today, isoToDateKey(oldest)) >= BACKUP_STALE_DAYS;
  return { label: 'なし', stale, days: null };
}
