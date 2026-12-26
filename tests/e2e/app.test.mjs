// Phase 1 E2E テスト: dist/QuickTask.html を file:// で開いて操作する

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertClean, closeSetup, installWriteFailure, makeTask, openApp, quickAdd, readStoredTasks, screenshot, seedTasks, waitReady,
} from './helpers.mjs';

// 2026-12-03（木）10:00 JST を「今日」とする。今週 = 11/30(月)〜12/6(日)
const NOW = new Date('2026-12-03T10:00:00+09:00');

const rowTitles = (page, selector) => page.$$eval(`${selector} .task-row .task-title`, (els) => els.map((e) => e.textContent));

test('起動: ダッシュボードが表示され、外部通信・エラー・CSP 違反がない', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  assert.equal(await page.textContent('.page-title'), '12月3日(木)');
  assert.equal(await page.textContent('.page-summary'), '今日の予定はありません');
  assert.equal(await page.getAttribute('.nav-item[aria-current="page"]', 'href'), '#/dashboard');
  await screenshot(page, '01-empty');
  await assertClean(t, app, assert);
});

test('クイック追加: Enter で Inbox に登録・連続登録・入力欄は空になりフォーカスを維持', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);

  await page.click('#quick-add-input');
  for (const title of ['見積書の修正（A社）', 'テスト仕様書の作成', '顧客への回答メール']) {
    await page.keyboard.type(title);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#quick-add-input').value === '');
    await closeSetup(page);
  }
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'quick-add-input', 'フォーカスを維持');
  assert.deepEqual(await rowTitles(page, '.panel-inbox'), ['顧客への回答メール', 'テスト仕様書の作成', '見積書の修正（A社）'], 'Inbox は新しい順');
  assert.equal(await page.textContent('.sidebar-stat .count-badge'), '3');
  assert.match(await page.textContent('.toast'), /Inbox に追加しました「顧客への回答メール」/);
  assert.equal(await page.locator('.toast').count(), 1, '連続登録でも通知は積み重ならない');

  const stored = await readStoredTasks(page);
  assert.equal(stored.length, 3);
  for (const task of stored) {
    assert.equal(task.status, 'inbox');
    assert.equal(task.priority, 'medium');
    assert.equal(task.completedAt, null);
  }
  await screenshot(page, '02-quick-add');

  // 通知の「開く」で詳細を開ける
  await page.click('.toast-action');
  await page.waitForSelector('dialog.dialog-detail[open]');
  assert.equal(await page.inputValue('#detail-title'), '顧客への回答メール');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dialog-detail:not([open])', { state: 'attached' });

  // 再読み込み後も保持
  await page.reload();
  await waitReady(page);
  assert.equal((await rowTitles(page, '.panel-inbox')).length, 3);
  await assertClean(t, app, assert);
});

test('クイック追加: 空白だけ・IME 変換確定の Enter では登録しない', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);

  await page.fill('#quick-add-input', '   ');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.quick-add.is-shaking');

  // 変換中の Enter（isComposing=true / keyCode=229）
  await page.fill('#quick-add-input', 'みつもり');
  await page.evaluate(() => {
    const input = document.querySelector('#quick-add-input');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(200);
  assert.equal(await page.inputValue('#quick-add-input'), 'みつもり', '入力は残っている');
  assert.equal((await readStoredTasks(page)).length, 0, '登録されていない');

  // 確定後の Enter で登録される
  await page.focus('#quick-add-input');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#quick-add-input').value === '');
  assert.equal((await readStoredTasks(page)).length, 1);
  await assertClean(t, app, assert);
});

test('Ctrl+K: どこからでもクイック追加欄へフォーカス（モーダル表示中は無効）', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await quickAdd(page, '既存タスク');
  await page.click('.page-title');
  await page.keyboard.press('Control+K');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'quick-add-input');

  await page.click('.panel-inbox .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.keyboard.press('Control+K');
  assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'quick-add-input', 'モーダル内に留まる');
  await assertClean(t, app, assert);
});

test('詳細: 全項目を編集でき、再読み込み後も保持される', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await quickAdd(page, '見積書の修正');

  await page.click('.panel-inbox .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'detail-title', '開いたらタスク名にフォーカス');

  await page.fill('#detail-title', '見積書の修正（A社）');
  await page.keyboard.press('Enter');
  await page.fill('#detail-description', '単価の見直し\n納期の再確認');
  await page.click('.segmented-detail-status .segment-doing');
  await page.click('.segmented-detail-priority .segment-high');
  await page.click('#detail-scheduled ~ .quick-dates button:has-text("今日")');
  await page.fill('#detail-due', '2026-12-05');
  await page.fill('#detail-category', 'A社案件');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.save-state.is-saved');
  await screenshot(page, '03-detail');

  // 説明を入力した直後に Escape で閉じても保存される（自動保存の待ち時間 400ms を待たない）
  await page.fill('#detail-description', '単価の見直し\n納期の再確認\n閉じる直前の追記');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dialog-detail:not([open])', { state: 'attached' });
  await page.waitForFunction(
    () => new Promise((resolve) => {
      const req = indexedDB.open('quicktask');
      req.onsuccess = () => {
        const get = req.result.transaction('tasks').objectStore('tasks').getAll();
        get.onsuccess = () => { req.result.close(); resolve(get.result[0]?.description.endsWith('閉じる直前の追記')); };
      };
    }),
    null,
    { timeout: 2000 },
  );

  await page.reload();
  await waitReady(page);
  const [task] = await readStoredTasks(page);
  assert.equal(task.title, '見積書の修正（A社）');
  assert.equal(task.description, '単価の見直し\n納期の再確認\n閉じる直前の追記');
  assert.equal(task.status, 'doing');
  assert.equal(task.priority, 'high');
  assert.equal(task.scheduledDate, '2026-12-03');
  assert.equal(task.dueDate, '2026-12-05');
  assert.equal(task.category, 'A社案件');
  assert.ok(task.updatedAt >= task.createdAt);

  // 今日のタスクに表示され、カテゴリ・優先度・期限が見える
  const row = page.locator('.panel-today .task-row', { hasText: '見積書の修正（A社）' });
  assert.match(await row.textContent(), /A社案件.*高.*期限 12\/5\(土\)/);
  await assertClean(t, app, assert);
});

test('詳細: 入力直後にページを閉じようとすると保存したうえで確認を出す（入力を失わない）', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await quickAdd(page, 'メモを書くタスク');
  await page.click('.panel-inbox .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.click('#detail-description');
  await page.keyboard.type('自動保存の前に再読み込み');

  const dialogs = [];
  page.on('dialog', (d) => {
    dialogs.push(d.type());
    d.accept(); // 「このページを離れる」を選ぶ
  });
  await page.reload();
  await waitReady(page);
  assert.deepEqual(dialogs, ['beforeunload'], 'ページを離れる前に確認が出る');
  assert.equal((await readStoredTasks(page))[0].description, '自動保存の前に再読み込み', '離れても入力は保存されている');
  await assertClean(t, app, assert);
});

test('詳細: タスク名を空にすると元の名前に戻る（必須項目）', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await quickAdd(page, '元の名前');
  await page.click('.panel-inbox .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.fill('#detail-title', '   ');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.field-error');
  assert.equal(await page.inputValue('#detail-title'), '元の名前');
  await page.keyboard.press('Escape');
  assert.equal((await readStoredTasks(page))[0].title, '元の名前');
  await assertClean(t, app, assert);
});

test('完了: チェックで完了日時を記録、外すと未着手に戻る', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await seedTasks(page, [makeTask({ title: '今日の作業', scheduledDate: '2026-12-03' })]);

  await page.click('.panel-today .task-row .checkbox');
  await page.waitForSelector('.is-done-group .task-row');
  let [task] = await readStoredTasks(page);
  assert.equal(task.status, 'done');
  assert.ok(task.completedAt);
  assert.match(await page.textContent('.panel-today'), /今日の予定はすべて完了しました/);
  assert.equal(await page.textContent('.progress-ring-label'), '100%');

  await page.reload();
  await waitReady(page);
  await page.click('.is-done-group .checkbox');
  await page.waitForSelector('.panel-today .task-group:not(.is-done-group) .task-row');
  [task] = await readStoredTasks(page);
  assert.equal(task.status, 'todo');
  assert.equal(task.completedAt, null);
  await assertClean(t, app, assert);
});

test('Inbox: 「今日やる」「未着手へ」で整理できる', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await quickAdd(page, 'あとで整理');
  await quickAdd(page, '今日中に対応');

  const row = page.locator('.panel-inbox .task-row', { hasText: '今日中に対応' });
  await row.locator('button[aria-label*="を今日やる"]').click();
  await page.waitForSelector('.panel-today .task-row:has-text("今日中に対応")');

  const row2 = page.locator('.panel-inbox .task-row', { hasText: 'あとで整理' });
  await row2.locator('button[aria-label$="を未着手へ移動"]').click();
  await page.waitForSelector('.panel-inbox .empty-state');

  const stored = Object.fromEntries((await readStoredTasks(page)).map((x) => [x.title, x]));
  assert.equal(stored['今日中に対応'].status, 'todo');
  assert.equal(stored['今日中に対応'].scheduledDate, '2026-12-03');
  assert.equal(stored['あとで整理'].status, 'todo');
  assert.equal(stored['あとで整理'].scheduledDate, null);
  assert.equal(await page.textContent('.sidebar-stat .count-badge'), '0');
  await assertClean(t, app, assert);
});

test('削除: 確認ダイアログ（既定はキャンセル）を経て削除し、再読み込み後も消えている', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await quickAdd(page, '削除するタスク');
  await page.click('.panel-inbox .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');

  await page.click('.detail-footer button:has-text("削除")');
  await page.waitForSelector('dialog.dialog-confirm[open]');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'キャンセル', '既定フォーカスはキャンセル');
  await screenshot(page, '04-confirm-delete');
  await page.keyboard.press('Enter'); // キャンセルが押される
  await page.waitForSelector('dialog.dialog-confirm:not([open])', { state: 'attached' });
  assert.equal((await readStoredTasks(page)).length, 1, 'キャンセルでは削除されない');

  await page.click('.detail-footer button:has-text("削除")');
  await page.waitForSelector('dialog.dialog-confirm[open]');
  await page.click('.confirm-actions .btn-danger');
  await page.waitForSelector('dialog.dialog-detail:not([open])', { state: 'attached' });
  await page.waitForSelector('.toast:has-text("タスクを削除しました")');
  assert.equal((await readStoredTasks(page)).length, 0);

  await page.reload();
  await waitReady(page);
  assert.equal(await page.locator('.task-row').count(), 0);
  await assertClean(t, app, assert);
});

test('日付による分類: 期限超過・今日（持ち越し）・今週・進捗の表示', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await seedTasks(page, [
    makeTask({ title: '設計書レビュー指摘の反映', priority: 'high', dueDate: '2026-12-01' }),
    makeTask({ title: '見積書の修正（A社）', priority: 'high', dueDate: '2026-12-03', category: 'A社案件' }),
    makeTask({ title: 'テスト仕様書の作成', scheduledDate: '2026-12-03', dueDate: '2026-12-08' }),
    makeTask({ title: '顧客への回答メール', scheduledDate: '2026-12-02' }),
    makeTask({ title: '結合テスト', scheduledDate: '2026-12-04' }),
    makeTask({ title: 'リリース判定資料', priority: 'high', dueDate: '2026-12-04' }),
    makeTask({ title: '週次報告の準備', priority: 'low', scheduledDate: '2026-12-06' }),
    makeTask({ title: '来週の作業', scheduledDate: '2026-12-08' }),
    makeTask({ title: '週報提出', status: 'done', scheduledDate: '2026-12-03', completedAt: '2026-12-03T00:30:00.000Z' }),
    makeTask({ title: 'B社の議事録まとめ', status: 'inbox' }),
    makeTask({ title: 'Excel集計マクロ修正', status: 'inbox' }),
  ]);

  assert.equal(await page.textContent('.page-summary'), '今日のタスク 3件・期限超過 1件');
  // 並び順: 期限超過 → 優先度 → 基準日（持ち越しの 12/2 が今日の 12/3 より先）
  assert.deepEqual(await rowTitles(page, '.panel-today .task-group:not(.is-done-group)'), [
    '設計書レビュー指摘の反映', '見積書の修正（A社）', '顧客への回答メール', 'テスト仕様書の作成',
  ]);
  assert.match(await page.textContent('.panel-today .task-row:has-text("設計書レビュー")'), /期限 12\/1\(火\) ・ 2日超過/);
  assert.match(await page.textContent('.panel-today .task-row:has-text("顧客への回答")'), /持ち越し 1日/);
  assert.match(await page.textContent('.panel-today .task-row:has-text("見積書")'), /期限 今日/);
  assert.deepEqual(await rowTitles(page, '.is-done-group'), ['週報提出']);

  assert.deepEqual(await page.$$eval('.panel-week .day-label', (els) => els.map((e) => e.textContent)), [
    '明日12月4日(金)2', '12月6日(日)1',
  ]);
  assert.deepEqual(await rowTitles(page, '.panel-week'), ['リリース判定資料', '結合テスト', '週次報告の準備']);
  assert.ok(!(await page.textContent('.dashboard')).includes('来週の作業'), '来週以降はダッシュボードに出さない');

  // 進捗: 今日 1 / (1 + 期限超過1 + 今日3) = 20%、今週 1 / (1 + 1 + 3 + 3) = 13%
  assert.equal(await page.textContent('.progress-ring-label'), '20%');
  assert.match(await page.textContent('.progress-lines'), /今日1 \/ 5 件今週1 \/ 8 件/);
  // 未完了 = todo 8 + inbox 2 = 10
  assert.deepEqual(await page.$$eval('.stat dd', (els) => els.map((e) => e.textContent)), ['10', '1', '1今週 +1']);
  await screenshot(page, '05-dashboard');
  await assertClean(t, app, assert);
});

test('日付の変更: 日付が変わると「今日」が自動で切り替わる', async (t) => {
  const app = await openApp({ time: new Date('2026-12-03T23:59:50+09:00') });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await seedTasks(page, [makeTask({ title: '明日の作業', scheduledDate: '2026-12-04' })]);
  assert.equal(await page.textContent('.page-title'), '12月3日(木)');
  assert.equal(await page.locator('.panel-week .task-row').count(), 1);
  await app.context.clock.fastForward('00:15');
  await page.waitForFunction(() => document.querySelector('.page-title').textContent === '12月4日(金)');
  assert.equal(await page.locator('.panel-today .task-row').count(), 1, '翌日になると今日のタスクに入る');
  await assertClean(t, app, assert);
});

test('保存失敗: クイック追加は入力を残して通知、詳細の変更は反映されない', async (t) => {
  const app = await openApp({ time: NOW, beforeLoad: installWriteFailure });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  await quickAdd(page, '保存されるタスク');

  await page.evaluate(() => { window.__failWrites = 'abort'; });
  await page.fill('#quick-add-input', '保存に失敗するタスク');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.toast-error');
  assert.match(await page.textContent('.toast-error'), /保存に失敗しました。変更は反映されていません/);
  assert.equal(await page.inputValue('#quick-add-input'), '保存に失敗するタスク', '入力内容が残る');
  assert.equal(await page.locator('.panel-inbox .task-row').count(), 1, '画面にも追加されない');

  await page.evaluate(() => { window.__failWrites = 'quota'; });
  await page.click('.panel-inbox .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.click('.segmented-detail-priority .segment-high');
  await page.waitForSelector('.save-state.is-error');
  await page.waitForSelector('.toast-error:has-text("保存容量が不足")');
  assert.equal(await page.isChecked('.segmented-detail-priority .segment-medium input'), true, '画面は元の値のまま');
  assert.equal((await readStoredTasks(page))[0].priority, 'medium', '保存内容も元のまま');
  await screenshot(page, '06-save-error');

  // エラー通知は自動で消えない
  await page.waitForTimeout(3500);
  assert.ok(await page.locator('.toast-error').count() >= 1);
  assert.deepEqual(app.monitor.externalRequests, []);
  assert.deepEqual(app.monitor.pageErrors, []);
});

test('ブラウザ再起動後もデータが保持される', async (t) => {
  const dir = mkdtempSync(join(process.env.E2E_TMP || tmpdir(), 'quicktask-e2e-profile-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let app = await openApp({ persistentDir: dir });
  await waitReady(app.page);
  await quickAdd(app.page, '再起動後も残るタスク');
  await app.close();

  app = await openApp({ persistentDir: dir });
  await waitReady(app.page);
  assert.deepEqual(await rowTitles(app.page, '.panel-inbox'), ['再起動後も残るタスク']);
  await assertClean(t, app, assert);
  await app.close();
});

test('起動失敗: サイトデータの保存が禁止されている場合は理由と対処を表示する', async (t) => {
  const app = await openApp({ preferences: { profile: { default_content_setting_values: { cookies: 2 } } } });
  t.after(() => app.close());
  const { page } = app;
  await page.waitForSelector('.error-screen');
  assert.match(await page.textContent('.error-title'), /データを保存できないため、QuickTask を起動できません/);
  assert.match(await page.textContent('.error-technical'), /denied permission/);
  assert.equal(await page.locator('#quick-add-input').count(), 0, '操作できる状態に見せかけない');
  await screenshot(page, '07-error');
  assert.deepEqual(app.monitor.externalRequests, []);
  assert.deepEqual(app.monitor.pageErrors, []);
});

test('画面の切り替え: どの画面からもクイック追加でき、再読み込みしても同じ画面に戻る', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  for (const [route, label] of [['kanban', 'カンバン'], ['planner', '今日・今週'], ['calendar', 'カレンダー']]) {
    await page.click(`.nav-item[href="#/${route}"]`);
    await page.waitForSelector(`.page-title:has-text("${label}")`);
    assert.equal(await page.getAttribute(`.nav-item[href="#/${route}"]`, 'aria-current'), 'page');
  }
  await page.reload();
  await waitReady(page);
  assert.equal(await page.textContent('.page-title'), 'カレンダー', 'ハッシュで同じ画面に戻る');
  await page.click('.nav-item[href="#/kanban"]');
  await quickAdd(page, 'カンバンから追加');
  await page.waitForSelector('.kanban-column[data-status="inbox"] .kanban-card');
  assert.equal(await page.textContent('.kanban-column[data-status="inbox"] .kanban-card-title'), 'カンバンから追加');
  await page.click('.nav-item[href="#/dashboard"]');
  await page.waitForSelector('.panel-inbox .task-row');
  assert.deepEqual(await rowTitles(page, '.panel-inbox'), ['カンバンから追加']);
  await assertClean(t, app, assert);
});

test('レイアウト: 画面幅ごとのスクリーンショット', { skip: !process.env.E2E_SCREENSHOT_DIR }, async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, [
    makeTask({ title: '設計書レビュー指摘の反映', priority: 'high', dueDate: '2026-12-01' }),
    makeTask({ title: '見積書の修正（A社）', priority: 'high', dueDate: '2026-12-03', category: 'A社案件' }),
    makeTask({ title: 'テスト仕様書の作成', scheduledDate: '2026-12-03', dueDate: '2026-12-08' }),
    makeTask({ title: '顧客への回答メール', scheduledDate: '2026-12-02', category: 'B社' }),
    makeTask({ title: '結合テスト', scheduledDate: '2026-12-04' }),
    makeTask({ title: 'リリース判定資料', priority: 'high', dueDate: '2026-12-04' }),
    makeTask({ title: '週次報告の準備', priority: 'low', scheduledDate: '2026-12-06' }),
    makeTask({ title: '週報提出', status: 'done', completedAt: '2026-12-03T00:30:00.000Z' }),
    makeTask({ title: 'B社の議事録まとめ', status: 'inbox' }),
    makeTask({ title: 'Excel集計マクロ修正', status: 'inbox' }),
  ]);
  for (const width of [1920, 1280, 1024, 800]) {
    await page.setViewportSize({ width, height: 900 });
    await screenshot(page, `10-width-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.panel-inbox .task-row').first().hover();
  await screenshot(page, '11-inbox-hover');
  for (const route of ['kanban', 'planner', 'calendar']) {
    await page.click(`.nav-item[href="#/${route}"]`);
    await page.waitForTimeout(200);
    for (const width of [1440, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await screenshot(page, `12-${route}-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
});
