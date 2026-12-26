// Phase 2 E2E: 今日・今週

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClean, closeSetup, makeTask, openApp, readStoredTasks, screenshot, seedTasks } from './helpers.mjs';

// 2026-12-03（木）10:00 JST を「今日」とする。今週 = 11/30(月)〜12/6(日)
const NOW = new Date('2026-12-03T10:00:00+09:00');

const rows = (page, selector) => page.$$eval(`${selector} .task-row .task-title`, (els) => els.map((e) => e.textContent));
const groups = (page, selector) =>
  page.$$eval(`${selector} .task-group`, (els) =>
    els.map((g) => [g.querySelector('.group-label')?.textContent ?? '', [...g.querySelectorAll('.task-title')].map((e) => e.textContent)]),
  );
const strip = (page) => page.$$eval('.strip-day', (els) => els.map((e) => [e.dataset.date, e.querySelector('.strip-count').textContent, e.classList.contains('has-overdue')]));

async function openPlanner(tasks) {
  const app = await openApp({ time: NOW });
  await seedTasks(app.page, tasks);
  await app.page.click('.nav-item[href="#/planner"]');
  await app.page.waitForSelector('.week-strip');
  return app;
}

const plannerTasks = () => [
  makeTask({ title: '超過', dueDate: '2026-12-01', priority: 'high' }),
  makeTask({ title: '持ち越し', scheduledDate: '2026-12-02' }),
  makeTask({ title: '今日', scheduledDate: '2026-12-03' }),
  makeTask({ title: '明日', scheduledDate: '2026-12-04' }),
  makeTask({ title: '日曜', dueDate: '2026-12-06' }),
  makeTask({ title: '来週', scheduledDate: '2026-12-08' }),
  makeTask({ title: '未設定', status: 'inbox' }),
  makeTask({ title: '今日完了', status: 'done', scheduledDate: '2026-12-03', completedAt: '2026-12-03T01:00:00.000Z' }),
  makeTask({ title: '昨日完了', status: 'done', completedAt: '2026-12-02T01:00:00.000Z' }),
];

test('今日・今週: 期限超過／今日／今週（曜日別）／日付未設定と、週ストリップの件数', async (t) => {
  const app = await openPlanner(plannerTasks());
  t.after(() => app.close());
  const { page } = app;
  assert.deepEqual(await groups(page, '.panel-today'), [['期限超過1', ['超過']], ['今日2', ['持ち越し', '今日']]]);
  assert.deepEqual(await groups(page, '.panel-week'), [['明日12月4日(金)1', ['明日']], ['12月6日(日)1', ['日曜']]]);
  assert.deepEqual(await rows(page, '.panel-undated'), ['未設定']);
  assert.equal(await page.textContent('.panel-week .panel-sub'), '明日〜12/6(日)');
  assert.deepEqual(await strip(page), [
    ['2026-11-30', '', false],
    ['2026-12-01', '1', true],
    ['2026-12-02', '1', false],
    ['2026-12-03', '3', true],
    ['2026-12-04', '1', false],
    // 土曜はタスクがないので出さない。日曜は期限のタスクがあるので出す（決定 Q10）
    ['2026-12-06', '1', false],
  ]);
  assert.ok(await page.locator('.strip-day[data-date="2026-12-03"]').evaluate((el) => el.classList.contains('is-today')));
  assert.equal(await page.textContent('.week-strip-range'), '2026年11月30日 〜 12月6日');

  // 完了を表示
  await page.check('.toggle input');
  await page.waitForSelector('.panel-today .is-done-group');
  assert.deepEqual(await rows(page, '.panel-today .is-done-group'), ['今日完了']);
  await assertClean(t, app, assert);
});

test('今日・今週: 日付を選ぶとその日だけにし、もう一度押すか「すべて表示に戻る」で戻る', async (t) => {
  const app = await openPlanner(plannerTasks());
  t.after(() => app.close());
  const { page } = app;

  await page.click('.strip-day[data-date="2026-12-04"]');
  await page.waitForSelector('.panel-day');
  assert.equal(await page.getAttribute('.strip-day[data-date="2026-12-04"]', 'aria-pressed'), 'true');
  assert.match(await page.textContent('.panel-day .panel-title'), /^12月4日\(金\) のタスク1$/);
  assert.deepEqual(await rows(page, '.panel-day'), ['明日']);
  await page.click('.strip-day[data-date="2026-12-04"]');
  await page.waitForSelector('.panel-today');

  await page.click('.strip-day[data-date="2026-12-03"]');
  assert.deepEqual(await groups(page, '.panel-day'), [['期限超過1', ['超過']], ['今日2', ['持ち越し', '今日']]], '今日を選ぶと 期限超過＋今日');

  // 過去の日: 完了を表示すると、その日に完了したタスクも出る
  await page.click('.strip-day[data-date="2026-12-02"]');
  assert.deepEqual(await rows(page, '.panel-day'), ['持ち越し']);
  await page.check('.toggle input');
  await page.waitForSelector('.panel-day .is-done-group');
  assert.deepEqual(await rows(page, '.panel-day .is-done-group'), ['昨日完了']);

  await page.click('button:has-text("すべて表示に戻る")');
  await page.waitForSelector('.panel-today');
  assert.equal(await page.locator('.strip-day[aria-pressed="true"]').count(), 0);
  await assertClean(t, app, assert);
});

test('今日・今週: 前後の週・日付指定・「今日」で戻る（画面を切り替えても選択を保つ）', async (t) => {
  const app = await openPlanner([makeTask({ title: '来週の作業', scheduledDate: '2026-12-08' }), makeTask({ title: '年明け', scheduledDate: '2027-01-15' })]);
  t.after(() => app.close());
  const { page } = app;
  const firstDay = () => page.getAttribute('.strip-day >> nth=0', 'data-date');

  await page.click('button[aria-label="次の週"]');
  assert.equal(await firstDay(), '2026-12-07');
  assert.equal(await page.textContent('.strip-day[data-date="2026-12-08"] .strip-count'), '1');
  await page.click('button[aria-label="前の週"]');
  await page.click('button[aria-label="前の週"]');
  assert.equal(await firstDay(), '2026-11-23');

  await page.fill('.date-pick input', '2027-01-15');
  await page.waitForSelector('.panel-day');
  assert.equal(await firstDay(), '2027-01-11');
  assert.match(await page.textContent('.panel-day .panel-title'), /^1月15日\(金\) のタスク1$/);
  assert.deepEqual(await rows(page, '.panel-day'), ['年明け']);
  assert.equal(await page.textContent('.week-strip-range'), '2027年1月11日 〜 1月15日', '土日にタスクがない週は月〜金');

  // 画面を切り替えて戻っても選択を保つ
  await page.click('.nav-item[href="#/dashboard"]');
  await page.click('.nav-item[href="#/planner"]');
  await page.waitForSelector('.panel-day');
  assert.equal(await firstDay(), '2027-01-11');

  await page.click('.week-strip-tools button:has-text("今日")');
  await page.waitForSelector('.panel-today');
  assert.equal(await firstDay(), '2026-11-30');
  assert.equal(await page.isDisabled('.week-strip-tools button:has-text("今日")'), true);
  await assertClean(t, app, assert);
});

test('今日・今週: 選んだ日に追加すると 予定日=その日・未着手 で登録され、続けて入力できる', async (t) => {
  const app = await openPlanner([]);
  t.after(() => app.close());
  const { page } = app;

  // 土曜はタスクがないので週ストリップに出ない。「日付を指定」で選ぶと表示する
  assert.equal(await page.locator('.strip-day[data-date="2026-12-05"]').count(), 0);
  await page.fill('.date-pick input', '2026-12-05');
  await page.waitForSelector('.strip-day[data-date="2026-12-05"][aria-pressed="true"]');
  await page.click('.panel-day button:has-text("この日に追加")');
  const input = '#planner-add-2026-12-05';
  await page.waitForFunction(() => document.activeElement?.id === 'planner-add-2026-12-05', null, { timeout: 2000 });
  await page.fill(input, '土曜の作業');
  await page.keyboard.press('Enter');
  await page.waitForFunction((sel) => document.querySelector(sel).value === '', input);
  await closeSetup(page);
  await page.fill(input, '土曜の作業2');
  await page.keyboard.press('Enter');
  await page.waitForFunction((sel) => document.querySelector(sel).value === '', input);
  await closeSetup(page);
  assert.deepEqual(await rows(page, '.panel-day'), ['土曜の作業', '土曜の作業2']);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'planner-add-2026-12-05', '続けて入力できる');
  const stored = (await readStoredTasks(page)).map((t) => [t.title, t.status, t.scheduledDate]).sort();
  assert.deepEqual(stored, [['土曜の作業', 'todo', '2026-12-05'], ['土曜の作業2', 'todo', '2026-12-05']]);
  assert.equal(await page.textContent('.strip-day[data-date="2026-12-05"] .strip-count'), '2');

  // 空のまま Enter では登録しない。Escape で閉じる
  await page.keyboard.press('Enter');
  assert.equal((await readStoredTasks(page)).length, 2);
  await page.keyboard.press('Escape');
  await page.waitForSelector(input, { state: 'detached' });

  // すべて表示の「今日に追加」は今日の予定になる
  await page.click('button:has-text("すべて表示に戻る")');
  await page.click('.panel-today button:has-text("今日に追加")');
  await page.fill('#planner-add-2026-12-03', '今日の作業');
  await page.keyboard.press('Enter');
  await closeSetup(page);
  await page.waitForSelector('.panel-today .task-row');
  assert.deepEqual(await rows(page, '.panel-today'), ['今日の作業']);
  await assertClean(t, app, assert);
});

test('今日・今週: 日付未設定が 10 件を超えると折りたたんで表示する', async (t) => {
  const app = await openPlanner(Array.from({ length: 12 }, (_, i) => makeTask({ title: `未設定${i + 1}`, status: 'inbox' })));
  t.after(() => app.close());
  const { page } = app;
  assert.equal(await page.textContent('.panel-undated .panel-count'), '12');
  assert.equal(await page.locator('.panel-undated .task-row').count(), 0);
  await page.click('.panel-undated button:has-text("表示する")');
  assert.equal(await page.locator('.panel-undated .task-row').count(), 12);
  await assertClean(t, app, assert);
});

test('今日・今週: 週ストリップは月〜金。土日はタスクがある・今日・選んだ日のときだけ表示する（決定 Q10）', async (t) => {
  // 今日が土曜の場合
  const app = await openApp({ time: new Date('2026-12-05T10:00:00+09:00') });
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, [makeTask({ title: '次の日曜', scheduledDate: '2026-12-13' })]);
  await page.click('.nav-item[href="#/planner"]');
  await page.waitForSelector('.week-strip');
  const days = () => page.$$eval('.strip-day', (els) => els.map((e) => e.dataset.date));
  assert.deepEqual(await days(), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'], '今日（土曜）は出す');
  assert.ok(await page.locator('.strip-day[data-date="2026-12-05"]').evaluate((el) => el.classList.contains('is-today')));
  assert.equal(await page.getAttribute('.strip-days', 'style'), '--days: 6;');

  await page.click('button[aria-label="次の週"]');
  assert.deepEqual(await days(), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-13'], 'タスクのある日曜は出す');
  assert.equal(await page.textContent('.week-strip-range'), '2026年12月7日 〜 12月13日');
  await page.click('button[aria-label="次の週"]');
  assert.deepEqual(await days(), ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
  assert.equal(await page.textContent('.week-strip-range'), '2026年12月14日 〜 12月18日');
  await screenshot(page, '60-planner-weekdays');
  await assertClean(t, app, assert);
});
