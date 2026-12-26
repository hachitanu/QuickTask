// Phase 4 E2E: エクスポート・インポート（検証・確認・マージ／置換）・失敗時に何も変わらないこと・最終バックアップ日時

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assertClean, installSavePicker, installWriteFailure, makeTask, openApp, pickerFiles, readStoredTasks, removeSavePicker, screenshot, seedTasks, waitReady,
} from './helpers.mjs';

// 2026-12-05（土）10:00 JST を「今日」とする
const NOW = new Date('2026-12-05T10:00:00+09:00');

const TASKS = () => [
  makeTask({ id: 'a-1', title: '見積書の修正（A社）', priority: 'high', category: 'A社', scheduledDate: '2026-12-05' }),
  makeTask({ id: 'a-2', title: '定例資料', status: 'inbox' }),
  makeTask({ id: 'a-3', title: '週報提出', status: 'done', completedAt: '2026-12-04T09:00:00.000Z', updatedAt: '2026-12-04T09:00:00.000Z' }),
];

const backupOf = (tasks, overrides = {}) => ({
  format: 'quicktask-backup', schemaVersion: 1, appVersion: '0.1.0', exportedAt: '2026-12-01T09:00:00.000Z',
  taskCount: tasks.length, tasks, ...overrides,
});
const jsonFile = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data, null, 2)) });
const byId = (tasks) => [...tasks].sort((a, b) => a.id.localeCompare(b.id));

async function openDataManager(page) {
  await page.click('.sidebar-data');
  await page.waitForSelector('dialog.dialog-data[open]');
}

async function chooseFile(page, file) {
  await page.setInputFiles('#import-file', file);
  await page.waitForSelector('.import-modes, .problem-list');
}

/** 保存先を選ぶ画面（テスト用の代わり）を入れて開く。ヘッドレスでは本物の画面を出せないため */
const openWithPicker = (options = {}) => openApp({ time: NOW, beforeLoad: installSavePicker, ...options });
const setPickerMode = (page, mode) => page.evaluate((m) => { window.__picker.mode = m; }, mode);
const exportButton = '.data-row .btn-primary';

/** ダウンロードを待ち、ファイル名と内容（JSON）を返す（保存先を選ぶ画面が使えない環境） */
async function captureDownload(page, action) {
  const [download] = await Promise.all([page.waitForEvent('download'), action()]);
  return { name: download.suggestedFilename(), data: JSON.parse(readFileSync(await download.path(), 'utf8')) };
}

test('エクスポート: 保存先を選ぶ画面で保存し、書き込みを確認してから最終バックアップ日時を記録・表示する（再読み込み後も保持）', async (t) => {
  const app = await openWithPicker();
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, TASKS());

  // 未実施で、最も古いタスクから 7 日以上 → 控えめな注意表示
  assert.match(await page.textContent('[data-testid="sidebar-backup"]'), /最終バックアップ なし/);
  assert.equal(await page.locator('.sidebar-data.is-stale').count(), 1);

  await openDataManager(page);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), 'エクスポート', '既定のフォーカスはエクスポート');
  assert.match(await page.textContent('[data-testid="last-backup"]'), /最終バックアップ: まだありません/);
  assert.match(await page.textContent('.data-section'), /保存先を選ぶ画面が開きます/);
  assert.match(await page.textContent('.data-facts'), /タスク3件/);
  await screenshot(page, '40-data-manager');

  await page.click(exportButton);
  await page.waitForSelector('dialog.dialog-data .toast:has-text("エクスポートしました（3件）")');
  assert.match(await page.textContent('dialog.dialog-data .toast'), /quicktask-backup-20261205-1000\.json に保存しました/);
  const [call] = await page.evaluate(() => window.__picker.calls);
  assert.equal(call.suggestedName, 'quicktask-backup-20261205-1000.json');
  assert.deepEqual(call.types[0].accept, { 'application/json': ['.json'] });
  const [file] = await pickerFiles(page);
  assert.equal(file.data.format, 'quicktask-backup');
  assert.equal(file.data.schemaVersion, 2);
  assert.equal(file.data.taskCount, 3);
  assert.deepEqual(file.data.colorLabels, {}, '色の名前（データ形式 2 で追加）');
  assert.deepEqual(byId(file.data.tasks), byId(await readStoredTasks(page)), '保存されている内容と同じ');
  assert.match(await page.textContent('[data-testid="last-backup"]'), /2026\/12\/05 10:00（今日）/);
  assert.match(await page.textContent('[data-testid="sidebar-backup"]'), /最終バックアップ 今日/);
  assert.equal(await page.locator('.sidebar-data.is-stale').count(), 0);

  // 再読み込みしても保持される
  await page.reload();
  await waitReady(page);
  assert.match(await page.textContent('[data-testid="sidebar-backup"]'), /最終バックアップ 今日/);

  // 7 日経つと注意表示（時計を進める）
  await app.context.clock.setSystemTime(new Date('2026-12-12T10:00:00+09:00'));
  await page.reload();
  await waitReady(page);
  assert.match(await page.textContent('[data-testid="sidebar-backup"]'), /最終バックアップ 7日前/);
  assert.equal(await page.locator('.sidebar-data.is-stale').count(), 1);
  await assertClean(t, app, assert);
});

test('エクスポート: キャンセル・書き込み失敗・読み戻しの不一致では最終バックアップを更新しない', async (t) => {
  const app = await openWithPicker();
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, TASKS());
  await openDataManager(page);

  // 保存先を選ぶ画面を閉じた → 何もしない（エラーにもしない）
  await setPickerMode(page, 'cancel');
  await page.click(exportButton);
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.toast').count(), 0);
  assert.match(await page.textContent('[data-testid="last-backup"]'), /まだありません/);
  assert.equal(await page.isEnabled(exportButton), true);

  for (const [mode, message] of [['write-fail', /保存先の空き容量が足りません/], ['mismatch', /保存したファイルの内容が一致しませんでした/]]) {
    await setPickerMode(page, mode);
    await page.click(exportButton);
    const toast = page.locator('dialog.dialog-data .toast-error', { hasText: message });
    await toast.waitFor();
    assert.match(await toast.textContent(), /エクスポートに失敗しました[\s\S]*最終バックアップは更新していません/);
    await toast.locator('.toast-close').click();
    assert.match(await page.textContent('[data-testid="last-backup"]'), /まだありません/, `${mode}: 記録しない`);
  }
  assert.equal(await page.evaluate(() => window.__picker.files.length), 1, '読み戻しの不一致の分だけ（書き込めても確認できなければ記録しない）');
  await assertClean(t, app, assert);
});

test('エクスポート: 保存先を選ぶ画面が使えない環境（http:// 等・ポリシーで禁止）ではダウンロードで保存し、その旨を伝える', async (t) => {
  for (const variant of ['unsupported', 'blocked']) {
    const app = await openApp({ time: NOW, beforeLoad: variant === 'unsupported' ? removeSavePicker : installSavePicker });
    try {
      const { page } = app;
      await seedTasks(page, TASKS());
      if (variant === 'blocked') await setPickerMode(page, 'blocked');
      await openDataManager(page);
      if (variant === 'unsupported') assert.match(await page.textContent('.data-section'), /この環境では保存先を選べないため、Edge のダウンロード フォルダに保存します/);
      const { name, data } = await captureDownload(page, () => page.click(exportButton));
      assert.equal(name, 'quicktask-backup-20261205-1000.json');
      assert.deepEqual(byId(data.tasks), byId(await readStoredTasks(page)));
      const toast = await page.textContent('dialog.dialog-data .toast');
      assert.match(toast, variant === 'blocked' ? /保存先を選ぶ画面が使えないため/ : /この環境では保存先を選べないため/);
      assert.match(toast, /保存されたかは Edge のダウンロード一覧で確認してください/);
      assert.match(await page.textContent('[data-testid="last-backup"]'), /（今日）/);
      await assertClean(t, app, assert);
    } finally {
      await app.close();
    }
  }
});

test('エクスポート: 不正な形式で表示していないデータは含めず、そのことを知らせる', async (t) => {
  const app = await openWithPicker();
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, [...TASKS(), { ...makeTask({ id: 'broken' }), status: 'unknown' }]);
  await page.waitForSelector('.toast-error:has-text("1件のデータが不正な形式")');
  await page.click('.toast-error .toast-close');
  await openDataManager(page);
  assert.match(await page.textContent('.data-facts'), /表示していないデータが 1件/);
  await page.click(exportButton);
  await page.waitForSelector('.toast:has-text("表示していない 1件は含めていません")');
  const [{ data }] = await pickerFiles(page);
  assert.equal(data.taskCount, 3);
  assert.ok(!data.tasks.some((task) => task.id === 'broken'));
  assert.deepEqual(app.monitor.externalRequests, []);
  assert.deepEqual(app.monitor.pageErrors, []);
});

test('インポート: 不正なファイル一式はすべて取り込まず、理由を表示する（データは変わらない）', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, TASKS());
  const before = byId(await readStoredTasks(page));
  const valid = TASKS().map((task) => ({ ...task, id: `x-${task.id}` }));
  const withTask = (index, overrides) => backupOf(valid.map((task, i) => (i === index ? { ...task, ...overrides } : task)));
  const missingField = backupOf(valid.map((task, i) => (i === 1 ? Object.fromEntries(Object.entries(task).filter(([k]) => k !== 'status')) : task)));
  const tooMany = backupOf(Array.from({ length: 25 }, (_, i) => ({ ...makeTask({ id: `m-${i}` }), priority: 'urgent' })));

  const cases = [
    ['JSON でない', { name: 'memo.txt', mimeType: 'text/plain', buffer: Buffer.from('ただのメモ') }, /JSON として読めません/],
    ['空のファイル', { name: 'empty.json', mimeType: 'application/json', buffer: Buffer.alloc(0) }, /ファイルが空です/],
    ['途中で切れた JSON', jsonFile('cut.json', JSON.stringify(backupOf(valid)).slice(0, 200)), /JSON として読めません/],
    ['UTF-8 でない（Shift_JIS）', { name: 'sjis.json', mimeType: 'application/json', buffer: Buffer.from([0x7b, 0x22, 0x83, 0x65, 0x83, 0x58, 0x83, 0x67, 0x22, 0x7d]) }, /文字コードが UTF-8 ではありません/],
    ['大きすぎる（20MB 超）', { name: 'big.json', mimeType: 'application/json', buffer: Buffer.alloc(20 * 1024 * 1024 + 1, 0x20) }, /ファイルが大きすぎます/],
    ['配列だけのファイル', jsonFile('array.json', valid), /QuickTask のバックアップファイルではありません/],
    ['別のアプリの形式', jsonFile('other.json', backupOf(valid, { format: 'other-app' })), /format が "other-app"/],
    ['新しいデータ形式', jsonFile('v3.json', backupOf(valid, { schemaVersion: 3 })), /新しいバージョンの QuickTask/],
    ['件数の不一致', jsonFile('count.json', backupOf(valid, { taskCount: 5 })), /taskCount は 5 件、実際は 3 件/],
    ['実在しない日付', jsonFile('date.json', withTask(0, { dueDate: '2026-02-30' })), /1件目「見積書の修正（A社）」の期限（dueDate）: 日付が不正です（"2026-02-30"）/],
    ['不明なステータス', jsonFile('status.json', withTask(2, { status: 'later' })), /3件目「週報提出」のステータス（status）: 不明なステータスです/],
    ['項目の欠落', jsonFile('missing.json', missingField), /2件目「定例資料」のステータス（status）: 必須の項目がありません/],
    ['ID の重複', jsonFile('dup.json', withTask(2, { id: valid[0].id })), /3件目「週報提出」のID（id）: ID が重複しています（1件目と同じ）/],
    ['完了日時の矛盾', jsonFile('done.json', withTask(1, { completedAt: '2026-12-01T00:00:00.000Z' })), /未完了タスクに完了日時/],
    ['問題が 20 件を超える', jsonFile('many.json', tooMany), /（25件の問題）[\s\S]*ほかに 5件の問題があります/],
  ];

  await openDataManager(page);
  for (const [label, file, expected] of cases) {
    await chooseFile(page, file);
    assert.equal(await page.locator('.problem-list').count(), 1, `${label}: 取り込めない`);
    const text = await page.textContent('.data-manager');
    assert.match(text, expected, `${label}: ${text}`);
    assert.match(text, /データは何も変更していません/);
    assert.ok(await page.evaluate(() => document.activeElement?.classList.contains('data-step-title')), `${label}: 見出しへフォーカス`);
    if (label === '実在しない日付') await screenshot(page, '41-import-invalid');
    if (label === '問題が 20 件を超える') assert.equal(await page.locator('.problem-list li').count(), 20);
    await page.click('.data-footer .btn-secondary'); // 戻る
    await page.waitForSelector('.data-row');
  }
  assert.ok(await page.evaluate(() => document.activeElement?.textContent.includes('ファイルを選択')), '戻ると「ファイルを選択」へフォーカス');
  assert.deepEqual(byId(await readStoredTasks(page)), before, '保存内容は変わらない');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.panel-today .task-row').count(), 1, '画面も変わらない');
  assert.equal(await page.locator('.panel-inbox .task-row').count(), 1);
  await assertClean(t, app, assert);
});

test('インポート（追加・マージ）: 確認画面の見込みどおりに取り込み、更新日時が新しい方を残す', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  const current = TASKS();
  // このPCで後から編集したタスク（ファイルより新しい）
  current[1] = { ...current[1], title: '定例資料（このPCで編集）', updatedAt: '2026-12-04T00:00:00.000Z' };
  await seedTasks(page, current);

  const file = [
    { ...current[0], title: '見積書の修正（A社・第2版）', updatedAt: '2026-12-03T00:00:00.000Z' }, // 更新
    { ...current[1], title: '定例資料（古い版）', updatedAt: '2026-12-02T00:00:00.000Z' }, // このPCの方が新しい → 変更なし
    { ...current[2] }, // 同じ → 変更なし
    makeTask({ id: 'n-1', title: '新規タスク', status: 'doing', scheduledDate: '2026-12-05' }), // 新規
    { ...makeTask({ id: 'n-2', title: '未知の項目つき' }), tags: ['red'] }, // 新規（未知の項目は除く）
  ];
  await openDataManager(page);
  await chooseFile(page, jsonFile('quicktask-backup-20261201-1800.json', backupOf(file)));
  assert.ok(await page.evaluate(() => document.activeElement?.textContent.includes('取り込む内容の確認')), '確認画面の見出しへフォーカス');
  assert.match(await page.textContent('.data-facts'), /quicktask-backup-20261201-1800\.json/);
  assert.match(await page.textContent('.data-facts'), /2026\/12\/01 18:00/);
  assert.equal(await page.textContent('[data-testid="import-summary"]'), '5件（Inbox 1・未着手 2・進行中 1・確認待ち 0・完了 1）');
  assert.equal((await page.textContent('[data-testid="merge-preview"]')).trim(), '新規 2件・更新 1件・変更なし 2件（このPCの方が新しい 1件を含む）');
  assert.match(await page.textContent('[data-testid="replace-preview"]'), /現在の 3件をすべて削除し、ファイルの 5件に置き換えます/);
  assert.equal(await page.isChecked('input[name="import-mode"][value="merge"]'), true, '既定は追加（マージ）');
  assert.equal(await page.textContent('.data-footer .btn-primary'), '取り込む');
  await screenshot(page, '42-import-confirm');

  await page.click('.data-footer .btn-primary');
  await page.waitForSelector('dialog.dialog-data', { state: 'hidden' });
  await page.waitForSelector('.toast:has-text("3件を取り込みました（新規 2・更新 1）")');
  assert.ok(await page.evaluate(() => document.activeElement?.classList.contains('sidebar-data')), '閉じたら開いた元のボタンへ');

  const stored = Object.fromEntries((await readStoredTasks(page)).map((task) => [task.id, task]));
  assert.equal(Object.keys(stored).length, 5);
  assert.equal(stored['a-1'].title, '見積書の修正（A社・第2版）');
  assert.equal(stored['a-2'].title, '定例資料（このPCで編集）', 'このPCの方が新しいので残る');
  assert.equal(stored['n-1'].status, 'doing');
  assert.equal(stored['n-2'].tags, undefined, '未知の項目は取り込まない');
  // 画面にも反映
  assert.match(await page.textContent('.panel-today'), /見積書の修正（A社・第2版）/);
  assert.match(await page.textContent('.panel-today'), /新規タスク/);

  // 同じファイルをもう一度 → 変更なし
  await openDataManager(page);
  await chooseFile(page, jsonFile('again.json', backupOf(file)));
  assert.equal((await page.textContent('[data-testid="merge-preview"]')).trim(), '新規 0件・更新 0件・変更なし 5件（このPCの方が新しい 1件を含む）');
  await page.click('.data-footer .btn-primary');
  await page.waitForSelector('.toast:has-text("取り込む変更はありませんでした")');
  await assertClean(t, app, assert);
});

test('インポート（上書き・置換）: 上書き前のデータを保存し、書き込みを確認してから置き換える。往復で元に戻る', async (t) => {
  const app = await openWithPicker();
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, TASKS());
  const original = byId(await readStoredTasks(page));

  // 現在の状態をエクスポートしておく（往復の確認用）
  await openDataManager(page);
  await page.click(exportButton);
  await page.waitForSelector('dialog.dialog-data .toast:has-text("エクスポートしました")');
  const [exported] = await pickerFiles(page);

  const replacement = [makeTask({ id: 'r-1', title: '置き換え後のタスク', status: 'inbox' })];
  await chooseFile(page, jsonFile('replacement.json', backupOf(replacement)));
  await page.click('.import-mode:has-text("上書き")');
  assert.equal(await page.textContent('.data-footer .btn-danger'), '上書きして取り込む', '上書きは赤いボタン');
  assert.equal(await page.isChecked('.import-backup-first input'), true, '上書き前の保存は既定で ON');
  assert.match(await page.textContent('.import-backup-first'), /保存できたことを確認してから置き換えます/);
  await screenshot(page, '43-import-replace');

  // 1) 保存先を選ぶ画面を閉じた → 取り込まない
  await setPickerMode(page, 'cancel');
  await page.click('.data-footer .btn-danger');
  await page.waitForSelector('dialog.dialog-data .toast:has-text("上書き前のバックアップを保存しなかったため、取り込みを中止しました")');
  assert.deepEqual(byId(await readStoredTasks(page)), original);
  assert.equal(await page.locator('.import-modes').count(), 1, '確認画面のまま');

  // 2) 保存に失敗 → 取り込まない
  await setPickerMode(page, 'write-fail');
  await page.click('.data-footer .btn-danger');
  await page.waitForSelector('dialog.dialog-data .toast-error:has-text("上書き前のバックアップに失敗したため、取り込みを中止しました")');
  assert.deepEqual(byId(await readStoredTasks(page)), original);

  // 3) 保存できた → その後で置き換える（書き込みの完了を待っている間は置き換えない）
  await page.evaluate(() => { window.__picker.mode = 'save'; window.__picker.closeDelay = 800; });
  await page.click('.data-footer .btn-danger');
  await page.waitForTimeout(400);
  assert.deepEqual(byId(await readStoredTasks(page)), original, '保存が終わるまでは置き換えない');
  await page.waitForSelector('dialog.dialog-data', { state: 'hidden' });
  const files = await pickerFiles(page);
  const before = files.at(-1);
  assert.equal(before.name, 'quicktask-backup-20261205-1000-before-import.json');
  assert.deepEqual(byId(before.data.tasks), original, '上書き前のデータが保存される');
  await page.waitForSelector('.toast:has-text("1件のタスクに置き換えました")');
  assert.match(await page.textContent('.toast:has-text("置き換えました")'), /上書き前のデータは quicktask-backup-20261205-1000-before-import\.json に保存しました（保存を確認済み）/);
  assert.deepEqual(await readStoredTasks(page), replacement);
  assert.equal(await page.locator('.panel-inbox .task-row').count(), 1);
  assert.equal(await page.locator('.panel-today .task-row').count(), 0);

  // 4) 上書き前の保存を OFF にすると、保存せずに置き換える（最初にエクスポートしたファイルで元に戻す）
  const calls = await page.evaluate(() => window.__picker.calls.length);
  await openDataManager(page);
  await chooseFile(page, jsonFile(exported.name, exported.data));
  await page.click('.import-mode:has-text("上書き")');
  await page.click('.import-backup-first input');
  await page.waitForSelector('.import-modes .data-warning-text:has-text("元に戻せなくなります")');
  await page.click('.data-footer .btn-danger');
  await page.waitForSelector('.toast:has-text("3件のタスクに置き換えました")');
  assert.equal(await page.evaluate(() => window.__picker.calls.length), calls, '保存先を選ぶ画面を開かない');
  assert.deepEqual(byId(await readStoredTasks(page)), original, 'エクスポートしたファイルで元どおり');
  await assertClean(t, app, assert);
});

test('インポート（上書き・置換）: 保存先を選べない環境では、ダウンロード後に保存の確認を求めてから置き換える', async (t) => {
  const app = await openApp({ time: NOW, beforeLoad: removeSavePicker });
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, TASKS());
  const original = byId(await readStoredTasks(page));
  const replacement = [makeTask({ id: 'r-1', title: '置き換え後のタスク', status: 'inbox' })];

  await openDataManager(page);
  await chooseFile(page, jsonFile('replacement.json', backupOf(replacement)));
  await page.click('.import-mode:has-text("上書き")');
  assert.match(await page.textContent('.import-backup-first'), /ダウンロードしたあと、保存されたことを確認してから置き換えます/);

  // ダウンロード → 確認ダイアログ（既定はキャンセル）→ キャンセルなら取り込まない
  const first = await captureDownload(page, () => page.click('.data-footer .btn-danger'));
  assert.equal(first.name, 'quicktask-backup-20261205-1000-before-import.json');
  assert.deepEqual(byId(first.data.tasks), original);
  await page.waitForSelector('dialog.dialog-confirm[open]:has-text("上書き前のバックアップを確認してください")');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), 'キャンセル');
  await screenshot(page, '45-import-confirm-download');
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.dialog-data .toast:has-text("取り込みを中止しました")');
  assert.deepEqual(byId(await readStoredTasks(page)), original, 'キャンセルしたら変わらない');

  // もう一度 → 「上書きする」で置き換える
  await captureDownload(page, () => page.click('.data-footer .btn-danger'));
  await page.click('dialog.dialog-confirm .btn-danger');
  await page.waitForSelector('dialog.dialog-data', { state: 'hidden' });
  await page.waitForSelector('.toast:has-text("1件のタスクに置き換えました")');
  assert.match(await page.textContent('.toast:has-text("置き換えました")'), /としてダウンロードしました/);
  assert.deepEqual(await readStoredTasks(page), replacement);
  await assertClean(t, app, assert);
});

test('インポート: 保存に失敗した場合（途中での失敗・容量不足）は何も変わらず、確認画面のまま再実行できる', async (t) => {
  const app = await openApp({
    time: NOW,
    beforeLoad: async (page) => {
      await installWriteFailure(page);
      // N 件目の put で失敗させる（途中まで書いた状態から取り消されることの確認）
      await page.addInitScript(() => {
        const original = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function patched(...args) {
          if (window.__failAfterPuts !== undefined && window.__failAfterPuts-- <= 0) throw new DOMException('テスト用の書き込み失敗', 'UnknownError');
          return original.apply(this, args);
        };
      });
    },
  });
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, TASKS());
  const before = byId(await readStoredTasks(page));
  const file = Array.from({ length: 10 }, (_, i) => makeTask({ id: `f-${i}`, title: `ファイルのタスク${i}` }));

  await openDataManager(page);
  await chooseFile(page, jsonFile('file.json', backupOf(file)));
  await page.click('.import-mode:has-text("上書き")');
  await page.click('.import-backup-first input'); // ダウンロードは別のテストで確認済み

  // 1) 全件削除と 5 件の書き込みのあとで失敗
  await page.evaluate(() => { window.__failAfterPuts = 5; });
  await page.click('.data-footer .btn-danger');
  await page.waitForSelector('dialog.dialog-data .toast-error:has-text("取り込みに失敗しました")');
  assert.match(await page.textContent('dialog.dialog-data .toast-error'), /データは変更していません/);
  assert.deepEqual(byId(await readStoredTasks(page)), before, '全件削除も取り消される');
  assert.equal(await page.locator('.import-modes').count(), 1, '確認画面のまま');
  assert.equal(await page.isEnabled('.data-footer .btn-danger'), true, '再実行できる');
  await screenshot(page, '44-import-failed');

  // 2) 容量不足（追加・マージ）
  await page.evaluate(() => { window.__failAfterPuts = undefined; window.__failWrites = 'quota'; });
  await page.click('.import-mode:has-text("追加")');
  await page.click('.data-footer .btn-primary');
  await page.waitForSelector('dialog.dialog-data .toast-error:has-text("保存容量が不足しているため取り込めませんでした")');
  assert.deepEqual(byId(await readStoredTasks(page)), before);

  // 3) 原因がなくなれば取り込める
  await page.evaluate(() => { window.__failWrites = undefined; });
  await page.click('.data-footer .btn-primary');
  await page.waitForSelector('dialog.dialog-data', { state: 'hidden' });
  assert.equal((await readStoredTasks(page)).length, 13);
  assert.deepEqual(app.monitor.externalRequests, []);
  assert.deepEqual(app.monitor.pageErrors, []);
});

test('インポート: タスク名などに HTML・スクリプトを含むファイルも文字として表示し、実行・通信しない', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  const payloads = [
    '<img src="https://example.com/x.png" onerror="window.__xss=1">',
    '<script>window.__xss=2</script>',
    '"><svg onload="window.__xss=3">',
  ];
  const file = payloads.map((title, i) => makeTask({ id: `x-${i}`, title, description: title, category: 'B<b>社</b>', scheduledDate: '2026-12-05' }));
  await openDataManager(page);
  await chooseFile(page, jsonFile('xss.json', backupOf(file)));
  await page.click('.data-footer .btn-primary');
  await page.waitForSelector('dialog.dialog-data', { state: 'hidden' });
  for (const title of payloads) assert.ok((await page.textContent('.panel-today')).includes(title), `文字として表示: ${title}`);
  await page.click('.panel-today .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.keyboard.press('Escape');
  for (const route of ['kanban', 'planner', 'calendar']) {
    await page.click(`.nav-item[href="#/${route}"]`);
    await page.waitForSelector(`.content[data-route="${route}"]`);
  }
  assert.equal(await page.evaluate(() => window.__xss), undefined, 'スクリプトは実行されない');
  assert.equal(await page.locator('.content img, .content script, .content svg[onload]').count(), 0);
  await assertClean(t, app, assert);
});
