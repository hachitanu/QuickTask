// 性能テスト（NFR-08）: タスク 5,000 件で、起動 1 秒以内・操作の反映 100ms 以内
// 計測値はテスト環境の性能に左右されるため、結果を出力したうえで目標値で判定する。
//
// 起動時間はテスト側（Node）の時計で「再読み込みの指示 → タスクの行が表示される」までを測る。
// ページ内の performance.now() は、日付を固定するための時計（clock.install）に置き換えられており、
// 再読み込みをまたいで進み続けるため、ページを開いてからの時間としては使えない（Phase 3 で判明・修正）。
// 操作の反映（追加・完了・画面切替など）は同じページ内の差分なので、ページ内の時計で正しく測れる。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClean, makeTask, openApp, seedTasks, waitReady } from './helpers.mjs';

const STARTUP_LIMIT_MS = 1000;
const INTERACTION_LIMIT_MS = 100;
const SWITCH_LIMIT_MS = 100; // 画面切替（全件の集計と描画を含む）

function generateTasks(count) {
  const statuses = ['inbox', 'todo', 'doing', 'waiting', 'done'];
  return Array.from({ length: count }, (_, i) => {
    const status = statuses[i % 4];
    const day = String(1 + (i % 28)).padStart(2, '0');
    return makeTask({
      id: `perf-${i}`,
      title: `性能テスト用タスク ${i} 設計書レビューと顧客回答の準備`,
      description: '詳細説明'.repeat(50),
      status,
      priority: ['high', 'medium', 'low'][i % 3],
      category: `案件${i % 12}`,
      scheduledDate: i % 5 ? `2026-12-${day}` : null,
      dueDate: i % 7 ? null : `2026-12-${day}`,
      completedAt: status === 'done' ? '2026-12-02T01:00:00.000Z' : null,
    });
  });
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

test('性能: 5,000 件で起動 1 秒以内、追加・完了の反映 100ms 以内、画面切替・カンバンの移動 100ms 以内', async (t) => {
  const app = await openApp({ time: new Date('2026-12-03T10:00:00+09:00') });
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, generateTasks(5000));

  const startup = [];
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    await page.reload({ waitUntil: 'commit' });
    await page.waitForSelector('.panel-today .task-row');
    startup.push(Math.round(performance.now() - start));
  }
  await waitReady(page);

  const add = await page.evaluate(async () => {
    const input = document.querySelector('#quick-add-input');
    const badge = () => document.querySelector('.sidebar-stat .count-badge').textContent;
    const results = [];
    for (let i = 0; i < 5; i++) {
      const before = badge();
      input.value = `計測 ${i}`;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
      const start = performance.now();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await new Promise((resolve) => {
        const check = () => (badge() !== before ? resolve() : requestAnimationFrame(check));
        check();
      });
      results.push(Math.round(performance.now() - start));
    }
    return results;
  });

  // 追加した直後の設定画面（決定 Q14）を閉じる
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dialog-setup:not([open])', { state: 'attached' });

  const complete = await page.evaluate(async () => {
    const doneCount = () => document.querySelector('.is-done-group .group-count')?.textContent ?? '0';
    const results = [];
    for (let i = 0; i < 5; i++) {
      const before = doneCount();
      const start = performance.now();
      document.querySelector('.panel-today .task-group:not(.is-done-group) .task-row .checkbox').click();
      await new Promise((resolve) => {
        const check = () => (doneCount() !== before ? resolve() : requestAnimationFrame(check));
        check();
      });
      results.push(Math.round(performance.now() - start));
    }
    return results;
  });

  // 画面の切り替え（メニューのクリックから、その画面の内容が描画されるまで）
  const switching = {};
  for (const [route, selector] of [['kanban', '.kanban-card'], ['planner', '.strip-day'], ['calendar', '.calendar-chip'], ['dashboard', '.panel-today .task-row']]) {
    switching[route] = await page.evaluate(
      async ([r, sel]) => {
        const results = [];
        for (let i = 0; i < 5; i++) {
          location.hash = '#/dashboard';
          if (r === 'dashboard') location.hash = '#/kanban';
          await new Promise((resolve) => setTimeout(resolve, 150));
          const start = performance.now();
          document.querySelector(`.nav-item[href="#/${r}"]`).click();
          await new Promise((resolve) => {
            const check = () => (document.querySelector(`.content[data-route="${r}"] ${sel}`) ? resolve() : requestAnimationFrame(check));
            check();
          });
          results.push(Math.round(performance.now() - start));
        }
        return results;
      },
      [route, selector],
    );
  }

  // カンバンでカードを隣の列へ移動（Shift+→ から移動先の列に表示されるまで）
  await page.click('.nav-item[href="#/kanban"]');
  await page.waitForSelector('.kanban-column[data-status="inbox"] .kanban-card');
  const kanbanMove = await page.evaluate(async () => {
    const results = [];
    for (let i = 0; i < 5; i++) {
      const card = document.querySelector('.kanban-column[data-status="inbox"] .kanban-card');
      const id = card.dataset.cardId;
      card.querySelector('.kanban-card-main').focus();
      const start = performance.now();
      card.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true }));
      await new Promise((resolve) => {
        const check = () => (document.querySelector(`.kanban-column[data-status="todo"] [data-card-id="${id}"]`) ? resolve() : requestAnimationFrame(check));
        check();
      });
      results.push(Math.round(performance.now() - start));
    }
    return results;
  });

  t.diagnostic(`起動（ms）: ${startup.join(', ')} / クイック追加（ms）: ${add.join(', ')} / 完了（ms）: ${complete.join(', ')}`);
  t.diagnostic(`画面切替（ms）: ${Object.entries(switching).map(([r, v]) => `${r} ${v.join(', ')}`).join(' / ')} / カンバンの移動（ms）: ${kanbanMove.join(', ')}`);
  assert.ok(median(startup) < STARTUP_LIMIT_MS, `起動の中央値 ${median(startup)}ms < ${STARTUP_LIMIT_MS}ms`);
  assert.ok(median(add) < INTERACTION_LIMIT_MS, `クイック追加の中央値 ${median(add)}ms < ${INTERACTION_LIMIT_MS}ms`);
  assert.ok(median(complete) < INTERACTION_LIMIT_MS, `完了の中央値 ${median(complete)}ms < ${INTERACTION_LIMIT_MS}ms`);
  assert.ok(median(kanbanMove) < INTERACTION_LIMIT_MS, `カンバンの移動の中央値 ${median(kanbanMove)}ms < ${INTERACTION_LIMIT_MS}ms`);
  for (const [route, values] of Object.entries(switching)) {
    assert.ok(median(values) < SWITCH_LIMIT_MS, `${route} への切替の中央値 ${median(values)}ms < ${SWITCH_LIMIT_MS}ms`);
  }
  await assertClean(t, app, assert);
});
