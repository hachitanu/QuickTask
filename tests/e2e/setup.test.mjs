// 追加した直後に、期限・予定日・色・優先度を決める画面（決定 Q14）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClean, closeSetup, installWriteFailure, openApp, quickAdd, readStoredTasks, screenshot, waitReady } from './helpers.mjs';

const NOW = new Date('2026-12-03T10:00:00+09:00');
const SETUP = 'dialog.dialog-setup';
const activeId = (page) => page.evaluate(() => document.activeElement?.id);
const opened = (page) => page.waitForSelector(`${SETUP}[open]`);
const closed = (page) => page.waitForSelector(`${SETUP}:not([open])`, { state: 'attached' });
const quickDate = (page, label, text) => page.click(`${SETUP} .field:has(> .field-label:text-is("${label}")) .quick-date:text-is("${text}")`);

async function start(t, options = {}) {
  const app = await openApp({ time: NOW, ...options });
  t.after(() => app.close());
  await waitReady(app.page);
  return app;
}

async function add(page, title) {
  await page.fill('#quick-add-input', title);
  await page.keyboard.press('Enter');
  await opened(page);
}

test('追加直後の設定: 自動で開き、期限・予定日・色・優先度を保存して、閉じると入力欄に戻る', async (t) => {
  const app = await start(t);
  const { page } = app;
  await add(page, '見積書の修正');
  assert.equal(await activeId(page), 'setup-due', '期限からすぐ入力できる');
  assert.equal(await page.textContent('#setup-title'), '見積書の修正');
  assert.equal((await readStoredTasks(page)).length, 1, '開いた時点で保存済み');

  await quickDate(page, '期限', '明日');
  await quickDate(page, '予定日', '今日');
  await page.click(`${SETUP} .color-option.color-blue`);
  await page.click(`${SETUP} .segment-high`);
  await screenshot(page, '70-setup');
  await page.keyboard.press('Enter');
  await closed(page);
  assert.equal(await activeId(page), 'quick-add-input', '続けて追加できる');
  const [task] = await readStoredTasks(page);
  assert.deepEqual(
    [task.status, task.dueDate, task.scheduledDate, task.color, task.priority],
    ['inbox', '2026-12-04', '2026-12-03', 'blue', 'high'],
  );
  await assertClean(t, app, assert);
});

test('追加直後の設定: 何も選ばずに Enter／Esc で閉じるとタスク名だけの登録になる。［追加］ボタンでも入力欄に戻る', async (t) => {
  const app = await start(t);
  const { page } = app;
  await add(page, 'Enter で閉じる');
  await closeSetup(page, 'Enter');
  await page.waitForSelector('.toast:has-text("「Enter で閉じる」")');
  await add(page, '選んだ直後の Enter');
  assert.equal(await page.locator('.toast').count(), 0, '前のタスクの通知を残さない');
  await quickDate(page, '期限', '明日');
  await page.waitForSelector(`${SETUP} .quick-date[aria-pressed="true"]`);
  await page.click(`${SETUP} [aria-label="期限をクリア"]`);
  assert.equal(await activeId(page), 'setup-due');
  await quickDate(page, '予定日', '明日');
  await page.waitForSelector(`${SETUP} .quick-date[aria-pressed="true"]`);
  await closeSetup(page, 'Enter');
  const picked = (await readStoredTasks(page)).find((x) => x.title === '選んだ直後の Enter');
  assert.deepEqual([picked.dueDate, picked.scheduledDate], [null, '2026-12-04']);
  await add(page, 'Esc で閉じる');
  await closeSetup(page, 'Escape');
  await page.fill('#quick-add-input', 'ボタンで追加');
  await page.click('.quick-add-submit');
  await closeSetup(page);
  assert.equal(await activeId(page), 'quick-add-input');
  const stored = (await readStoredTasks(page)).filter((x) => x.id !== picked.id);
  assert.equal(stored.length, 3);
  for (const x of stored) assert.deepEqual([x.status, x.dueDate, x.scheduledDate, x.color, x.priority], ['inbox', null, null, null, 'medium']);
  await assertClean(t, app, assert);
});

test('追加直後の設定: Enter を押し続けても閉じない。日付をキーで入力して Enter で保存できる', async (t) => {
  const app = await start(t);
  const { page } = app;
  await page.fill('#quick-add-input', '長押し');
  await page.keyboard.down('Enter');
  await opened(page);
  await page.keyboard.down('Enter'); // 押したまま（repeat）
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.waitForTimeout(150);
  assert.equal(await page.locator(`${SETUP}[open]`).count(), 1);
  await page.fill('#setup-due', '2026-12-10');
  await closeSetup(page);
  assert.equal((await readStoredTasks(page))[0].dueDate, '2026-12-10');
  await assertClean(t, app, assert);
});

test('追加直後の設定: 「詳しく入力」で同じタスクの詳細に移る', async (t) => {
  const app = await start(t);
  const { page } = app;
  await add(page, 'メモも書く');
  await page.click(`${SETUP} button:has-text("詳しく入力")`);
  await page.waitForSelector('dialog.dialog-detail[open]');
  await closed(page);
  assert.equal(await page.inputValue('#detail-title'), 'メモも書く');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await page.waitForFunction(() => document.activeElement?.id === 'quick-add-input');
  await assertClean(t, app, assert);
});

test('追加直後の設定: 保存に失敗したら閉じずに知らせ、もう一度の操作で閉じられる', async (t) => {
  const app = await start(t, { beforeLoad: installWriteFailure });
  const { page } = app;
  await quickAdd(page, '先に登録');
  await add(page, '期限の保存に失敗');
  await page.evaluate(() => {
    window.__failWrites = 'quota';
  });
  await quickDate(page, '期限', '今日');
  await page.focus('#setup-due');
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${SETUP} .toast-error:has-text("保存容量が不足")`);
  assert.equal(await page.locator(`${SETUP}[open]`).count(), 1);
  await page.keyboard.press('Escape');
  await closed(page);
  const task = (await readStoredTasks(page)).find((x) => x.title === '期限の保存に失敗');
  assert.equal(task.dueDate, null);
  await assertClean(t, app, assert);
});

test('追加直後の設定: 縦の短い画面でも［完了］が見える', async (t) => {
  const app = await start(t);
  const { page } = app;
  await page.setViewportSize({ width: 480, height: 420 });
  await add(page, '小さなウィンドウ');
  await page.waitForTimeout(250);
  const box = await page.locator(`${SETUP} button[type="submit"]`).boundingBox();
  assert.ok(box.y + box.height <= 420, `下端 ${box.y + box.height}px`);
  await screenshot(page, '71-setup-small');
  await assertClean(t, app, assert);
});
