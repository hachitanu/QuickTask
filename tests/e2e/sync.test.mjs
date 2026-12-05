// Phase 4 E2E: 複数のタブ・ウィンドウで開いたときの同期（NFR-07「複数タブで開いても最新状態に揃う」）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_URL, assertClean, installSavePicker, makeTask, openApp, quickAdd, readStoredTasks, seedTasks, waitReady } from './helpers.mjs';

const NOW = new Date('2026-12-05T10:00:00+09:00');

/** 同じプロファイルで 2 つ目のタブを開く（エラー・外部通信も監視する） */
async function openSecondTab(app) {
  const page = await app.context.newPage();
  const problems = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(APP_URL);
  await waitReady(page);
  return { page, problems };
}

/** IndexedDB に直接書き込む（他のタブへの通知なし。通知を受け取れなかった場合の再現用） */
const putDirectly = (page, task) =>
  page.evaluate(
    (t) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('quicktask');
        req.onsuccess = () => {
          const tx = req.result.transaction('tasks', 'readwrite');
          tx.objectStore('tasks').put(t);
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
      }),
    task,
  );

const SYNC_TIMEOUT = { timeout: 3000 };

test('同期: 一方のタブでの追加・完了・削除が、もう一方のタブにすぐ反映される', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const a = app.page;
  await seedTasks(a, [makeTask({ id: 's-1', title: '今日の作業', scheduledDate: '2026-12-05' }), makeTask({ id: 's-2', title: '消すタスク', scheduledDate: '2026-12-05' })]);
  const { page: b, problems } = await openSecondTab(app);

  // A で追加 → B の Inbox に出る
  await quickAdd(a, 'タブAで追加');
  await b.waitForSelector('.panel-inbox .task-row:has-text("タブAで追加")', SYNC_TIMEOUT);
  assert.equal(await b.textContent('.sidebar-stat .count-badge'), '1');

  // B で完了 → A の「今日完了」へ
  await b.click('.panel-today .task-row:has-text("今日の作業") .checkbox');
  await a.waitForSelector('.panel-today .is-done-group .task-row:has-text("今日の作業")', SYNC_TIMEOUT);

  // A で削除 → B から消える
  await a.click('.panel-today .task-row:has-text("消すタスク") .task-row-main');
  await a.waitForSelector('dialog.dialog-detail[open]');
  await a.click('dialog.dialog-detail .btn-danger-ghost');
  await a.click('dialog.dialog-confirm .btn-danger');
  await b.waitForSelector('.panel-today .task-row:has-text("消すタスク")', { state: 'detached', ...SYNC_TIMEOUT });

  // B のカンバンでも（画面を切り替えても）最新
  await b.click('.nav-item[href="#/kanban"]');
  await b.waitForSelector('.kanban-column[data-status="inbox"] .kanban-card:has-text("タブAで追加")');
  assert.deepEqual(problems, []);
  await assertClean(t, app, assert);
});

test('同期: 詳細を開いている間に別のタブで同じタスクが変わっても、閉じたときに古い内容で上書きしない', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const a = app.page;
  await seedTasks(a, [makeTask({ id: 'd-1', title: '元のタスク名', description: '元の説明', scheduledDate: '2026-12-05' })]);
  const { page: b, problems } = await openSecondTab(app);

  // B で詳細を開いておく
  await b.click('.panel-today .task-row-main');
  await b.waitForSelector('dialog.dialog-detail[open]');

  // A でタスク名と優先度を変更
  await a.click('.panel-today .task-row-main');
  await a.waitForSelector('dialog.dialog-detail[open]');
  await a.fill('#detail-title', 'Aで変更したタスク名');
  await a.keyboard.press('Enter');
  await a.click('.segmented-detail-priority .segment-high');
  await a.waitForSelector('.save-state.is-saved');
  await a.keyboard.press('Escape');

  // B の詳細にも反映（入力していない欄は最新の内容になる）
  await b.waitForFunction(() => document.querySelector('#detail-title').value === 'Aで変更したタスク名', null, SYNC_TIMEOUT);
  await b.waitForFunction(() => document.querySelector('.segmented-detail-priority .segment-high input').checked, null, SYNC_TIMEOUT);

  // B で説明を書いて閉じる → A の変更は残り、B の説明も保存される
  await b.fill('#detail-description', 'Bで書いた説明');
  await b.keyboard.press('Escape');
  await b.waitForSelector('dialog.dialog-detail', { state: 'hidden' });
  await a.waitForFunction(() => true);
  await new Promise((r) => setTimeout(r, 300));
  const [stored] = await readStoredTasks(a);
  assert.equal(stored.title, 'Aで変更したタスク名', 'A の変更を古い内容で上書きしない');
  assert.equal(stored.priority, 'high');
  assert.equal(stored.description, 'Bで書いた説明');

  // 入力途中の欄は、別のタブで変更されても書き換えない（入力中の内容を消さない）
  await b.click('.panel-today .task-row-main');
  await b.waitForSelector('dialog.dialog-detail[open]');
  await b.fill('#detail-title', 'Bで入力中');
  await a.click('.panel-today .task-row-main');
  await a.waitForSelector('dialog.dialog-detail[open]');
  await a.fill('#detail-description', 'Aで説明を変更');
  await a.keyboard.press('Escape');
  await b.waitForFunction(() => document.querySelector('#detail-description').value === 'Aで説明を変更', null, SYNC_TIMEOUT);
  assert.equal(await b.inputValue('#detail-title'), 'Bで入力中');
  await b.keyboard.press('Escape');
  await new Promise((r) => setTimeout(r, 300));
  const [after] = await readStoredTasks(a);
  assert.equal(after.title, 'Bで入力中');
  assert.equal(after.description, 'Aで説明を変更');
  await a.waitForSelector('.panel-today .task-row:has-text("Bで入力中")', SYNC_TIMEOUT);
  assert.deepEqual(problems, []);
  await assertClean(t, app, assert);
});

test('同期: 開いていたタスクが別のタブで削除されたら、詳細を閉じて知らせる', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const a = app.page;
  await seedTasks(a, [makeTask({ id: 'x-1', title: '削除されるタスク', scheduledDate: '2026-12-05' })]);
  const { page: b, problems } = await openSecondTab(app);
  await b.click('.panel-today .task-row-main');
  await b.waitForSelector('dialog.dialog-detail[open]');

  await a.focus('.panel-today .task-row-main');
  await a.keyboard.press('Delete');
  await a.click('dialog.dialog-confirm .btn-danger');

  await b.waitForSelector('dialog.dialog-detail', { state: 'hidden', ...SYNC_TIMEOUT });
  await b.waitForSelector('.toast:has-text("開いていたタスクは、別のタブ・ウィンドウで削除されました")');
  assert.equal(await b.evaluate(() => document.activeElement?.closest('.content') !== null || document.activeElement?.matches('h1, h2')), true, 'フォーカスが画面の中に残る');
  assert.deepEqual(await readStoredTasks(a), []);
  assert.deepEqual(problems, []);
  await assertClean(t, app, assert);
});

test('同期: インポート・エクスポートの結果（タスク・最終バックアップ日時）も反映される', async (t) => {
  const app = await openApp({ time: NOW, beforeLoad: installSavePicker });
  t.after(() => app.close());
  const a = app.page;
  await seedTasks(a, [makeTask({ id: 'i-1', title: '元からあるタスク', scheduledDate: '2026-12-05' })]);
  const { page: b, problems } = await openSecondTab(app);
  assert.match(await b.textContent('[data-testid="sidebar-backup"]'), /なし/);

  await a.click('.sidebar-data');
  await a.waitForSelector('dialog.dialog-data[open]');
  await a.click('.data-row .btn-primary');
  await b.waitForSelector('[data-testid="sidebar-backup"]:has-text("最終バックアップ 今日")', SYNC_TIMEOUT);

  const file = {
    format: 'quicktask-backup', schemaVersion: 1, appVersion: '0.1.0', exportedAt: '2026-12-01T09:00:00.000Z', taskCount: 1,
    tasks: [makeTask({ id: 'i-2', title: '取り込んだタスク', scheduledDate: '2026-12-05' })],
  };
  await a.setInputFiles('#import-file', { name: 'f.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await a.waitForSelector('.import-modes');
  await a.click('.import-mode:has-text("上書き")');
  await a.click('.import-backup-first input');
  await a.click('.data-footer .btn-danger');
  await b.waitForSelector('.panel-today .task-row:has-text("取り込んだタスク")', SYNC_TIMEOUT);
  await b.waitForSelector('.panel-today .task-row:has-text("元からあるタスク")', { state: 'detached', ...SYNC_TIMEOUT });
  assert.deepEqual(problems, []);
  await assertClean(t, app, assert);
});

test('同期: 通知を受け取れなかった変更も、タブに戻ったときに DB と見比べて反映する。偽の通知では表示は変わらない', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const a = app.page;
  await seedTasks(a, [makeTask({ id: 'v-1', title: '既存のタスク', scheduledDate: '2026-12-05' })]);
  const { page: b, problems } = await openSecondTab(app);

  // B から DB に直接書き込む（通知なし）→ A はまだ知らない
  await putDirectly(b, makeTask({ id: 'v-2', title: '通知なしで追加', scheduledDate: '2026-12-05' }));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await a.locator('.panel-today .task-row:has-text("通知なしで追加")').count(), 0);
  // A のタブに戻った（visibilitychange）→ 読み直して反映
  await a.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await a.waitForSelector('.panel-today .task-row:has-text("通知なしで追加")', SYNC_TIMEOUT);

  // 偽の通知: 存在しない ID・不正な形式のデータ・不正な形のメッセージ → 表示は変わらず、エラーにもならない
  await putDirectly(b, { ...makeTask({ id: 'v-bad', title: '不正なデータ' }), status: 'hacked' });
  await b.evaluate(() => {
    const channel = new BroadcastChannel('quicktask');
    channel.postMessage({ v: 1, type: 'tasks', ids: ['no-such-id', 'v-bad'] });
    channel.postMessage({ v: 1, type: 'tasks', ids: [{ toString: null }] });
    channel.postMessage('<img src=x onerror=alert(1)>');
    channel.postMessage({ v: 1, type: 'delete-all' });
    channel.close();
  });
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await a.locator('.panel-today .task-row').count(), 2);
  assert.equal(await a.locator('text=不正なデータ').count(), 0);
  assert.equal((await readStoredTasks(a)).length, 3, '偽の通知でデータは消えない');
  assert.deepEqual(problems, []);
  await assertClean(t, app, assert);
});
