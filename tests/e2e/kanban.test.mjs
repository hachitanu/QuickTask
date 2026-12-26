// Phase 2 E2E: カンバン

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClean, makeTask, openApp, readStoredTasks, seedTasks, waitReady } from './helpers.mjs';

// 2026-12-03（木）10:00 JST を「今日」とする
const NOW = new Date('2026-12-03T10:00:00+09:00');

const column = (status) => `.kanban-column[data-status="${status}"]`;
const card = (title) => `.kanban-card:has(.kanban-card-title:text-is("${title}"))`;
const titles = (page, status) => page.$$eval(`${column(status)} .kanban-card-title`, (els) => els.map((e) => e.textContent));
const stored = async (page, title) => (await readStoredTasks(page)).find((t) => t.title === title);

async function openKanban(tasks) {
  const app = await openApp({ time: NOW });
  await seedTasks(app.page, tasks);
  await app.page.click('.nav-item[href="#/kanban"]');
  await app.page.waitForSelector('.kanban-column');
  return app;
}

test('カンバン: 5 列の件数と並び順、完了列は直近 14 日だけ表示する', async (t) => {
  const app = await openKanban([
    makeTask({ title: 'inbox古', status: 'inbox' }),
    makeTask({ title: 'inbox新', status: 'inbox' }),
    makeTask({ title: '低', priority: 'low' }),
    makeTask({ title: '高', priority: 'high' }),
    makeTask({ title: '超過', priority: 'low', dueDate: '2026-12-01' }),
    makeTask({ title: '進行中', status: 'doing', scheduledDate: '2026-12-04' }),
    makeTask({ title: '完了今日', status: 'done', completedAt: '2026-12-03T00:30:00.000Z' }),
    makeTask({ title: '完了13日前', status: 'done', completedAt: '2026-11-20T03:00:00.000Z' }),
    makeTask({ title: '完了14日前', status: 'done', completedAt: '2026-11-19T03:00:00.000Z' }),
  ]);
  t.after(() => app.close());
  const { page } = app;
  const headers = await page.$$eval('.kanban-column-header', (els) =>
    els.map((h) => [h.querySelector('.kanban-column-title').textContent, h.querySelector('.panel-count').textContent]),
  );
  assert.deepEqual(headers, [['Inbox', '2'], ['未着手', '3'], ['進行中', '1'], ['確認待ち', '0'], ['完了', '3']]);
  assert.deepEqual(await titles(page, 'inbox'), ['inbox新', 'inbox古'], 'Inbox は新しい順');
  assert.deepEqual(await titles(page, 'todo'), ['超過', '高', '低'], '期限超過 → 優先度');
  assert.deepEqual(await titles(page, 'done'), ['完了今日', '完了13日前'], '完了は直近 14 日（今日を含む）');
  assert.ok(await page.locator(card('超過')).evaluate((el) => el.classList.contains('is-overdue')));
  assert.match(await page.textContent(`${card('完了今日')} .kanban-card-meta`), /12\/3\(木\) 完了/);

  await page.click('button:has-text("14日より前の完了 1 件を表示")');
  assert.deepEqual(await titles(page, 'done'), ['完了今日', '完了13日前', '完了14日前']);
  await page.click('button:has-text("直近14日の完了だけ表示")');
  assert.deepEqual(await titles(page, 'done'), ['完了今日', '完了13日前']);
  await assertClean(t, app, assert);
});

test('カンバン: ドラッグ＆ドロップでステータスを変更し（完了日時の記録・消去）、再読み込み後も保持する', async (t) => {
  const app = await openKanban([makeTask({ title: '移動するタスク', status: 'todo' })]);
  t.after(() => app.close());
  const { page } = app;

  await page.dragAndDrop(card('移動するタスク'), column('doing'));
  await page.waitForSelector(`${column('doing')} ${card('移動するタスク')}`);
  assert.equal((await stored(page, '移動するタスク')).status, 'doing');

  await page.dragAndDrop(card('移動するタスク'), column('done'));
  await page.waitForSelector(`${column('done')} ${card('移動するタスク')}`);
  let task = await stored(page, '移動するタスク');
  assert.equal(task.status, 'done');
  assert.ok(task.completedAt, '完了列へ移すと完了日時を記録');

  await page.dragAndDrop(card('移動するタスク'), column('inbox'));
  await page.waitForSelector(`${column('inbox')} ${card('移動するタスク')}`);
  task = await stored(page, '移動するタスク');
  assert.equal(task.status, 'inbox');
  assert.equal(task.completedAt, null, '完了列から出すと完了日時を消す');

  // 同じ列へのドロップでは変更しない
  const before = task.updatedAt;
  await page.dragAndDrop(card('移動するタスク'), column('inbox'));
  assert.equal((await stored(page, '移動するタスク')).updatedAt, before);

  await page.reload();
  await waitReady(page);
  await page.waitForSelector(`${column('inbox')} ${card('移動するタスク')}`);
  await assertClean(t, app, assert);
});

test('カンバン: Shift+←/→ でカードを隣の列へ移動し、フォーカスを保つ', async (t) => {
  const app = await openKanban([makeTask({ title: 'キーボードで移動', status: 'inbox' })]);
  t.after(() => app.close());
  const { page } = app;
  const focusedCard = () => page.evaluate(() => document.activeElement?.closest('.kanban-card')?.querySelector('.kanban-card-title')?.textContent);
  const focusedColumn = () => page.evaluate(() => document.activeElement?.closest('.kanban-column')?.dataset.status);

  await page.locator(`${card('キーボードで移動')} .kanban-card-main`).focus();
  await page.keyboard.press('Shift+ArrowLeft'); // 左端では何もしない
  assert.equal(await focusedColumn(), 'inbox');

  for (const expected of ['todo', 'doing', 'waiting', 'done']) {
    await page.keyboard.press('Shift+ArrowRight');
    await page.waitForSelector(`${column(expected)} ${card('キーボードで移動')}`);
    await page.waitForFunction((s) => document.activeElement?.closest('.kanban-column')?.dataset.status === s, expected);
    assert.equal(await focusedCard(), 'キーボードで移動', `${expected} へ移動後もフォーカスを保つ`);
  }
  assert.equal((await stored(page, 'キーボードで移動')).status, 'done');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.waitForSelector(`${column('waiting')} ${card('キーボードで移動')}`);
  await page.waitForFunction(() => document.activeElement?.closest('.kanban-column')?.dataset.status === 'waiting');
  assert.equal((await stored(page, 'キーボードで移動')).completedAt, null);
  assert.equal(await page.textContent('[aria-live="polite"].visually-hidden'), '「キーボードで移動」を確認待ちに移動しました');
  await assertClean(t, app, assert);
});

test('カンバン: メニューから詳細・ステータス移動・削除、カードのクリックとチェック', async (t) => {
  const app = await openKanban([
    makeTask({ title: 'メニューで操作', status: 'todo' }),
    makeTask({ title: 'チェックで完了', status: 'todo' }),
  ]);
  t.after(() => app.close());
  const { page } = app;
  const trigger = `${card('メニューで操作')} .menu-trigger`;
  const openMenu = async () => {
    await page.hover(card('メニューで操作'));
    await page.click(trigger);
    await page.waitForSelector('.menu:popover-open');
  };

  // Escape で閉じ、ボタンにフォーカスが戻る
  await openMenu();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), '詳細を開く', '最初の項目にフォーカス');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), '進行中へ移動', '現在のステータス（未着手）は選べない');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.menu:popover-open', { state: 'detached' }).catch(() => {});
  assert.equal(await page.locator('.menu:popover-open').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), '「メニューで操作」の操作');

  // ステータス移動（移動後もカードにフォーカス）
  await openMenu();
  await page.click('.menu:popover-open .menu-item:has-text("進行中へ移動")');
  await page.waitForSelector(`${column('doing')} ${card('メニューで操作')}`);
  await page.waitForFunction(() => document.activeElement?.closest('.kanban-column')?.dataset.status === 'doing');
  assert.equal((await stored(page, 'メニューで操作')).status, 'doing');

  // 詳細を開く
  await openMenu();
  await page.click('.menu:popover-open .menu-item:has-text("詳細を開く")');
  await page.waitForSelector('dialog.dialog-detail[open]');
  assert.equal(await page.inputValue('#detail-title'), 'メニューで操作');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dialog-detail:not([open])', { state: 'attached' });

  // カードのクリックでも詳細を開く
  await page.click(`${card('メニューで操作')} .kanban-card-title`);
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dialog-detail:not([open])', { state: 'attached' });

  // チェックで完了列へ
  await page.click(`${card('チェックで完了')} .checkbox`);
  await page.waitForSelector(`${column('done')} ${card('チェックで完了')}`);

  // 削除（確認あり）
  await openMenu();
  await page.click('.menu:popover-open .menu-item:has-text("削除")');
  await page.waitForSelector('dialog.dialog-confirm[open]');
  await page.click('dialog.dialog-confirm .btn-danger');
  await page.waitForSelector(card('メニューで操作'), { state: 'detached' });
  assert.equal(await stored(page, 'メニューで操作'), undefined);
  await assertClean(t, app, assert);
});
