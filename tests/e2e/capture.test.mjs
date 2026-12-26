// すぐに Inbox に追加するウィンドウ（QuickTask.html#/capture。決定 Q11）
// Windows のショートカットキーから Edge のアプリモード（--app）で開く想定。ここでは --app で開いて確認する。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_URL, assertClean, closeSetup, installWriteFailure, openApp, readStoredTasks, screenshot, waitReady } from './helpers.mjs';

const NOW = new Date('2026-12-03T10:00:00+09:00');
const CAPTURE_URL = `${APP_URL}#/capture`;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const openCapture = (options = {}) => openApp({ appMode: true, url: CAPTURE_URL, time: NOW, ...options });

/** 閉じたウィンドウは中を調べられないため、記録した内容（外部通信・例外・コンソール）と、ほかのページの CSP 違反で確認する */
async function assertCleanAfterClose(app, others = []) {
  assert.deepEqual(app.monitor.externalRequests, [], '外部通信が発生していない');
  assert.deepEqual(app.monitor.pageErrors, [], '未処理の例外がない');
  assert.deepEqual(app.monitor.consoleErrors, [], 'コンソールにエラー・警告がない（CSP 違反もここに出る）');
  for (const page of others) assert.deepEqual(await page.evaluate(() => window.__cspViolations), [], 'CSP 違反がない');
}

/** 監視付きで、同じプロファイルの別のウィンドウに QuickTask を開く */
async function openMain(app) {
  const page = await app.context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') app.monitor.consoleErrors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => app.monitor.pageErrors.push(e.message));
  await page.goto(APP_URL);
  await waitReady(page);
  return page;
}

/** ページが閉じるのを待つ（閉じなければ false） */
const closedWithin = (page, ms) =>
  Promise.race([new Promise((resolve) => page.once('close', () => resolve(true))), new Promise((resolve) => setTimeout(() => resolve(false), ms))]);

test('すぐに Inbox に追加: 入力欄だけのウィンドウで Enter → Inbox に保存して閉じる。開いている QuickTask にもすぐ反映される', async (t) => {
  const app = await openCapture();
  t.after(() => app.close());
  const { page, context } = app;
  await page.waitForSelector('.capture');
  assert.equal(await page.title(), 'QuickTask に追加');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'capture-input', '開いたらすぐ入力できる');
  assert.equal(await page.evaluate(() => history.length), 1, 'URL を変えない（自分で閉じられる条件）');
  assert.equal(await page.locator('.sidebar, .topbar').count(), 0, '通常の画面は出さない');
  await screenshot(page, '62-capture');

  // 別のウィンドウで QuickTask を開いておく
  const main = await openMain(app);
  await page.bringToFront();

  // 空のまま Enter では何もしない
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  assert.equal((await readStoredTasks(page)).length, 0);

  // 日本語入力の変換を確定する Enter では登録しない
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'みつもり', selectionStart: 4, selectionEnd: 4 });
  await cdp.send('Input.imeSetComposition', { text: '見積', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
  await cdp.send('Input.insertText', { text: '見積' });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await page.waitForTimeout(200);
  assert.equal(await page.inputValue('#capture-input'), '見積');
  assert.equal((await readStoredTasks(page)).length, 0, '確定の Enter では登録しない');
  await page.keyboard.type('書の確認を依頼');

  const closed = closedWithin(page, 3000);
  await page.keyboard.press('Enter');
  // 期限・色などを決める画面（決定 Q14）。選んでから Enter で閉じると、ウィンドウも閉じる
  await page.waitForSelector('dialog.dialog-setup[open]');
  await page.click('dialog.dialog-setup .color-option.color-red');
  await page.focus('#setup-due');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.capture-status.is-saved:has-text("「見積書の確認を依頼」を Inbox に追加しました")');
  assert.equal(await closed, true, '保存したらウィンドウを閉じる');

  const stored = await readStoredTasks(main);
  assert.deepEqual(
    stored.map((x) => [x.title, x.status, x.color, x.dueDate]),
    [['見積書の確認を依頼', 'inbox', 'red', null]],
  );
  await main.waitForSelector('.panel-inbox .task-row:has-text("見積書の確認を依頼")', { timeout: 2000 });
  await assertCleanAfterClose(app, [main]);
});

test('すぐに Inbox に追加: Esc で何も追加せずに閉じる', async (t) => {
  const app = await openCapture();
  t.after(() => app.close());
  const { page } = app;
  await page.waitForSelector('.capture');
  await page.keyboard.type('やっぱりやめる');
  const closed = closedWithin(page, 3000);
  await page.keyboard.press('Escape').catch(() => {}); // すぐに閉じるため、キー操作の完了を待てないことがある
  assert.equal(await closed, true);
  const check = await openMain(app);
  assert.deepEqual(await readStoredTasks(check), []);
  await assertCleanAfterClose(app, [check]);
});

test('すぐに Inbox に追加: 保存に失敗したら閉じずに入力を残して知らせ、もう一度 Enter で保存できる', async (t) => {
  const app = await openCapture({ beforeLoad: installWriteFailure });
  t.after(() => app.close());
  const { page } = app;
  await page.waitForSelector('.capture');
  await page.evaluate(() => {
    window.__failWrites = 'quota';
  });
  await page.keyboard.type('容量不足のとき');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.toast-error:has-text("保存容量が不足しているため保存できませんでした")');
  assert.equal(await page.isClosed(), false, '閉じない');
  assert.equal(await page.inputValue('#capture-input'), '容量不足のとき', '入力を残す');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'capture-input');
  assert.deepEqual(await readStoredTasks(page), []);

  await page.evaluate(() => {
    window.__failWrites = null;
  });
  const closed = closedWithin(page, 3000);
  await page.keyboard.press('Enter');
  await closeSetup(page).catch(() => {}); // 閉じるとウィンドウもすぐ閉じる
  assert.equal(await closed, true);
  const check = await openMain(app);
  assert.deepEqual((await readStoredTasks(check)).map((x) => x.title), ['容量不足のとき']);
  await assertCleanAfterClose(app, [check]);
});

test('すぐに Inbox に追加: 通常のタブで開いて閉じられない場合は、保存したうえで Ctrl+W を案内し、続けて追加できる', async (t) => {
  const app = await openApp({ time: NOW, url: CAPTURE_URL });
  t.after(() => app.close());
  const { page } = app;
  await page.waitForSelector('.capture');
  assert.ok((await page.evaluate(() => history.length)) > 1, '別のページから移ってきたタブ（自分では閉じられない）');
  await page.keyboard.type('タブで追加');
  await page.keyboard.press('Enter');
  await closeSetup(page);
  await page.waitForSelector('.capture-status:has-text("続けて入力するか、Ctrl+W で閉じてください")');
  assert.equal(await page.inputValue('#capture-input'), '');
  await page.keyboard.type('続けて追加');
  await page.keyboard.press('Enter');
  await closeSetup(page);
  await page.waitForSelector('.capture-status:has-text("「続けて追加」を Inbox に追加しました。続けて入力するか")');
  assert.deepEqual((await readStoredTasks(page)).map((x) => x.title).sort(), ['タブで追加', '続けて追加']);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.capture-status:has-text("このウィンドウは Ctrl+W で閉じてください")');
  await assertClean(t, app, assert);
});

test('すぐに Inbox に追加: 「アプリとして使う」の案内に、#/capture で開くコマンドと、タスクバーの左端にピン留めして Win+1 で開く手順を出す', async (t) => {
  const app = await openApp({ time: NOW, url: `${APP_URL}#/kanban` });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await page.click('.sidebar-desktop');
  await page.waitForSelector('dialog.dialog-desktop[open]');
  assert.equal(await page.inputValue('#desktop-capture-command'), `"${EDGE}" --app="${APP_URL}#/capture"`);
  const guide = await page.textContent('.desktop-guide-capture');
  assert.match(guide, /どの画面からでも Win\+1 で入力欄だけの小さなウィンドウを開き/);
  assert.match(guide, /タスクバーの左端にピン留めする/);
  assert.match(guide, /ピン留めしたアイコンの一番左へドラッグします。これで Win\+1 で開くようになります/);
  assert.match(guide, /Shift\+Win\+1 を押してください（いつも新しいウィンドウで開きます）/);
  assert.doesNotMatch(guide, /Ctrl|Alt/, '以前のキー（Ctrl+Alt+Q）の案内は残さない');
  assert.match(await page.textContent('.desktop-guide-more'), /片方での変更はもう片方にすぐ反映されます/);
  await page.locator('.desktop-guide-capture').scrollIntoViewIfNeeded();
  await screenshot(page, '63-desktop-guide-capture');

  // ショートカット一覧にも Win+1 を出す
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dialog-desktop', { state: 'hidden' });
  await page.keyboard.press('?');
  await page.waitForSelector('dialog.dialog-shortcuts[open]');
  const list = await page.textContent('dialog.dialog-shortcuts');
  assert.match(list, /Win\s*\+?\s*1\s*QuickTask を開いていなくても Inbox に追加（「アプリとして使う」の手順で、追加用のショートカットをタスクバーの左端にピン留めした場合）/);
  assert.doesNotMatch(list, /Alt/);
  await assertClean(t, app, assert);
});
