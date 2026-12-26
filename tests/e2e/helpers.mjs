// E2E テスト共通: ブラウザ起動・監視（外部通信・コンソールエラー・CSP 違反）・データ投入
//
// 実行するブラウザ:
//   CHROMIUM_PATH=/path/to/chrome npm run test:e2e   … 指定した Chromium
//   E2E_CHANNEL=msedge npm run test:e2e              … Windows にインストール済みの Edge
// 事前に npm run build で dist/QuickTask.html を作っておくこと。

import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const APP_URL = pathToFileURL(join(root, 'dist', 'QuickTask.html')).href;
export const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || null;

const launchOptions = {
  headless: process.env.E2E_HEADED !== '1',
  ...(process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {}),
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
};

const contextOptions = {
  viewport: { width: 1440, height: 900 },
  locale: 'ja-JP',
  timezoneId: 'Asia/Tokyo',
  acceptDownloads: true,
};

/**
 * 監視付きのブラウザコンテキストを用意する。
 * @param {{persistentDir?: string, preferences?: object, appMode?: boolean, url?: string}} options
 *   appMode: Edge のアプリモードと同じく --app=URL で起動する（専用ウィンドウ）
 */
export async function openApp({ persistentDir, preferences, time, beforeLoad, appMode = false, url = APP_URL } = {}) {
  let browser = null;
  let context;
  let tempDir = null;
  if (persistentDir || preferences || appMode) {
    const dir = persistentDir ?? (tempDir = mkdtempSync(join(process.env.E2E_TMP || tmpdir(), 'quicktask-e2e-')));
    if (preferences) {
      mkdirSync(join(dir, 'Default'), { recursive: true });
      writeFileSync(join(dir, 'Default', 'Preferences'), JSON.stringify(preferences));
    }
    context = await chromium.launchPersistentContext(dir, {
      ...launchOptions,
      ...contextOptions,
      ...(appMode ? { args: [`--app=${url}`] } : {}),
    });
  } else {
    browser = await chromium.launch(launchOptions);
    context = await browser.newContext(contextOptions);
  }

  const monitor = { externalRequests: [], consoleErrors: [], pageErrors: [] };
  context.on('request', (req) => {
    const url = req.url();
    if (!/^(file|blob|data):/.test(url)) monitor.externalRequests.push(url);
  });
  // 万一外部通信が発生してもネットワークには出さない（記録は上で行う）
  await context.route(/^https?:/, (route) => route.abort());
  await context.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  if (time) {
    await context.clock.install({ time });
    await context.clock.resume();
  }

  const page = appMode
    ? (context.pages().find((p) => p.url().startsWith('file:')) ?? (await context.waitForEvent('page')))
    : (context.pages()[0] ?? (await context.newPage()));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') monitor.consoleErrors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => monitor.pageErrors.push(e.message));
  if (beforeLoad) await beforeLoad(page);
  if (appMode) await page.reload(); // 監視用の初期化スクリプトを最初の表示にも適用する
  else await page.goto(url);

  return {
    page,
    context,
    monitor,
    async cspViolations() {
      return page.evaluate(() => window.__cspViolations);
    },
    async close() {
      await context.close();
      if (browser) await browser.close();
      if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

export async function waitReady(page) {
  await page.waitForSelector('.app[data-phase="ready"]', { timeout: 10_000 });
}

/** 追加した直後の設定画面（決定 Q14）が開くのを待ち、何も選ばずに閉じる */
export async function closeSetup(page, key = 'Enter') {
  await page.waitForSelector('dialog.dialog-setup[open]');
  await page.keyboard.press(key);
  await page.waitForSelector('dialog.dialog-setup:not([open])', { state: 'attached' });
}

/** クイック追加でタスクを登録し、保存完了（入力欄が空になる）まで待って、設定画面を閉じる */
export async function quickAdd(page, title) {
  await page.fill('#quick-add-input', title);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#quick-add-input').value === '');
  await closeSetup(page);
}

/** IndexedDB の全タスクを読む（画面ではなく保存内容を確認するため） */
export function readStoredTasks(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('quicktask');
        req.onsuccess = () => {
          const db = req.result;
          const get = db.transaction('tasks').objectStore('tasks').getAll();
          get.onsuccess = () => {
            db.close();
            resolve(get.result);
          };
          get.onerror = () => reject(get.error);
        };
        req.onerror = () => reject(req.error);
      }),
  );
}

/** IndexedDB にタスクを直接書き込み、再読み込みする（日付分類の表示確認用） */
export async function seedTasks(page, tasks) {
  await waitReady(page);
  await page.evaluate(
    (list) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('quicktask');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('tasks', 'readwrite');
          for (const t of list) tx.objectStore('tasks').put(t);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      }),
    tasks,
  );
  await page.reload();
  await waitReady(page);
}

let seq = 0;
/** テスト用タスク（必要な項目だけ上書き） */
export function makeTask(overrides = {}) {
  seq++;
  const created = new Date(Date.UTC(2026, 10, 1, 0, 0, seq)).toISOString();
  return {
    id: `seed-${seq}`,
    title: `タスク${seq}`,
    description: '',
    status: 'todo',
    priority: 'medium',
    category: null,
    color: null,
    scheduledDate: null,
    dueDate: null,
    createdAt: created,
    updatedAt: created,
    completedAt: null,
    ...overrides,
  };
}

/** 書き込みを失敗させる（保存失敗時の動作確認用）。mode: 'abort' | 'quota' */
export function installWriteFailure(page) {
  return page.addInitScript(() => {
    for (const method of ['add', 'put', 'delete', 'clear']) {
      const original = IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method] = function patched(...args) {
        if (window.__failWrites === 'quota') throw new DOMException('テスト用の容量不足', 'QuotaExceededError');
        const request = original.apply(this, args);
        if (window.__failWrites === 'abort') this.transaction.abort();
        return request;
      };
    }
  });
}

/**
 * 保存先を選ぶ画面（showSaveFilePicker）の代わりを入れる。
 * ヘッドレスの Chromium では本物の画面を出せず、常に「キャンセル」扱いになるため（Phase 4 で確認）。本物の画面は Edge 実機で確認する。
 * window.__picker.mode: 'save'（既定）| 'cancel'（利用者が閉じた）| 'blocked'（ポリシーで禁止）| 'write-fail'（書き込み失敗）| 'mismatch'（読み戻すと内容が違う）
 * window.__picker.files: 保存されたファイル [{name, text}] / calls: 呼び出し時の引数 / closeDelay: 書き込み完了までの待ち時間（ms）
 */
export function installSavePicker(page) {
  return page.addInitScript(() => {
    const picker = (window.__picker = { mode: 'save', files: [], calls: [], closeDelay: 0 });
    window.showSaveFilePicker = async (options) => {
      picker.calls.push(JSON.parse(JSON.stringify(options)));
      if (picker.mode === 'cancel') throw new DOMException('The user aborted a request.', 'AbortError');
      if (picker.mode === 'blocked') throw new DOMException('テスト用: ポリシーで禁止', 'SecurityError');
      const name = options.suggestedName;
      let content = '';
      return {
        kind: 'file',
        name,
        async createWritable() {
          let pending = '';
          return {
            async write(data) {
              pending += data;
            },
            async close() {
              if (picker.closeDelay) await new Promise((r) => setTimeout(r, picker.closeDelay));
              if (picker.mode === 'write-fail') throw new DOMException('テスト用の書き込み失敗', 'QuotaExceededError');
              content = pending;
              picker.files.push({ name, text: content });
            },
            async abort() {},
          };
        },
        async getFile() {
          return new File([picker.mode === 'mismatch' ? content.slice(1) : content], name);
        },
      };
    };
  });
}

/** 保存先を選ぶ画面が使えない環境（http:// の社内サーバーなど）を再現する */
export function removeSavePicker(page) {
  return page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true, writable: true });
  });
}

/** 保存先を選ぶ画面で保存されたファイル（内容は JSON として解析） */
export async function pickerFiles(page) {
  const files = await page.evaluate(() => window.__picker.files);
  return files.map((f) => ({ name: f.name, data: JSON.parse(f.text) }));
}

export async function screenshot(page, name) {
  if (!SCREENSHOT_DIR) return;
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SCREENSHOT_DIR, `${name}.png`), animations: 'disabled' });
}

/** 各テスト終了時の共通検証: 外部通信なし・コンソールエラーなし・CSP 違反なし */
export async function assertClean(t, app, assert) {
  assert.deepEqual(app.monitor.externalRequests, [], '外部通信が発生していない');
  assert.deepEqual(app.monitor.pageErrors, [], '未処理の例外がない');
  assert.deepEqual(app.monitor.consoleErrors, [], 'コンソールにエラー・警告がない');
  assert.deepEqual(await app.cspViolations(), [], 'CSP 違反がない');
}
