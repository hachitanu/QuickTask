// 今日のタスクのやる順（2026-12-05 追加、決定 Q13）
// ダッシュボードの「今日のタスク」と、今日・今週の「今日」で、ドラッグか Shift+↑/↓ で並べ替える。順番はその日だけ有効。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_URL, assertClean, closeSetup, makeTask, openApp, readStoredTasks, screenshot, seedTasks, waitReady } from './helpers.mjs';

// 2026-12-03（木）10:00 JST を「今日」とする
const NOW = new Date('2026-12-03T10:00:00+09:00');

const TASKS = () => [
  makeTask({ id: 'o-1', title: '期限切れの請求書', dueDate: '2026-12-01' }),
  makeTask({ id: 't-1', title: '朝会の資料', scheduledDate: '2026-12-03', priority: 'high' }),
  makeTask({ id: 't-2', title: '見積書の確認', scheduledDate: '2026-12-03' }),
  makeTask({ id: 't-3', title: '経費精算', dueDate: '2026-12-03', priority: 'low' }),
  makeTask({ id: 'w-1', title: '来週の準備', scheduledDate: '2026-12-04' }),
];

/** パネルの今日のタスクの並び（ID） */
const order = (page, panel = '.panel-today') =>
  page.$$eval(`${panel} .today-list .task-row`, (rows) => rows.map((r) => r.dataset.taskId));
const groupLabels = (page, panel = '.panel-today') =>
  page.$$eval(`${panel} .today-list .group-label`, (els) =>
    els.map((e) => [...e.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim()),
  );
const focusedId = (page) => page.evaluate(() => document.activeElement?.closest('[data-task-id]')?.dataset.taskId ?? null);
const storedOrder = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('quicktask');
        req.onsuccess = () => {
          const get = req.result.transaction('meta').objectStore('meta').get('todayOrder');
          get.onsuccess = () => {
            req.result.close();
            resolve(get.result?.value ?? null);
          };
        };
      }),
  );

async function goTo(page, route) {
  await page.evaluate((r) => {
    location.hash = `#/${r}`;
  }, route);
  await page.waitForSelector(`.content[data-route="${route}"]`);
}

test('やる順: Shift+↑/↓ で並べ替えると 1 つの「やる順」の一覧になり、保存され、今日・今週にも同じ順で出る', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, TASKS());

  // 並べ替える前: これまでどおり 期限超過／今日 に分けた自動の並び
  assert.deepEqual(await groupLabels(page), ['期限超過', '今日']);
  assert.deepEqual(await order(page), ['o-1', 't-1', 't-2', 't-3']);
  assert.equal(await page.getAttribute('.panel-today [data-task-id="t-3"] .task-row-main', 'aria-keyshortcuts'), 'Shift+ArrowUp Shift+ArrowDown Delete');

  // 経費精算を 1 つ上へ
  await page.focus('.panel-today [data-task-id="t-3"] .task-row-main');
  await page.keyboard.press('Shift+ArrowUp');
  await page.waitForSelector('.panel-today .today-order');
  assert.deepEqual(await groupLabels(page), ['やる順']);
  assert.deepEqual(await order(page), ['o-1', 't-1', 't-3', 't-2']);
  assert.equal(await focusedId(page), 't-3', '移したタスクにフォーカスが残る');
  assert.equal(await page.textContent('.panel-today .today-list > .visually-hidden'), '「経費精算」を 3 番目に移動しました（全 4 件）');

  // 期限超過より上にも置ける。先頭でさらに ↑ しても変わらない
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  await page.waitForFunction(() => document.querySelector('.panel-today .task-row')?.dataset.taskId === 't-3');
  await page.keyboard.press('Shift+ArrowUp');
  assert.deepEqual(await order(page), ['t-3', 'o-1', 't-1', 't-2']);
  assert.equal(await focusedId(page), 't-3');
  assert.match(await page.textContent('.panel-today [data-task-id="o-1"]'), /2日超過/, '期限超過は表示で分かる');
  assert.deepEqual(await storedOrder(page), { date: '2026-12-03', ids: ['t-3', 'o-1', 't-1', 't-2'] });
  await screenshot(page, '75-today-order');

  // ↓ でも動く
  await page.focus('.panel-today [data-task-id="o-1"] .task-row-main');
  await page.keyboard.press('Shift+ArrowDown');
  await page.waitForFunction(() => document.querySelectorAll('.panel-today .task-row')[2]?.dataset.taskId === 'o-1');
  assert.deepEqual(await order(page), ['t-3', 't-1', 'o-1', 't-2']);

  // 今日・今週の「今日」（すべて表示・日付を選んだ表示）も同じ順番
  await goTo(page, 'planner');
  assert.deepEqual(await order(page, '.planner .panel-today'), ['t-3', 't-1', 'o-1', 't-2']);
  await page.click('.strip-day.is-today');
  await page.waitForSelector('.panel-day');
  assert.deepEqual(await order(page, '.panel-day'), ['t-3', 't-1', 'o-1', 't-2']);
  await page.click('.panel-day .panel-toggle');

  // あとから今日に追加したタスクは末尾に加わる
  await page.click('.planner .panel-today .day-add-button');
  await page.fill('#planner-add-2026-12-03', '追加の電話');
  await page.keyboard.press('Enter');
  await closeSetup(page);
  await page.waitForFunction(() => document.querySelectorAll('.planner .panel-today .today-list .task-row').length === 5);
  const added = (await readStoredTasks(page)).find((x) => x.title === '追加の電話');
  assert.deepEqual(await order(page, '.planner .panel-today'), ['t-3', 't-1', 'o-1', 't-2', added.id]);

  // 完了したタスクは一覧から外れ、ほかの順番はそのまま
  await page.click('.planner .panel-today [data-task-id="t-1"] .checkbox');
  await page.waitForFunction(() => !document.querySelector('.planner .panel-today .today-list [data-task-id="t-1"]'));
  assert.deepEqual(await order(page, '.planner .panel-today'), ['t-3', 'o-1', 't-2', added.id]);

  // 再読み込みしても残る
  await page.reload();
  await waitReady(page);
  assert.deepEqual(await order(page, '.planner .panel-today'), ['t-3', 'o-1', 't-2', added.id]);

  // 「自動の並びに戻す」→ 期限超過／今日 に分けた自動の並び
  await page.click('.planner .today-order-reset');
  await page.waitForFunction(() => !document.querySelector('.planner .today-order'));
  assert.deepEqual(await groupLabels(page, '.planner .panel-today'), ['期限超過', '今日']);
  assert.deepEqual(await order(page, '.planner .panel-today'), ['o-1', 't-2', added.id, 't-3'], '優先度 中 の追加分は 低 の経費精算より前');
  assert.equal(await storedOrder(page), null);
  await assertClean(t, app, assert);
});

test('やる順: マウスのドラッグで並べ替えられる（落とす位置の線を表示）。ほかのタブにもすぐ反映される', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page, context } = app;
  await seedTasks(page, TASKS());
  const other = await context.newPage();
  await other.goto(APP_URL);
  await waitReady(other);

  const row = (id) => page.locator(`.panel-today .today-list [data-task-id="${id}"]`);
  // 見積書の確認 を 朝会の資料 の上半分へ → 朝会の資料の前に入る
  await page.dragAndDrop('.panel-today [data-task-id="t-2"]', '.panel-today [data-task-id="t-1"]', { targetPosition: { x: 200, y: 6 } });
  await page.waitForSelector('.panel-today .today-order');
  assert.deepEqual(await order(page), ['o-1', 't-2', 't-1', 't-3']);

  // 期限超過 を 経費精算 の下半分へ → 末尾に入る
  const box = await row('t-3').boundingBox();
  await page.dragAndDrop('.panel-today [data-task-id="o-1"]', '.panel-today [data-task-id="t-3"]', { targetPosition: { x: 200, y: box.height - 6 } });
  await page.waitForFunction(() => [...document.querySelectorAll('.panel-today .task-row')].at(-1)?.dataset.taskId === 'o-1');
  assert.deepEqual(await order(page), ['t-2', 't-1', 't-3', 'o-1']);
  assert.equal(await page.locator('.task-row.is-drop-before, .task-row.is-drop-after').count(), 0, '落としたら位置の線を消す');

  // 落とす位置の線: ドラッグ中だけ表示する
  const source = await row('t-3').boundingBox();
  const target = await row('t-2').boundingBox();
  await page.mouse.move(source.x + 200, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 200, target.y + 6, { steps: 8 });
  await page.waitForSelector('.panel-today [data-task-id="t-2"].is-drop-before');
  await screenshot(page, '76-today-order-drag');
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.panel-today .task-row')?.dataset.taskId === 't-3');
  assert.deepEqual(await order(page), ['t-3', 't-2', 't-1', 'o-1']);

  // ほかのタブ
  await other.waitForFunction(
    () => [...document.querySelectorAll('.panel-today .today-list .task-row')].map((r) => r.dataset.taskId).join() === 't-3,t-2,t-1,o-1',
  );

  // 今日のタスク以外（今週）は並べ替えの対象外
  assert.equal(await page.locator('.panel-week .task-row.is-draggable').count(), 0);
  await assertClean(t, app, assert);
  assert.deepEqual(await other.evaluate(() => window.__cspViolations), []);
});

test('やる順: 順番はその日だけ。日付が変わると自動の並びに戻る（開いたままでも、開き直しても）', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page, context } = app;
  await seedTasks(page, [
    ...TASKS(),
    makeTask({ id: 'n-1', title: '明日の打ち合わせ', scheduledDate: '2026-12-04', priority: 'high' }),
  ]);
  await page.focus('.panel-today [data-task-id="t-3"] .task-row-main');
  await page.keyboard.press('Shift+ArrowUp');
  await page.waitForSelector('.panel-today .today-order');

  // 翌日の朝（開いたまま、ウィンドウに戻ったとき）
  await context.clock.setSystemTime(new Date('2026-12-04T09:00:00+09:00'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(() => !document.querySelector('.panel-today .today-order'));
  // 12/3 期限の経費精算は期限超過になる。持ち越しの 12/3 予定と 12/4 予定は「今日」
  assert.deepEqual(await groupLabels(page), ['期限超過', '今日']);
  assert.deepEqual(await order(page), ['o-1', 't-3', 't-1', 'n-1', 't-2', 'w-1'], '期限超過 → 優先度 → 基準日 の自動の並び');

  // 開き直しても同じ
  await page.reload();
  await waitReady(page);
  assert.equal(await page.locator('.panel-today .today-order').count(), 0);
  await assertClean(t, app, assert);
});
