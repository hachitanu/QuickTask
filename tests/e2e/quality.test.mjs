// Phase 5 E2E テスト: オフラインでの動作、画面幅・高さごとの表示崩れ、長い文字列
// dist/QuickTask.html を file:// で開いて操作する

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertClean, installSavePicker, makeTask, openApp, pickerFiles, quickAdd, readStoredTasks, screenshot, seedTasks, waitReady,
} from './helpers.mjs';

// 2026-12-03（木）10:00 JST を「今日」とする
const NOW = new Date('2026-12-03T10:00:00+09:00');
const ROUTES = ['dashboard', 'kanban', 'planner', 'calendar'];

const LONG_URL = `https://intra.example.co.jp/sites/project/Shared%20Documents/${'a'.repeat(120)}/spec.xlsx`;
const LONG_CATEGORY = 'カテゴリ名がとても長い場合のテスト用カテゴリ名カテゴリ名';

/** 横方向にはみ出している箇所（ページ全体・本文・行・カード・パネル・開いているダイアログ） */
function horizontalOverflow(page) {
  return page.evaluate(() => {
    const found = [];
    const over = (el) => el.scrollWidth > el.clientWidth + 1;
    if (document.documentElement.scrollWidth > innerWidth) found.push('page');
    const main = document.querySelector('.main');
    if (main && over(main)) found.push('main');
    for (const el of document.querySelectorAll('.task-row, .kanban-card, .panel, .calendar-cell, dialog[open]')) {
      if (over(el)) found.push(el.className.split(' ')[0]);
    }
    return [...new Set(found)];
  });
}

async function goTo(page, route) {
  await page.evaluate((r) => {
    location.hash = `#/${r}`;
  }, route);
  await page.waitForSelector(`.content[data-route="${route}"]`);
}

test('オフライン: ネットワークがなくても、起動・追加・編集・完了・保存の保持・エクスポートができる', async (t) => {
  const app = await openApp({
    time: NOW,
    beforeLoad: async (page) => {
      await page.context().setOffline(true);
      await installSavePicker(page);
    },
  });
  t.after(() => app.close());
  const { page } = app;
  await waitReady(page);
  assert.equal(await page.evaluate(() => navigator.onLine), false, 'オフラインの状態で開いている');

  await quickAdd(page, 'オフラインで追加したタスク');
  await page.click('.panel-inbox .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.fill('#detail-category', 'オフライン');
  await page.keyboard.press('Tab');
  await page.click('.segmented-detail-status .segment-todo');
  await page.click('.detail-header .checkbox');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dialog-detail', { state: 'hidden' });

  await page.reload();
  await waitReady(page);
  const [stored] = await readStoredTasks(page);
  assert.equal(stored.title, 'オフラインで追加したタスク');
  assert.equal(stored.category, 'オフライン');
  assert.equal(stored.status, 'done', '再読み込み後も保持');

  await page.click('.sidebar-data');
  await page.click('.data-row .btn-primary');
  await page.waitForSelector('dialog.dialog-data .toast:has-text("エクスポートしました")');
  const [file] = await pickerFiles(page);
  assert.equal(file.data.tasks[0].title, 'オフラインで追加したタスク');
  await assertClean(t, app, assert);
});

test('レイアウト: 長いタスク名・カテゴリ名でも、各画面幅（1920〜720px）で横にはみ出さない', async (t) => {
  const app = await openApp({ time: NOW });
  t.after(() => app.close());
  const { page } = app;
  const tasks = [
    makeTask({ title: LONG_URL, dueDate: '2026-12-03', category: LONG_CATEGORY, description: 'x'.repeat(3000) }),
    makeTask({ title: 'あ'.repeat(200), status: 'inbox', category: LONG_CATEGORY }),
    makeTask({ title: 'W'.repeat(80), status: 'doing', scheduledDate: '2026-12-03', priority: 'high' }),
    makeTask({ title: '設計書レビュー指摘の反映（基本設計 第3章・画面遷移図の修正を含む）', dueDate: '2026-12-01', priority: 'high' }),
  ];
  for (let i = 1; i <= 14; i++) tasks.push(makeTask({ title: `同じ日のタスク${i}`, scheduledDate: '2026-12-04' }));
  await seedTasks(page, tasks);

  for (const width of [1920, 1280, 960, 720]) {
    await page.setViewportSize({ width, height: 800 });
    for (const route of ROUTES) {
      await goTo(page, route);
      assert.deepEqual(await horizontalOverflow(page), [], `${width}px の ${route}`);
      await screenshot(page, `50-long-${route}-${width}`);
    }
  }

  // 長いカテゴリ名は 1 行で「…」にし、全体はマウスを重ねると見える
  await page.setViewportSize({ width: 1280, height: 800 });
  await goTo(page, 'dashboard');
  const chip = page.locator('.panel-today .chip-category').first();
  assert.equal(await chip.getAttribute('title'), LONG_CATEGORY);
  const chipBox = await chip.evaluate((el) => ({
    clipped: el.scrollWidth > el.clientWidth,
    height: el.getBoundingClientRect().height,
    ellipsis: getComputedStyle(el).textOverflow,
  }));
  assert.deepEqual(chipBox, { clipped: true, height: 22, ellipsis: 'ellipsis' });

  // 詳細を開いたときは、入力欄に収まらないタスク名の先頭を表示する
  await page.click(`.panel-today .task-row-main:has-text("intra.example")`);
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.waitForFunction(() => document.activeElement?.id === 'detail-title');
  await page.waitForTimeout(50);
  assert.deepEqual(
    await page.evaluate(() => {
      const el = document.querySelector('#detail-title');
      return { start: el.selectionStart, scrollLeft: el.scrollLeft, overflowing: el.scrollWidth > el.clientWidth };
    }),
    { start: 0, scrollLeft: 0, overflowing: true },
  );
  await page.keyboard.press('End');
  await page.keyboard.type('（追記）');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.save-state.is-saved');
  const saved = (await readStoredTasks(page)).find((x) => x.id === tasks[0].id);
  assert.equal(saved.title, `${LONG_URL}（追記）`, '末尾への追記はこれまでどおりできる');
  await assertClean(t, app, assert);
});

test('レイアウト: 縦が短い画面（1366×768 の PC を 125% 表示など）でも、ダイアログの見出しと操作ボタンが見え、本文はスクロールできる', async (t) => {
  const app = await openApp({ time: NOW, beforeLoad: installSavePicker });
  t.after(() => app.close());
  const { page } = app;
  await seedTasks(page, [makeTask({ title: '見積書の修正（A社）', dueDate: '2026-12-03', description: '手順\n'.repeat(40) })]);

  const dialogs = [
    ['detail', () => page.click('.panel-today .task-row-main'), '.detail-header', '.detail-footer'],
    ['data', () => page.click('.sidebar-data'), '.data-header', '.data-footer'],
    ['desktop', () => page.click('.sidebar-desktop'), '.desktop-guide-header', '.desktop-guide-footer'],
    ['shortcuts', () => page.keyboard.press('?'), '.shortcuts-header', null],
  ];
  for (const [width, height] of [[1093, 530], [720, 500]]) {
    await page.setViewportSize({ width, height });
    for (const [name, open, header, footer] of dialogs) {
      await open();
      await page.waitForSelector(`dialog.dialog-${name}[open]`);
      await page.waitForTimeout(250); // 開くときのアニメーション
      const r = await page.evaluate(
        ({ name, header, footer }) => {
          const dialog = document.querySelector(`dialog.dialog-${name}`);
          const box = (sel) => dialog.querySelector(sel)?.getBoundingClientRect() ?? null;
          const body = [...dialog.querySelectorAll('.detail-body, .data-body, .desktop-guide-body, .shortcuts-body')].at(-1);
          const d = dialog.getBoundingClientRect();
          const h = box(header);
          const f = footer ? box(footer) : null;
          return {
            inViewport: d.top >= 0 && d.bottom <= innerHeight,
            headerVisible: h.top >= d.top && h.bottom <= d.bottom,
            footerVisible: f ? f.top >= d.top && f.bottom <= d.bottom : true,
            bodyScrolls: body.scrollHeight > body.clientHeight && getComputedStyle(body).overflowY === 'auto',
          };
        },
        { name, header, footer },
      );
      assert.deepEqual(r, { inViewport: true, headerVisible: true, footerVisible: true, bodyScrolls: true }, `${width}×${height} の ${name}`);
      await screenshot(page, `51-short-${name}-${width}x${height}`);
      await page.keyboard.press('Escape');
      await page.waitForSelector(`dialog.dialog-${name}`, { state: 'hidden' });
    }
  }

  // 本文をスクロールして一番下の項目まで操作できる（詳細のカテゴリ）
  await page.click('.panel-today .task-row-main');
  await page.waitForSelector('dialog.dialog-detail[open]');
  await page.fill('#detail-category', '短い画面');
  await page.click('.detail-footer .btn-danger-ghost');
  await page.waitForSelector('dialog.dialog-confirm[open]');
  await page.click('dialog.dialog-confirm .btn-danger');
  await page.waitForSelector('dialog.dialog-detail', { state: 'hidden' });
  assert.deepEqual(await readStoredTasks(page), [], 'フッターの［削除］が押せる');
  await assertClean(t, app, assert);
});
