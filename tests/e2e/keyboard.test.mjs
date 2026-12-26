// Phase 3 E2E: キーボード操作・ショートカット・フォーカス管理・通知

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClean, closeSetup, installWriteFailure, makeTask, openApp, quickAdd, readStoredTasks, seedTasks, waitReady } from './helpers.mjs';

// 2026-12-03（木）10:00 JST を「今日」とする
const NOW = new Date('2026-12-03T10:00:00+09:00');

/** フォーカス中の要素の説明（失敗時に分かりやすくするため） */
const focused = (page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return 'BODY';
    const id = a.closest('[data-task-id], [data-card-id]');
    const task = id?.querySelector('.task-title, .kanban-card-title')?.textContent;
    return `${a.tagName.toLowerCase()}.${[...a.classList].join('.')}${task ? `「${task}」` : ''}${a.id ? `#${a.id}` : ''}`;
  });
const focusedMatches = (page, selector) => page.evaluate((s) => !!document.activeElement?.matches(s), selector);
const focusedText = (page) => page.evaluate(() => document.activeElement?.textContent ?? '');

/** Tab（または Shift+Tab）を押して selector の要素まで進む */
async function tabTo(page, selector, { max = 40, back = false } = {}) {
  for (let i = 0; i < max; i++) {
    if (await focusedMatches(page, selector)) return;
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab');
  }
  throw new Error(`Tab で ${selector} に到達できない（現在: ${await focused(page)}）`);
}

/** フォーカスが条件を満たすまで待つ（満たさない場合は現在のフォーカス位置を表示して失敗） */
async function waitFocus(page, fn, arg, label = '') {
  await page.waitForFunction(fn, arg, { timeout: 5000 }).catch(async () => {
    throw new Error(`フォーカスが期待どおりにならない${label ? `（${label}）` : ''}: ${await focused(page)}`);
  });
}

/** フォーカス位置が見えるか（枠線または影） */
const hasFocusRing = (page) =>
  page.evaluate(() => {
    const s = getComputedStyle(document.activeElement);
    return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
  });

async function open(tasks = [], options = {}) {
  const app = await openApp({ time: NOW, ...options });
  if (tasks.length) await seedTasks(app.page, tasks);
  else await waitReady(app.page);
  return app;
}

const stored = async (page, title) => (await readStoredTasks(page)).find((t) => t.title === title);

test('ショートカット: 1〜4 で画面を切り替えて見出しへフォーカス。入力中・モーダル表示中は文字として扱う', async (t) => {
  const app = await open();
  t.after(() => app.close());
  const { page } = app;
  for (const [key, title] of [['2', 'カンバン'], ['3', '今日・今週'], ['4', 'カレンダー'], ['1', '12月3日(木)']]) {
    await page.keyboard.press(key);
    await page.waitForFunction((tt) => document.querySelector('.page-title')?.textContent === tt, title);
    assert.ok(await focusedMatches(page, '.page-title'), `${key}: 見出しにフォーカス（${await focused(page)}）`);
    assert.ok(await hasFocusRing(page), `${key}: フォーカス位置が見える`);
  }
  // 続けて Tab で画面の中へ進める
  await page.keyboard.press('2');
  await page.waitForFunction(() => location.hash === '#/kanban');

  // クイック追加欄では数字・? を入力として扱う
  await page.keyboard.press('Control+k');
  await page.keyboard.type('3?');
  assert.equal(await page.inputValue('#quick-add-input'), '3?');
  assert.equal(await page.evaluate(() => location.hash), '#/kanban');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.keyboard.press('Escape');

  // モーダル表示中は無効
  await page.keyboard.press('?');
  await page.waitForSelector('dialog.dialog-shortcuts[open]');
  await page.keyboard.press('1');
  assert.equal(await page.evaluate(() => location.hash), '#/kanban');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dialog-shortcuts[open]', { state: 'detached' }).catch(() => {});
  assert.equal(await page.locator('dialog[open]').count(), 0);

  // 日付入力欄でも数字は入力として扱う（カレンダー以外の画面で詳細を開いて確認）
  await page.keyboard.press('1');
  await quickAdd(page, '日付を入れるタスク');
  await page.click('.panel-inbox .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.focus('#detail-scheduled');
  await page.keyboard.press('3');
  assert.equal(await page.evaluate(() => location.hash), '#/dashboard');
  await assertClean(t, app, assert);
});

test('ショートカット一覧: ? とサイドバーから開き、閉じると元の位置へフォーカスが戻る', async (t) => {
  const app = await open();
  t.after(() => app.close());
  const { page } = app;
  await page.keyboard.press('?');
  await page.waitForSelector('dialog.dialog-shortcuts[open]');
  const text = await page.textContent('dialog.dialog-shortcuts');
  for (const expected of ['キーボードショートカット', 'クイック追加欄へ移動', 'ダッシュボード／カンバン／今日・今週／カレンダーへ', '削除（確認あり）', 'カンバンで左右の列へ移動', '前／次の月へ']) {
    assert.ok(text.includes(expected), `「${expected}」を表示`);
  }
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog.dialog-shortcuts[open]'));

  await page.focus('.sidebar-button:has-text("ショートカット")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.dialog-shortcuts[open]');
  await page.click('dialog.dialog-shortcuts button[aria-label="閉じる"]');
  await page.waitForFunction(() => !document.querySelector('dialog.dialog-shortcuts[open]'));
  await waitFocus(page, () => document.activeElement?.matches('.sidebar-button'), undefined, '閉じるとボタンへ戻る');
  await assertClean(t, app, assert);
});

test('Delete キー: カードと一覧の行を確認つきで削除し、隣の項目へフォーカスを移す', async (t) => {
  const app = await open([
    makeTask({ title: 'カードA', status: 'todo', priority: 'high' }),
    makeTask({ title: 'カードB', status: 'todo' }),
    makeTask({ title: 'カードC', status: 'todo', priority: 'low' }),
    makeTask({ title: '行X', scheduledDate: '2026-12-03', priority: 'high' }),
    makeTask({ title: '行Y', scheduledDate: '2026-12-03' }),
  ]);
  t.after(() => app.close());
  const { page } = app;
  const cardMain = (title) => `.kanban-card:has(.kanban-card-title:text-is("${title}")) .kanban-card-main`;

  // ダッシュボードの行
  await page.focus('.panel-today .task-row:has-text("行X") .task-row-main');
  await page.keyboard.press('Delete');
  await page.waitForSelector('dialog.dialog-confirm[open]');
  assert.equal(await focusedText(page), 'キャンセル', '既定のフォーカスはキャンセル');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.task-row:has-text("行X")', { state: 'detached' });
  await waitFocus(page, () => document.activeElement?.closest('[data-task-id]')?.textContent.includes('行Y'));
  assert.equal(await stored(page, '行X'), undefined);

  // カンバンのカード: Escape で取り消し → カードに戻る
  await page.keyboard.press('2');
  await page.waitForSelector('.kanban-card');
  await page.focus(cardMain('カードB'));
  await page.keyboard.press('Delete');
  await page.waitForSelector('dialog.dialog-confirm[open]');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog.dialog-confirm[open]'));
  await waitFocus(page, () => document.activeElement?.matches('.kanban-card-main') && document.activeElement.textContent.includes('カードB'), undefined, '取り消すとカードへ戻る');

  // 削除 → 同じ位置（次）のカードへ
  await page.keyboard.press('Delete');
  await page.waitForSelector('dialog.dialog-confirm[open]');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForSelector(cardMain('カードB'), { state: 'detached' });
  await waitFocus(page, () => document.activeElement?.closest('.kanban-card')?.textContent.includes('カードC'));
  assert.ok(await hasFocusRing(page), 'フォーカス位置が見える');

  // 一番下を削除 → 1 つ上のカードへ（メニューから）。未着手の列は A（高）・行Y（予定 今日）・C（低）の順
  await page.hover(`.kanban-card:has-text("カードC")`);
  await page.click(`.kanban-card:has-text("カードC") .menu-trigger`);
  await page.waitForSelector('.menu:popover-open');
  await page.keyboard.press('Delete'); // メニューの中では削除しない
  assert.equal(await page.locator('dialog.dialog-confirm[open]').count(), 0);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.dialog-confirm[open]');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForSelector(cardMain('カードC'), { state: 'detached' });
  await waitFocus(page, () => document.activeElement?.closest('.kanban-card')?.textContent.includes('行Y'));

  // 続けて Delete → 残りも削除。列が空になったら列の見出しへ
  for (const [title, next] of [['行Y', 'カードA'], ['カードA', null]]) {
    await page.keyboard.press('Delete');
    await page.waitForSelector('dialog.dialog-confirm[open]');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.waitForSelector(cardMain(title), { state: 'detached' });
    if (next) await waitFocus(page, (n) => document.activeElement?.closest('.kanban-card')?.textContent.includes(n), next);
  }
  await waitFocus(page, () => document.activeElement?.matches('.kanban-column[data-status="todo"] h2'));
  assert.equal(await page.textContent('.kanban-column[data-status="todo"] .kanban-empty'), 'まだ手を付けていないタスクはありません');
  assert.deepEqual(await readStoredTasks(page), []);
  await assertClean(t, app, assert);
});

test('詳細を閉じたあとのフォーカス: 削除・列の移動・通知の「開く」でも行き場を失わない', async (t) => {
  const app = await open([
    makeTask({ title: '詳細P', scheduledDate: '2026-12-03', priority: 'high' }),
    makeTask({ title: '詳細Q', scheduledDate: '2026-12-03' }),
    makeTask({ title: '列を移る', status: 'todo' }),
  ]);
  t.after(() => app.close());
  const { page } = app;

  // 詳細から削除 → 次の行へ
  await page.focus('.panel-today .task-row:has-text("詳細P") .task-row-main');
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.click('dialog.dialog-detail button:has-text("削除")');
  await page.waitForSelector('dialog.dialog-confirm[open]');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await waitFocus(page, () => document.activeElement?.closest('[data-task-id]')?.textContent.includes('詳細Q'));

  // 詳細でステータスを変えて閉じる → 移動先の列の同じカードへ
  await page.keyboard.press('2');
  await page.focus('.kanban-card:has-text("列を移る") .kanban-card-main');
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.click('dialog.dialog-detail .segment-doing');
  await page.waitForSelector('.kanban-column[data-status="doing"] .kanban-card:has-text("列を移る")');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await waitFocus(page, () => document.activeElement?.closest('.kanban-column')?.dataset.status === 'doing');
  assert.match(await focused(page), /kanban-card-main「列を移る」/);

  // 通知の「開く」から開いた詳細を閉じる → クイック追加欄へ
  await quickAdd(page, '通知から開く');
  await page.click('.toast .toast-action');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await waitFocus(page, () => document.activeElement?.id === 'quick-add-input', undefined, 'クイック追加欄へ戻る');
  await assertClean(t, app, assert);
});

test('チェックボックス: 完了にして行・カードが移っても、同じタスクのチェックボックスにフォーカスを保つ', async (t) => {
  const app = await open([
    makeTask({ title: '完了する行', scheduledDate: '2026-12-03' }),
    makeTask({ title: '完了するカード', status: 'doing' }),
  ]);
  t.after(() => app.close());
  const { page } = app;
  await page.focus('.panel-today .task-row:has-text("完了する行") .checkbox');
  await page.keyboard.press('Space');
  await page.waitForSelector('.is-done-group .task-row:has-text("完了する行")');
  await waitFocus(page, () => document.activeElement?.matches('.is-done-group .checkbox'), undefined, '行を完了');
  await page.keyboard.press('Space');
  await waitFocus(page, () => document.activeElement?.closest('.task-group:not(.is-done-group) .task-row')?.textContent.includes('完了する行'), undefined, '行を未完了に');

  await page.keyboard.press('Escape');
  await page.keyboard.press('2');
  await page.focus('.kanban-card:has-text("完了するカード") .checkbox');
  await page.keyboard.press('Space');
  await page.waitForSelector('.kanban-column[data-status="done"] .kanban-card:has-text("完了するカード")');
  await waitFocus(page, () => document.activeElement?.matches('.kanban-column[data-status="done"] .checkbox'), undefined, 'カードを完了');
  assert.equal((await stored(page, '完了するカード')).status, 'done');
  await assertClean(t, app, assert);
});

test('通知: モーダル表示中はダイアログの中に出して操作でき、同じ内容の失敗はまとめて回数を表示する', async (t) => {
  const app = await open([makeTask({ title: '保存に失敗する', scheduledDate: '2026-12-03' })], { beforeLoad: installWriteFailure });
  t.after(() => app.close());
  const { page } = app;
  await page.evaluate(() => { window.__failWrites = 'quota'; });
  await page.click('.panel-today .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');
  for (const [i, p] of ['high', 'low', 'high'].entries()) {
    await page.click(`.segmented-detail-priority .segment-${p}`);
    await page.waitForFunction(
      (n) => (n === 1 ? !!document.querySelector('.toast-error') : document.querySelector('.toast-error .toast-count')?.textContent === `（${n}回）`),
      i + 1,
    );
  }
  assert.equal(await page.locator('.toast-error').count(), 1, '同じ内容は 1 件にまとめる');
  assert.equal(await page.textContent('.toast-error .toast-count'), '（3回）');
  assert.equal(await page.locator('dialog.dialog-detail .toast-region:popover-open .toast-error').count(), 1, 'ダイアログの中に表示');

  // 通知の × を押すと通知が閉じる（下のダイアログは押されない）
  await page.click('.toast-error .toast-close');
  await page.waitForSelector('.toast-error', { state: 'detached' });
  assert.equal(await page.locator('dialog.dialog-detail[open]').count(), 1);
  assert.equal(await page.locator('dialog.dialog-confirm[open]').count(), 0);

  // キーボードでも閉じられる
  await page.click('.segmented-detail-priority .segment-low');
  await page.waitForSelector('.toast-error');
  await tabTo(page, '.toast-error .toast-close');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.toast-error', { state: 'detached' });

  // 閉じたあとの通知は画面に出す
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await page.evaluate(() => { window.__failWrites = null; });
  await quickAdd(page, '保存できる');
  await page.waitForSelector('.toast-region:popover-open .toast-success');
  assert.equal(await page.locator('dialog .toast').count(), 0);
  assert.deepEqual(app.monitor.externalRequests, []);
  assert.deepEqual(app.monitor.pageErrors, []);
});

test('サイドバー: Inbox の件数は追加すると弾み、押すとカンバンへ。数字キーのヒントを表示する', async (t) => {
  const app = await open();
  t.after(() => app.close());
  const { page } = app;
  assert.equal(await page.locator('.count-badge.is-bump').count(), 0, '起動時は弾まない');
  await quickAdd(page, '弾む');
  await page.waitForSelector('.sidebar-stat .count-badge.is-bump');
  assert.deepEqual(await page.$$eval('.nav-item .nav-key', (els) => els.map((e) => e.textContent)), ['1', '2', '3', '4']);
  await page.click('.sidebar-stat');
  await page.waitForSelector('.kanban-column[data-status="inbox"] .kanban-card:has-text("弾む")');

  // 動きを減らす設定ではアニメーションしない
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('Control+k');
  await page.keyboard.type('動かない');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.sidebar-stat .count-badge').textContent === '2');
  // 件数が変わるとバッジは作り直されるため、作り直しが終わってから計算済みの値を読む（読めるまで待つ）
  await page.waitForFunction(
    () => parseFloat(getComputedStyle(document.querySelector('.sidebar-stat .count-badge')).animationDuration) < 0.001,
    null,
    { timeout: 2000 },
  );
  await assertClean(t, app, assert);
});

test('IME: 変換を確定する Enter では登録しない（クイック追加・日付ごとの追加欄・カレンダーの追加欄・詳細のタスク名）', async (t) => {
  const app = await open([makeTask({ title: '元の名前', scheduledDate: '2026-12-03' })]);
  t.after(() => app.close());
  const { page } = app;
  const cdp = await page.context().newCDPSession(page);
  // ブラウザの日本語入力と同じ経路で「変換中」の状態を作り、確定の Enter（keyCode 229）を送る
  const composeAndCommit = async (reading, text) => {
    await cdp.send('Input.imeSetComposition', { text: reading, selectionStart: reading.length, selectionEnd: reading.length });
    await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.insertText', { text });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  };

  // クイック追加
  await page.keyboard.press('Control+k');
  await composeAndCommit('みつもり', '見積');
  await page.waitForTimeout(150);
  assert.equal(await page.inputValue('#quick-add-input'), '見積');
  assert.equal((await readStoredTasks(page)).length, 1, '確定の Enter では登録しない');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#quick-add-input').value === '');
  await closeSetup(page);
  assert.ok(await stored(page, '見積'));

  // 今日・今週の追加欄
  await page.keyboard.press('Escape');
  await page.keyboard.press('3');
  await page.click('.panel-today button:has-text("今日に追加")');
  await waitFocus(page, () => document.activeElement?.id === 'planner-add-2026-12-03');
  await composeAndCommit('かいぎ', '会議');
  await page.waitForTimeout(150);
  assert.equal(await page.inputValue('#planner-add-2026-12-03'), '会議');
  assert.equal(await stored(page, '会議'), undefined);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#planner-add-2026-12-03').value === '');
  await closeSetup(page);
  assert.equal((await stored(page, '会議')).scheduledDate, '2026-12-03');

  // カレンダーの追加欄
  await page.keyboard.press('Escape');
  await page.keyboard.press('4');
  await page.focus('#calendar-add');
  await composeAndCommit('しりょう', '資料');
  await page.waitForTimeout(150);
  assert.equal(await stored(page, '資料'), undefined);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#calendar-add').value === '');
  await closeSetup(page);
  assert.ok(await stored(page, '資料'));

  // 詳細のタスク名（Enter で確定して保存する欄）
  await page.keyboard.press('Escape');
  await page.keyboard.press('1');
  await page.click('.panel-today .task-row:has-text("元の名前") .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.focus('#detail-title');
  await page.keyboard.press('End');
  await composeAndCommit('へんこう', '変更');
  await page.waitForTimeout(150);
  assert.equal(await page.inputValue('#detail-title'), '元の名前変更');
  assert.ok(await page.evaluate(() => document.activeElement?.id === 'detail-title'), '確定の Enter では欄を抜けない');
  await page.keyboard.press('Enter');
  await page.waitForFunction(async () => document.activeElement?.id !== 'detail-title');
  await page.waitForFunction(() => document.querySelector('.save-state')?.textContent.includes('保存済み'));
  assert.ok(await stored(page, '元の名前変更'));
  await assertClean(t, app, assert);
});

test('キーボードだけで主要操作が完結する: 追加 → 詳細で編集 → 列の移動 → 完了 → 削除、カレンダー・今日／今週での追加', async (t) => {
  const app = await open();
  t.after(() => app.close());
  const { page } = app;
  const kb = page.keyboard;
  const titleOf = async (title) => {
    const task = await stored(page, title);
    assert.ok(task, `「${title}」が保存されている`);
    return task;
  };

  // 1. クイック追加
  await kb.press('Control+k');
  await kb.type('キーボードだけのタスク');
  await kb.press('Enter');
  await page.waitForFunction(() => document.querySelector('#quick-add-input').value === '');
  await closeSetup(page);
  assert.equal((await titleOf('キーボードだけのタスク')).status, 'inbox');

  // 2. カンバンへ移り、カードを Enter で開く
  await kb.press('Escape');
  await kb.press('2');
  await waitFocus(page, () => document.activeElement?.matches('.page-title'));
  await tabTo(page, '.kanban-card-main');
  assert.ok(await hasFocusRing(page), 'カードのフォーカス位置が見える');
  await kb.press('Enter');
  await page.waitForSelector('dialog.dialog-detail[open]');
  assert.ok(await focusedMatches(page, '#detail-title'), '詳細を開くとタスク名へフォーカス');

  // 3. 詳細: 優先度（矢印キー）、予定日（「明日」ボタン）、期限（「来週」ボタン）
  //    日付入力欄への直接入力は、年月日の並びがブラウザの表示言語で変わるためボタンで確認する
  await tabTo(page, '.segmented-detail-priority input:checked');
  await kb.press('ArrowLeft'); // 中 → 高
  await tabTo(page, '[aria-label="予定日をすばやく設定"] .quick-date');
  await kb.press('Tab'); // 今日 → 明日
  assert.equal(await focusedText(page), '明日');
  await kb.press('Enter');
  await tabTo(page, '[aria-label="期限をすばやく設定"] .quick-date');
  await kb.press('Tab');
  await kb.press('Tab'); // 今日 → 明日 → 来週
  assert.equal(await focusedText(page), '来週');
  await kb.press('Space');
  await page.waitForFunction(() => document.querySelector('#detail-due').value === '2026-12-07');
  await page.waitForFunction(() => document.querySelector('.save-state')?.textContent.includes('保存済み'));
  let task = await titleOf('キーボードだけのタスク');
  assert.deepEqual([task.priority, task.scheduledDate, task.dueDate], ['high', '2026-12-04', '2026-12-07']);
  await kb.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await waitFocus(page, () => document.activeElement?.matches('.kanban-card-main') && document.activeElement.textContent.includes('キーボードだけのタスク'), undefined, '閉じるとカードへ戻る');

  // 4. Shift+→ で未着手へ、Space で完了
  await kb.press('Shift+ArrowRight');
  await page.waitForSelector('.kanban-column[data-status="todo"] .kanban-card');
  await waitFocus(page, () => document.activeElement?.closest('.kanban-column')?.dataset.status === 'todo');
  await kb.press('Shift+Tab');
  assert.ok(await focusedMatches(page, '.checkbox'));
  await kb.press('Space');
  await page.waitForSelector('.kanban-column[data-status="done"] .kanban-card');
  await waitFocus(page, () => document.activeElement?.matches('.kanban-column[data-status="done"] .checkbox'));
  task = await titleOf('キーボードだけのタスク');
  assert.equal(task.status, 'done');
  assert.ok(task.completedAt);

  // 5. Delete で削除（確認ダイアログもキーボードで）
  await kb.press('Tab');
  await kb.press('Delete');
  await page.waitForSelector('dialog.dialog-confirm[open]');
  await kb.press('Tab');
  await kb.press('Enter');
  await waitFocus(page, () => document.activeElement?.matches('.kanban-column[data-status="done"] h2'));
  assert.deepEqual(await readStoredTasks(page), []);

  // 6. カレンダー: 日付を矢印キーで選び、右のパネルから追加
  await kb.press('4');
  await page.waitForSelector('.calendar-grid');
  await tabTo(page, '.calendar-cell');
  await kb.press('ArrowRight');
  await kb.press('Enter');
  await tabTo(page, '#calendar-add');
  await kb.type('カレンダーで追加');
  await kb.press('Enter');
  await page.waitForSelector('.calendar-cell[data-date="2026-12-04"] .calendar-chip');
  await closeSetup(page);
  task = await titleOf('カレンダーで追加');
  assert.deepEqual([task.status, task.scheduledDate], ['todo', '2026-12-04']);

  // 7. 今日・今週: 週ストリップで日付を選び、その日に追加
  await kb.press('Escape');
  await kb.press('3');
  await page.waitForSelector('.week-strip');
  await tabTo(page, '.strip-day[data-date="2026-12-02"]');
  await kb.press('Enter');
  await page.waitForSelector('.panel-day');
  await tabTo(page, '.day-add-button');
  await kb.press('Enter');
  await waitFocus(page, () => document.activeElement?.id === 'planner-add-2026-12-02');
  await kb.type('水曜に追加');
  await kb.press('Enter');
  await closeSetup(page);
  await page.waitForSelector('.panel-day .task-row');
  await kb.press('Escape');
  await waitFocus(page, () => document.activeElement?.matches('.day-add-button'));
  task = await titleOf('水曜に追加');
  assert.deepEqual([task.status, task.scheduledDate], ['todo', '2026-12-02']);

  // 8. ダッシュボードへ戻り、ショートカット一覧を開いて閉じる
  await kb.press('1');
  await waitFocus(page, () => document.activeElement?.matches('.page-title') && document.activeElement.textContent === '12月3日(木)');
  await kb.press('?');
  await page.waitForSelector('dialog.dialog-shortcuts[open]');
  await kb.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await waitFocus(page, () => document.activeElement?.matches('.page-title'), undefined, '閉じると見出しへ戻る');
  await assertClean(t, app, assert);
});
