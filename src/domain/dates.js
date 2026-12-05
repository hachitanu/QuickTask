// 日付ユーティリティ（ブラウザ API に依存しない純粋関数）
//
// 予定日・期限は時刻を持たない「日付キー」 "YYYY-MM-DD"（ローカル日付）で扱う。
// 日付計算は UTC 上で行い、夏時間やタイムゾーンの影響で日付がずれないようにする。

const DAY_MS = 86_400_000;
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

export const MIN_DATE_KEY = '1900-01-01';
export const MAX_DATE_KEY = '2999-12-31';

const pad2 = (n) => String(n).padStart(2, '0');

/** Date（ローカル時刻）→ "YYYY-MM-DD" */
export function toDateKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 現在のローカル日付キー */
export function todayKey(now = new Date()) {
  return toDateKey(now);
}

/** 実在する日付で、かつ 1900〜2999 年の範囲にある日付キーか */
export function isValidDateKey(value) {
  if (typeof value !== 'string') return false;
  const m = DATE_KEY_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (value < MIN_DATE_KEY || value > MAX_DATE_KEY) return false;
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function keyToUtc(key) {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function utcToKey(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function addDays(key, days) {
  return utcToKey(keyToUtc(key) + days * DAY_MS);
}

/** a − b の日数 */
export function diffDays(a, b) {
  return Math.round((keyToUtc(a) - keyToUtc(b)) / DAY_MS);
}

/** 0=日曜 … 6=土曜 */
export function dayOfWeek(key) {
  return new Date(keyToUtc(key)).getUTCDay();
}

/** 土曜・日曜か */
export function isWeekend(key) {
  const dow = dayOfWeek(key);
  return dow === 0 || dow === 6;
}

/**
 * 週の表示に出す日（2026-12-05 決定 Q10）: 月〜金と、表示が必要な土日だけ。
 * 土日は keep(day) が true のとき（その日にタスクがある・今日・選択中の日）だけ出し、隠れて見落とさないようにする。
 * @template T
 * @param {T[]} items 日付キー、または日付を持つ項目
 * @param {(day: string) => boolean} keep
 * @param {(item: T) => string} [dateOf]
 * @returns {T[]}
 */
export function weekDaysToShow(items, keep, dateOf = (item) => /** @type {string} */ (item)) {
  return items.filter((item) => {
    const day = dateOf(item);
    return !isWeekend(day) || keep(day);
  });
}

/** 週の初日（weekStartsOn: 0=日曜, 1=月曜） */
export function startOfWeek(key, weekStartsOn = 1) {
  return addDays(key, -((dayOfWeek(key) - weekStartsOn + 7) % 7));
}

export function endOfWeek(key, weekStartsOn = 1) {
  return addDays(startOfWeek(key, weekStartsOn), 6);
}

/** 次の週の初日（「来週」ボタン用） */
export function startOfNextWeek(key, weekStartsOn = 1) {
  return addDays(startOfWeek(key, weekStartsOn), 7);
}

/** ISO 日時 → その瞬間のローカル日付キー */
export function isoToDateKey(iso) {
  return toDateKey(new Date(iso));
}

export function weekdayLabel(key) {
  return WEEKDAYS[dayOfWeek(key)];
}

/** "12/5(金)"。今日と年が違う場合は "2027/1/5(火)" */
export function formatShortDate(key, today) {
  const [y, m, d] = key.split('-').map(Number);
  const base = `${m}/${d}(${weekdayLabel(key)})`;
  return today && key.slice(0, 4) !== today.slice(0, 4) ? `${y}/${base}` : base;
}

/** "12月3日(木)" */
export function formatLongDate(key) {
  const [, m, d] = key.split('-').map(Number);
  return `${m}月${d}日(${weekdayLabel(key)})`;
}

/** ISO 日時 → "2026/12/03 10:12"（ローカル時刻） */
export function formatDateTime(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// ---- 月・週（カレンダー・週ストリップ用） ----

/** その月の日数（month: 1〜12） */
export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function startOfMonth(key) {
  return `${key.slice(0, 8)}01`;
}

export function endOfMonth(key) {
  const [y, m] = key.split('-').map(Number);
  return `${key.slice(0, 8)}${pad2(daysInMonth(y, m))}`;
}

/** n か月後の同じ日（存在しない日は月末に合わせる。1/31 + 1か月 → 2/28） */
export function addMonths(key, months) {
  const [y, m, d] = key.split('-').map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  return `${year}-${pad2(month)}-${pad2(Math.min(d, daysInMonth(year, month)))}`;
}

/** 月表示の範囲: その月を含む週の初日〜最終日（4〜6週） */
export function monthGridRange(key, weekStartsOn = 1) {
  return { start: startOfWeek(startOfMonth(key), weekStartsOn), end: endOfWeek(endOfMonth(key), weekStartsOn) };
}

/** start〜end（両端を含む）の日付キーの配列 */
export function eachDay(start, end) {
  const days = [];
  for (let day = start; day <= end; day = addDays(day, 1)) days.push(day);
  return days;
}

/** "2026年12月" */
export function formatMonthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return `${y}年${m}月`;
}

/** 週の範囲 "2026年11月30日 〜 12月6日"（年をまたぐ場合は両方に年を付ける） */
export function formatWeekRangeLabel(start, end) {
  const [y1, m1, d1] = start.split('-').map(Number);
  const [y2, m2, d2] = end.split('-').map(Number);
  return y1 === y2 ? `${y1}年${m1}月${d1}日 〜 ${m2}月${d2}日` : `${y1}年${m1}月${d1}日 〜 ${y2}年${m2}月${d2}日`;
}
