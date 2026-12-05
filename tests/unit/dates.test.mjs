import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, diffDays, dayOfWeek, startOfWeek, endOfWeek, startOfNextWeek,
  isValidDateKey, formatShortDate, formatLongDate, toDateKey, isWeekend, weekDaysToShow,
} from '../../src/domain/dates.js';

test('isValidDateKey: 実在する日付だけを受け付ける', () => {
  assert.equal(isValidDateKey('2026-12-03'), true);
  assert.equal(isValidDateKey('2028-02-29'), true, 'うるう年');
  assert.equal(isValidDateKey('2026-02-29'), false, '平年の2/29');
  assert.equal(isValidDateKey('2026-02-30'), false);
  assert.equal(isValidDateKey('2026-13-01'), false);
  assert.equal(isValidDateKey('2026-00-10'), false);
  assert.equal(isValidDateKey('2026-1-5'), false, 'ゼロ埋めなし');
  assert.equal(isValidDateKey('0002-12-05'), false, '範囲外の年（日付入力の途中経過）');
  assert.equal(isValidDateKey('3000-01-01'), false);
  assert.equal(isValidDateKey(null), false);
  assert.equal(isValidDateKey(20261203), false);
});

test('addDays / diffDays: 月末・年末・うるう年をまたぐ', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(diffDays('2026-12-03', '2026-12-01'), 2);
  assert.equal(diffDays('2027-01-01', '2026-12-31'), 1);
});

test('週の範囲は月曜〜日曜', () => {
  // 2026-12-03 は木曜
  assert.equal(dayOfWeek('2026-12-03'), 4);
  assert.equal(startOfWeek('2026-12-03'), '2026-11-30');
  assert.equal(endOfWeek('2026-12-03'), '2026-12-06');
  // 月曜・日曜当日
  assert.equal(startOfWeek('2026-11-30'), '2026-11-30');
  assert.equal(endOfWeek('2026-12-06'), '2026-12-06');
  assert.equal(startOfWeek('2026-12-06'), '2026-11-30');
  // 年をまたぐ週
  assert.equal(startOfWeek('2027-01-01'), '2026-12-28');
  assert.equal(startOfNextWeek('2026-12-03'), '2026-12-07');
  assert.equal(startOfNextWeek('2026-12-06'), '2026-12-07');
});

test('週の表示に出す日: 月〜金と、必要な土日だけ（決定 Q10）', () => {
  const week = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
  assert.deepEqual(week.map(isWeekend), [false, false, false, false, false, true, true]);
  assert.deepEqual(weekDaysToShow(week, () => false), week.slice(0, 5));
  assert.deepEqual(weekDaysToShow(week, (day) => day === '2026-12-06'), [...week.slice(0, 5), '2026-12-06']);
  assert.deepEqual(weekDaysToShow(week, () => true), week, '平日は keep に関係なく出す');
  const items = week.map((date, i) => ({ date, count: i === 5 ? 2 : 0 }));
  assert.deepEqual(
    weekDaysToShow(items, (day) => items.find((d) => d.date === day).count > 0, (d) => d.date).map((d) => d.date),
    [...week.slice(0, 5), '2026-12-05'],
  );
});

test('表示形式', () => {
  assert.equal(formatShortDate('2026-12-05', '2026-12-03'), '12/5(土)');
  assert.equal(formatShortDate('2027-01-05', '2026-12-03'), '2027/1/5(火)');
  assert.equal(formatLongDate('2026-12-03'), '12月3日(木)');
  assert.equal(toDateKey(new Date(2026, 0, 9)), '2026-01-09');
});
