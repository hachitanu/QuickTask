// デスクトップアプリとして使う（Edge のアプリモード: msedge --app=URL）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_URL, assertClean, openApp, quickAdd, readStoredTasks, waitReady } from './helpers.mjs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** .ico のヘッダーを読む */
function readIco(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(4, true);
  const entries = Array.from({ length: count }, (_, i) => {
    const e = 6 + 16 * i;
    const size = view.getUint8(e) || 256;
    const length = view.getUint32(e + 8, true);
    const offset = view.getUint32(e + 12, true);
    return { size, length, offset, head: [...bytes.subarray(offset, offset + 4)] };
  });
  return { reserved: view.getUint16(0, true), type: view.getUint16(2, true), entries };
}

test('デスクトップ: 案内画面でコマンドをコピーし、アイコンを保存できる', async (t) => {
  const app = await openApp();
  t.after(() => app.close());
  const { page, context } = app;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await waitReady(page);

  await page.click('.sidebar-desktop');
  await page.waitForSelector('dialog.dialog-desktop[open]');
  const expected = `"${EDGE}" --app="${APP_URL}"`;
  assert.equal(await page.inputValue('#desktop-shortcut-command'), expected, 'HTML の場所から起動コマンドを作る（画面のハッシュは含めない）');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'コピー', '最初のフォーカスは「コピー」');
  assert.equal(await page.locator('.desktop-guide-warning').count(), 0);

  // Ctrl+K は案内の表示中は無効（背後の入力欄に移らない）
  await page.keyboard.press('Control+k');
  assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'quick-add-input');

  await page.click('.command-box .btn-primary');
  await page.waitForSelector('.command-box .btn-primary:has-text("コピーしました")');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expected);

  await page.click('.desktop-guide-more summary');
  assert.equal(await page.inputValue('#desktop-run-command'), `msedge --app="${APP_URL}"`);

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("アイコンを保存")')]);
  assert.equal(download.suggestedFilename(), 'QuickTask.ico');
  const bytes = new Uint8Array(readFileSync(await download.path()));
  const ico = readIco(bytes);
  assert.equal(ico.reserved, 0);
  assert.equal(ico.type, 1);
  assert.deepEqual(ico.entries.map((e) => e.size), [16, 20, 24, 32, 40, 48, 64, 256]);
  for (const e of ico.entries.slice(0, -1)) assert.deepEqual(e.head, [40, 0, 0, 0], `${e.size}px は BMP 形式`);
  assert.deepEqual(ico.entries.at(-1).head, [0x89, 0x50, 0x4e, 0x47], '256px は PNG 形式');
  const last = ico.entries.at(-1);
  assert.equal(last.offset + last.length, bytes.length);
  await page.waitForSelector('.command-hint.is-success');

  // 保存したアイコンをブラウザが画像として読み込めること
  const decoded = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/x-icon;base64,${b64}`;
    await img.decode();
    return img.naturalWidth;
  }, Buffer.from(bytes).toString('base64'));
  assert.ok(decoded >= 16);

  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dialog-desktop:not([open])', { state: 'attached' });
  await assertClean(t, app, assert);
});

test('デスクトップ: アプリモードで起動でき、通常のタブとデータを共有する（案内は表示しない）', async (t) => {
  const app = await openApp({ appMode: true });
  t.after(() => app.close());
  const { page, context } = app;
  await waitReady(page);
  assert.equal(await page.evaluate(() => matchMedia('(display-mode: standalone)').matches), true, '専用ウィンドウとして表示');
  assert.equal(await page.locator('.sidebar-desktop').count(), 0, 'アプリモードでは案内ボタンを出さない');
  await quickAdd(page, 'アプリモードで登録');

  const tab = await context.newPage();
  await tab.goto(APP_URL);
  await waitReady(tab);
  assert.equal(await tab.evaluate(() => matchMedia('(display-mode: standalone)').matches), false);
  assert.deepEqual(await tab.locator('.panel-inbox .task-title').allTextContents(), ['アプリモードで登録']);
  assert.equal(await tab.locator('.sidebar-desktop').count(), 1, '通常のタブでは案内ボタンを出す');
  assert.equal((await readStoredTasks(tab)).length, 1);
  await tab.close();
  await assertClean(t, app, assert);
});

test('デスクトップ: 深い日本語フォルダに置いた場合は、ショートカットに入りきらないことを知らせる', async (t) => {
  const base = mkdtempSync(join(process.env.E2E_TMP || tmpdir(), 'quicktask-deep-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, 'OneDrive - 株式会社サンプル商事ホールディングス', 'ドキュメント', '業務管理', 'QuickTask');
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(root, 'dist', 'QuickTask.html'), join(dir, 'QuickTask.html'));
  const url = pathToFileURL(join(dir, 'QuickTask.html')).href;

  const app = await openApp({ url });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await page.click('.sidebar-desktop');
  await page.waitForSelector('dialog.dialog-desktop[open]');
  assert.equal(await page.inputValue('#desktop-shortcut-command'), `"${EDGE}" --app="${url}"`);
  const warning = await page.textContent('.desktop-guide-warning');
  assert.match(warning, /上限（259 文字）を超えています/);
  assert.match(warning, /データは引き継がれます/);
  await assertClean(t, app, assert);
});
