// Phase 2 E2E: カレンダー

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClean, closeSetup, makeTask, openApp, readStoredTasks, screenshot, seedTasks } from './helpers.mjs';

// 2026-12-03（木）10:00 JST を「今日」とする
const NOW = new Date('2026-12-03T10:00:00+09:00');

const cell = (date) => `.calendar-cell[data-date="${date}"]`;
const chips = (page, date) => page.$$eval(`${cell(date)} .calendar-chip-title`, (els) => els.map((e) => e.textContent));
const chip = (title) => `.calendar-chip:has(.calendar-chip-title:text-is("${title}"))`;
const stored = async (page, title) => (await readStoredTasks(page)).find((t) => t.title === title);
const sideRows = (page) => page.$$eval('.calendar-day-panel .task-title', (els) => els.map((e) => e.textContent));

async function openCalendar(tasks) {
  const app = await openApp({ time: NOW });
  await seedTasks(app.page, tasks);
  await app.page.click('.nav-item[href="#/calendar"]');
  await app.page.waitForSelector('.calendar-grid');
  return app;
}

test('カレンダー: 月表示に予定日（なければ期限日）でタスクを表示し、日付を選ぶと右に一覧を出す', async (t) => {
  const app = await openCalendar([
    makeTask({ title: '予定のみ', scheduledDate: '2026-12-05' }),
    makeTask({ title: '期限のみ', dueDate: '2026-12-05', priority: 'high' }),
    makeTask({ title: '両方', scheduledDate: '2026-12-04', dueDate: '2026-12-10' }),
    makeTask({ title: '完了', status: 'done', scheduledDate: '2026-12-05', completedAt: '2026-12-05T01:00:00.000Z' }),
    makeTask({ title: '低い', priority: 'low', scheduledDate: '2026-12-05' }),
    makeTask({ title: '超過', dueDate: '2026-12-01' }),
    makeTask({ title: '未設定', status: 'inbox' }),
  ]);
  t.after(() => app.close());
  const { page } = app;

  assert.equal(await page.textContent('.calendar-title'), '2026年12月');
  const dates = await page.$$eval('.calendar-cell', (els) => els.map((e) => e.dataset.date));
  assert.equal(dates.length, 35);
  assert.equal(dates[0], '2026-11-30');
  assert.equal(dates.at(-1), '2027-01-03');
  assert.deepEqual(await chips(page, '2026-12-05'), ['期限のみ', '予定のみ', '低い'], '1日 3 件まで（未完了 → 完了）');
  assert.equal(await page.textContent(`${cell('2026-12-05')} .calendar-more`), '+1件');
  assert.deepEqual(await chips(page, '2026-12-04'), ['両方']);
  assert.deepEqual(await chips(page, '2026-12-10'), [], '予定日があれば期限日には出さない');
  assert.match(await page.getAttribute(`${chip('期限のみ')} button`, 'aria-label'), /期限・優先度 高/);
  assert.ok(await page.locator(chip('超過')).evaluate((el) => el.classList.contains('is-overdue')));
  assert.ok(await page.locator(`${cell('2026-12-03')}`).evaluate((el) => el.classList.contains('is-today')));

  // 初期は今日を選択
  assert.match(await page.textContent('.calendar-day-panel .panel-title'), /^12月3日\(木\)（今日）0$/);
  await page.click(`${cell('2026-12-05')} .calendar-more`);
  assert.match(await page.textContent('.calendar-day-panel .panel-title'), /^12月5日\(土\)4$/);
  assert.deepEqual(await sideRows(page), ['期限のみ', '予定のみ', '低い', '完了']);
  assert.deepEqual(await page.$$eval('.calendar-undated .task-title', (els) => els.map((e) => e.textContent)), ['未設定']);

  // チップのクリックで詳細を開く
  await page.click(`${chip('両方')} button`);
  await page.waitForSelector('dialog.dialog-detail[open]');
  assert.equal(await page.inputValue('#detail-title'), '両方');
  await page.keyboard.press('Escape');
  await assertClean(t, app, assert);
});

test('カレンダー: 選んだ日に追加（予定日=その日・未着手）、ダブルクリックで入力欄へ', async (t) => {
  const app = await openCalendar([]);
  t.after(() => app.close());
  const { page } = app;
  await page.click(cell('2026-12-10'));
  assert.match(await page.textContent('.calendar-day-panel .panel-title'), /^12月10日\(木\)0$/);
  await page.fill('#calendar-add', '10日の作業');
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${cell('2026-12-10')} ${chip('10日の作業')}`);
  await closeSetup(page);
  const task = await stored(page, '10日の作業');
  assert.equal(task.status, 'todo');
  assert.equal(task.scheduledDate, '2026-12-10');
  assert.deepEqual(await sideRows(page), ['10日の作業']);

  await page.dblclick(cell('2026-12-11'));
  await page.waitForFunction(() => document.activeElement?.id === 'calendar-add');
  assert.match(await page.textContent('.calendar-day-panel .panel-title'), /^12月11日\(金\)0$/);
  await assertClean(t, app, assert);
});

test('カレンダー: ドラッグで予定日・期限を変更し、日付未設定のタスクに予定日を設定する', async (t) => {
  const app = await openCalendar([
    makeTask({ title: '予定のみ', scheduledDate: '2026-12-05' }),
    makeTask({ title: '期限のみ', dueDate: '2026-12-05' }),
    makeTask({ title: '期限あり', scheduledDate: '2026-12-04', dueDate: '2026-12-08' }),
    makeTask({ title: 'Inboxのタスク', status: 'inbox' }),
  ]);
  t.after(() => app.close());
  const { page } = app;
  const toast = () => page.waitForSelector('.toast').then((el) => el.textContent());

  await page.dragAndDrop(chip('予定のみ'), cell('2026-12-08'));
  await page.waitForSelector(`${cell('2026-12-08')} ${chip('予定のみ')}`);
  assert.equal((await stored(page, '予定のみ')).scheduledDate, '2026-12-08');
  assert.match(await toast(), /予定日を 12\/8\(火\) に変更しました/);

  await page.dragAndDrop(chip('期限のみ'), cell('2026-12-09'));
  await page.waitForSelector(`${cell('2026-12-09')} ${chip('期限のみ')}`);
  const dueOnly = await stored(page, '期限のみ');
  assert.equal(dueOnly.dueDate, '2026-12-09', '期限日で表示されているものは期限を変更');
  assert.equal(dueOnly.scheduledDate, null);
  await page.waitForFunction(() => /期限を 12\/9\(水\) に変更しました/.test(document.querySelector('.toast')?.textContent ?? ''));

  // 予定日が期限より後になる場合は注意を添える
  await page.dragAndDrop(chip('期限あり'), cell('2026-12-10'));
  await page.waitForSelector(`${cell('2026-12-10')} ${chip('期限あり')}`);
  await page.waitForFunction(() => /期限（12\/8\(火\)）より後/.test(document.querySelector('.toast')?.textContent ?? ''));

  // 日付未設定（右のパネル）からドラッグ → 予定日を設定し、Inbox は未着手へ
  await page.dragAndDrop('.calendar-undated .task-row:has-text("Inboxのタスク")', cell('2026-12-07'));
  await page.waitForSelector(`${cell('2026-12-07')} ${chip('Inboxのタスク')}`);
  const inbox = await stored(page, 'Inboxのタスク');
  assert.equal(inbox.scheduledDate, '2026-12-07');
  assert.equal(inbox.status, 'todo');
  assert.equal(await page.locator('.calendar-undated .task-row').count(), 0);
  await page.waitForFunction(() => /予定日を 12\/7\(月\) に設定しました/.test(document.querySelector('.toast')?.textContent ?? ''));

  // 週表示でも同じようにドラッグできる（12/7〜12/13 の週）
  await page.click('.segment-week');
  await page.waitForSelector('.calendar-grid.is-week');
  await page.click('button[aria-label="次の週"]');
  await page.waitForSelector(`${cell('2026-12-08')} ${chip('予定のみ')}`);
  await page.dragAndDrop(chip('予定のみ'), cell('2026-12-11'));
  await page.waitForSelector(`${cell('2026-12-11')} ${chip('予定のみ')}`);
  assert.equal((await stored(page, '予定のみ')).scheduledDate, '2026-12-11');
  await assertClean(t, app, assert);
});

test('カレンダー: 前後の月・週表示・「今日」', async (t) => {
  const app = await openCalendar([makeTask({ title: '年明け', scheduledDate: '2027-01-04' })]);
  t.after(() => app.close());
  const { page } = app;
  const first = () => page.getAttribute('.calendar-cell >> nth=0', 'data-date');

  await page.click('button[aria-label="次の月"]');
  assert.equal(await page.textContent('.calendar-title'), '2027年1月');
  assert.equal(await first(), '2026-12-28');
  assert.deepEqual(await chips(page, '2027-01-04'), ['年明け']);
  await page.click('button[aria-label="前の月"]');
  await page.click('button[aria-label="前の月"]');
  assert.equal(await page.textContent('.calendar-title'), '2026年11月');
  assert.equal(await page.locator('.calendar-cell').count(), 42, '11/1(日)始まりの月は 6 週');

  await page.click('.calendar-nav button:has-text("今日")');
  assert.equal(await page.textContent('.calendar-title'), '2026年12月');

  await page.click('.segment-week');
  assert.equal(await page.textContent('.calendar-title'), '2026年11月30日 〜 12月4日', '週表示は月〜金（決定 Q10）');
  assert.equal(await page.locator('.calendar-cell').count(), 5);
  await page.click('button[aria-label="次の週"]');
  assert.equal(await first(), '2026-12-07');
  await page.click('.segment-month');
  assert.equal(await page.textContent('.calendar-title'), '2026年12月');
  await assertClean(t, app, assert);
});

test('カレンダー: 矢印キーで日付を移動し、Enter で選択する', async (t) => {
  const app = await openCalendar([]);
  t.after(() => app.close());
  const { page } = app;
  const focused = () => page.evaluate(() => document.activeElement?.dataset.date);

  assert.equal(await page.getAttribute('.calendar-cell[tabindex="0"]', 'data-date'), '2026-12-03', 'Tab で入るのは選択中の日');
  await page.focus('.calendar-cell[tabindex="0"]');
  await page.keyboard.press('ArrowRight');
  assert.equal(await focused(), '2026-12-04');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(), '2026-12-11');
  await page.keyboard.press('Home');
  assert.equal(await focused(), '2026-12-07');
  await page.keyboard.press('Enter');
  assert.match(await page.textContent('.calendar-day-panel .panel-title'), /^12月7日\(月\)0$/);
  assert.equal(await page.getAttribute(cell('2026-12-07'), 'aria-selected'), 'true');

  // 月の外へ出ると表示する月も移る
  await page.keyboard.press('PageDown');
  await page.waitForFunction(() => document.activeElement?.dataset.date === '2027-01-07');
  assert.equal(await page.textContent('.calendar-title'), '2027年1月');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(() => document.activeElement?.dataset.date === '2026-12-24');
  assert.equal(await page.textContent('.calendar-title'), '2026年12月');
  await assertClean(t, app, assert);
});

test('カレンダー（週表示）: 月〜金。土日はタスクがある・今日・選んだ日のときだけ表示し、矢印キーは表示している日を移動する（決定 Q10）', async (t) => {
  const app = await openCalendar([makeTask({ title: '土曜の作業', scheduledDate: '2026-12-12' })]);
  t.after(() => app.close());
  const { page } = app;
  const days = () => page.$$eval('.calendar-cell', (els) => els.map((e) => e.dataset.date));
  const headers = () => page.$$eval('.calendar-weekday', (els) => els.map((e) => e.textContent).join(''));
  const focused = () => page.evaluate(() => document.activeElement?.dataset.date);

  // 月表示は 7 列のまま
  assert.equal(await headers(), '月火水木金土日');
  assert.deepEqual(await chips(page, '2026-12-12'), ['土曜の作業']);

  await page.click('.segment-week');
  await page.waitForSelector('.calendar-grid.is-week');
  assert.deepEqual(await days(), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
  assert.equal(await headers(), '月火水木金');

  // 金曜から → で次の週の月曜へ（土日を飛ばす）。次の週はタスクのある土曜を出す
  await page.focus(cell('2026-12-04'));
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.activeElement?.dataset.date === '2026-12-07');
  assert.deepEqual(await days(), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']);
  assert.equal(await headers(), '月火水木金土');
  assert.equal(await page.textContent('.calendar-title'), '2026年12月7日 〜 12月12日');
  await page.keyboard.press('End');
  assert.equal(await focused(), '2026-12-12', 'End は表示している最後の日（タスクのある土曜）');
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.activeElement?.dataset.date === '2026-12-18');
  assert.equal(await focused(), '2026-12-18', '次の週の土曜は出していないので金曜へ');
  await page.keyboard.press('End');
  assert.equal(await focused(), '2026-12-18');
  await page.keyboard.press('Home');
  assert.equal(await focused(), '2026-12-14');
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => document.activeElement?.dataset.date === '2026-12-12');
  assert.equal(await focused(), '2026-12-12', '前の週のタスクのある土曜へ（日曜は飛ばす）');

  // 土曜の作業を金曜へドラッグすると、その週の土曜は出さなくなる（選択中でなければ）
  await page.dragAndDrop(chip('土曜の作業'), cell('2026-12-11'));
  await page.waitForSelector(`${cell('2026-12-11')} ${chip('土曜の作業')}`);
  assert.deepEqual(await days(), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
  assert.equal(await page.locator('.calendar-cell[tabindex="0"]').count(), 1, 'Tab で入れるセルが残る（フォーカスしていた土曜が消えても）');
  await screenshot(page, '61-calendar-week-weekdays');
  await assertClean(t, app, assert);
});
