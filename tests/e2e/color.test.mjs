// タスクの色と色の名前（2026-12-05 追加、決定 Q12）
// 詳細で色を選ぶ → 一覧・カンバン・カレンダーに表示。色の名前はカレンダーの凡例と詳細に出る。
// あわせて、これまでのデータ（データベースの版 1、色の項目なし）からの移行と、バックアップ（データ形式 2）を確認する。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_URL, assertClean, installSavePicker, makeTask, openApp, pickerFiles, readStoredTasks, screenshot, seedTasks, waitReady,
} from './helpers.mjs';

// 2026-12-03（木）10:00 JST を「今日」とする
const NOW = new Date('2026-12-03T10:00:00+09:00');

/** meta ストアの値を読む */
const readMeta = (page, key) =>
  page.evaluate(
    (k) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('quicktask');
        req.onsuccess = () => {
          const db = req.result;
          const get = db.transaction('meta').objectStore('meta').get(k);
          get.onsuccess = () => {
            db.close();
            resolve(get.result?.value ?? null);
          };
          get.onerror = () => reject(get.error);
        };
        req.onerror = () => reject(req.error);
      }),
    key,
  );

async function goTo(page, route) {
  await page.evaluate((r) => {
    location.hash = `#/${r}`;
  }, route);
  await page.waitForSelector(`.content[data-route="${route}"]`);
}

async function openDetailOf(page, title) {
  await page.click(`.task-row-main:has-text("${title}"), .kanban-card-main:has-text("${title}")`);
  await page.waitForSelector('dialog.dialog-detail[open]');
}

async function closeDetail(page) {
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dialog-detail', { state: 'hidden' });
}

test('色: 詳細で選ぶと保存され、一覧・カンバン・カレンダーに表示される。色の名前は凡例と詳細に出る', async (t) => {
  const app = await openApp({ time: NOW, beforeLoad: installSavePicker });
  t.after(() => app.close());
  const { page, context } = app;
  await seedTasks(page, [
    makeTask({ id: 'c-1', title: 'A社 見積書の修正', scheduledDate: '2026-12-03', priority: 'high' }),
    makeTask({ id: 'c-2', title: '出張申請', dueDate: '2026-12-04' }),
    makeTask({ id: 'c-3', title: '色なしのタスク', scheduledDate: '2026-12-03' }),
  ]);

  // 詳細: 既定は色なし。赤を選ぶとすぐ保存される
  await openDetailOf(page, 'A社 見積書の修正');
  assert.equal(await page.isChecked('.color-option.is-none input'), true);
  assert.equal(await page.textContent('.color-current'), '色なし');
  await page.click('.color-option.color-red');
  await page.waitForFunction(async () => document.querySelector('.color-current')?.textContent === '赤');
  await page.waitForSelector('.save-state.is-saved');
  assert.equal((await readStoredTasks(page)).find((x) => x.id === 'c-1').color, 'red');

  // 色の名前を付ける（詳細の上に開く）。Enter で保存
  await page.click('.color-labels-open');
  await page.waitForSelector('dialog.dialog-colors[open]');
  assert.equal(await page.locator('.colors-row').count(), 8);
  await page.fill('#color-label-red', ' 案件 ');
  await page.fill('#color-label-blue', '社内');
  await screenshot(page, '70-color-labels');
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.dialog-colors', { state: 'hidden' });
  assert.equal(await page.textContent('.color-current'), '案件', '詳細に名前が出る');
  assert.deepEqual(await readMeta(page, 'colorLabels'), { red: '案件', blue: '社内' });
  assert.equal(await page.getAttribute('.color-option.color-blue', 'title'), '社内');
  assert.equal(await page.getAttribute('.color-option.color-green', 'title'), '緑', '名前のない色は色の名前');
  await screenshot(page, '71-detail-color');
  await closeDetail(page);

  // キーボードでも選べる（ラジオボタン: 矢印キー）
  await openDetailOf(page, '出張申請');
  await page.focus('.color-option.is-none input');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight'); // なし → 赤 → … → 青
  await page.waitForFunction(() => document.querySelector('.color-current')?.textContent === '社内');
  await closeDetail(page);
  const stored = Object.fromEntries((await readStoredTasks(page)).map((x) => [x.id, x.color]));
  assert.deepEqual(stored, { 'c-1': 'red', 'c-2': 'blue', 'c-3': null });

  // ダッシュボードの一覧: 左端の帯と、読み上げ用の色の名前
  const row = page.locator('.panel-today .task-row[data-task-id="c-1"]');
  assert.match(await row.getAttribute('class'), /has-color color-red/);
  assert.equal(await row.getAttribute('title'), '色: 案件');
  assert.match(await row.locator('.task-row-main').textContent(), /（色: 案件）/);
  const stripe = await row.evaluate((el) => getComputedStyle(el, '::before').backgroundColor);
  assert.equal(stripe, 'rgb(217, 54, 62)');
  assert.equal(await page.locator('.panel-today .task-row[data-task-id="c-3"].has-color').count(), 0);

  // カンバン
  await goTo(page, 'kanban');
  assert.match(await page.getAttribute('.kanban-card[data-card-id="c-2"]', 'class'), /has-color color-blue/);
  await screenshot(page, '72-kanban-color');

  // カレンダー（月・週）: チップの塗りと凡例（表示中の範囲で使われている色だけ）
  await goTo(page, 'calendar');
  const chip = page.locator('.calendar-chip[data-task-id="c-1"]');
  assert.match(await chip.getAttribute('class'), /has-color color-red/);
  assert.match(await chip.locator('.calendar-chip-main').getAttribute('aria-label'), /A社 見積書の修正・色: 案件・優先度 高/);
  const chipBg = await chip.locator('.calendar-chip-main').evaluate((el) => getComputedStyle(el).backgroundColor);
  const plainBg = await page.locator('.calendar-chip[data-task-id="c-3"] .calendar-chip-main').evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.notEqual(chipBg, plainBg, '色の付いたチップは塗りが違う');
  assert.deepEqual(await page.locator('.calendar-legend-item').allTextContents(), ['案件', '社内']);
  await screenshot(page, '73-calendar-color-month');
  await page.click('.segment-week');
  await page.waitForSelector('.calendar-grid.is-week');
  assert.match(await page.getAttribute('.calendar-chip[data-task-id="c-2"]', 'class'), /color-blue/);
  await screenshot(page, '74-calendar-color-week');
  // 色の付いたタスクがない週は凡例を出さない
  await page.click('.calendar-nav .icon-btn[aria-label="次の週"]');
  await page.waitForFunction(() => !document.querySelector('.calendar-legend'));

  // 凡例から色の名前を変える → ほかのタブにもすぐ反映される
  await page.click('.calendar-nav .icon-btn[aria-label="前の週"]');
  const other = await context.newPage();
  await other.goto(`${APP_URL}#/calendar`);
  await waitReady(other);
  await page.click('.calendar-legend-edit');
  await page.waitForSelector('dialog.dialog-colors[open]');
  assert.equal(await page.inputValue('#color-label-red'), '案件');
  await page.fill('#color-label-red', 'A社案件');
  await page.click('.colors-footer .btn-primary');
  await page.waitForSelector('dialog.dialog-colors', { state: 'hidden' });
  await page.waitForSelector('.toast:has-text("色の名前を保存しました")');
  await other.waitForFunction(() => [...document.querySelectorAll('.calendar-legend-item')].map((e) => e.textContent).join(',') === 'A社案件,社内');

  // キャンセルでは保存しない
  await page.click('.calendar-legend-edit');
  await page.fill('#color-label-red', '保存しない名前');
  await page.click('.colors-footer .btn-secondary');
  await page.waitForSelector('dialog.dialog-colors', { state: 'hidden' });
  assert.deepEqual(await readMeta(page, 'colorLabels'), { red: 'A社案件', blue: '社内' });

  // 再読み込みしても残る
  await page.reload();
  await waitReady(page);
  assert.deepEqual(await page.locator('.calendar-legend-item').allTextContents(), ['A社案件', '社内']);

  // エクスポート（データ形式 2）: タスクの色と色の名前を含む
  await page.click('.sidebar-data');
  await page.click('.data-row .btn-primary');
  await page.waitForSelector('dialog.dialog-data .toast:has-text("エクスポートしました")');
  const [file] = await pickerFiles(page);
  assert.equal(file.data.schemaVersion, 2);
  assert.deepEqual(file.data.colorLabels, { red: 'A社案件', blue: '社内' });
  assert.deepEqual(Object.fromEntries(file.data.tasks.map((x) => [x.id, x.color])), { 'c-1': 'red', 'c-2': 'blue', 'c-3': null });

  // 色をなしに戻せる
  await page.keyboard.press('Escape');
  await goTo(page, 'dashboard');
  await openDetailOf(page, 'A社 見積書の修正');
  await page.click('.color-option.is-none');
  await page.waitForFunction(() => document.querySelector('.color-current')?.textContent === '色なし');
  await closeDetail(page);
  assert.equal((await readStoredTasks(page)).find((x) => x.id === 'c-1').color, null);
  assert.equal(await page.locator('.panel-today .task-row[data-task-id="c-1"].has-color').count(), 0);
  await assertClean(t, app, assert);
  assert.deepEqual(await other.evaluate(() => window.__cspViolations), []);
});

test('色: これまでのデータ（データベースの版 1、色の項目なし）は、開いたときに「色なし」へ移行される（内容・更新日時は変えない）', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  const old = { ...makeTask({ id: 'v1-1', title: '以前の版で作ったタスク', scheduledDate: '2026-12-03', category: 'A社' }) };
  delete old.color;
  // 以前の版のデータベースを作る（開いている QuickTask は版の変更を受けて接続を閉じる）
  await page.evaluate(
    (task) =>
      new Promise((resolve, reject) => {
        const del = indexedDB.deleteDatabase('quicktask');
        del.onerror = () => reject(del.error);
        del.onsuccess = () => {
          const req = indexedDB.open('quicktask', 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            const tasks = db.createObjectStore('tasks', { keyPath: 'id' });
            for (const index of ['status', 'dueDate', 'scheduledDate', 'updatedAt']) tasks.createIndex(index, index);
            db.createObjectStore('meta', { keyPath: 'key' });
            tasks.put(task);
            req.transaction.objectStore('meta').put({ key: 'lastExportAt', value: '2026-12-01T00:00:00.000Z' });
          };
          req.onsuccess = () => {
            req.result.close();
            resolve();
          };
          req.onerror = () => reject(req.error);
        };
      }),
    old,
  );
  await page.reload();
  await waitReady(page);
  const [stored] = await readStoredTasks(page);
  assert.deepEqual(stored, { ...old, color: null }, '色なしが加わり、ほかの項目（更新日時を含む）は同じ');
  assert.equal(await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('quicktask'); q.onsuccess = () => { r(q.result.version); q.result.close(); }; })), 2);
  assert.match(await page.textContent('.panel-today'), /以前の版で作ったタスク/);
  assert.match(await page.textContent('[data-testid="sidebar-backup"]'), /2日前/, 'ほかの記録も引き継ぐ');
  await assertClean(t, app, assert);
});

test('色: 以前の形式（データ形式 1）のバックアップも取り込める。データ形式 2 の色の名前は、追加では今の名前を残し、空いている色だけ補う', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, [makeTask({ id: 'k-1', title: '今あるタスク', color: 'red' })]);
  // 色の名前を画面から付けておく
  await goTo(page, 'kanban');
  await openDetailOf(page, '今あるタスク');
  await page.click('.color-labels-open');
  await page.fill('#color-label-red', '案件');
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.dialog-colors', { state: 'hidden' });
  await closeDetail(page);

  const chooseFile = async (data, name) => {
    await page.click('.sidebar-data');
    await page.waitForSelector('dialog.dialog-data[open]');
    await page.setInputFiles('#import-file', { name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
    await page.waitForSelector('.import-modes');
    await page.click('.data-footer .btn-primary');
    await page.waitForSelector('dialog.dialog-data', { state: 'hidden' });
  };

  // データ形式 1（色の項目なし）
  const v1 = makeTask({ id: 'k-2', title: '形式1のタスク' });
  delete v1.color;
  await chooseFile({ format: 'quicktask-backup', schemaVersion: 1, appVersion: '0.1.0', exportedAt: '2026-12-01T00:00:00.000Z', taskCount: 1, tasks: [v1] }, 'v1.json');
  await page.waitForSelector('.toast:has-text("1件を取り込みました")');
  assert.equal((await readStoredTasks(page)).find((x) => x.id === 'k-2').color, null);
  assert.deepEqual(await readMeta(page, 'colorLabels'), { red: '案件' }, '形式 1 のファイルでは色の名前は変わらない');

  // データ形式 2（色と色の名前つき）を追加（マージ）
  const v2 = makeTask({ id: 'k-3', title: '形式2のタスク', color: 'green' });
  await chooseFile(
    { format: 'quicktask-backup', schemaVersion: 2, appVersion: '0.2.0', exportedAt: '2026-12-02T00:00:00.000Z', taskCount: 1, colorLabels: { red: 'A社', green: '個人' }, tasks: [v2] },
    'v2.json',
  );
  await page.waitForSelector('.toast:has-text("1件を取り込みました")');
  assert.equal((await readStoredTasks(page)).find((x) => x.id === 'k-3').color, 'green');
  assert.deepEqual(await readMeta(page, 'colorLabels'), { red: '案件', green: '個人' });
  await goTo(page, 'kanban');
  assert.equal(await page.getAttribute('.kanban-card[data-card-id="k-3"]', 'title'), '色: 個人', '取り込んだ名前がすぐ画面に反映される');
  await assertClean(t, app, assert);
});
