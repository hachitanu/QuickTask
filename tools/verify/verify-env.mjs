// QuickTask Phase 0: file:// 環境での IndexedDB / ストレージ / 外部通信の自動検証スクリプト
//
// 使い方:
//   npm install            (devDependency の playwright-core のみ)
//   node tools/verify/verify-env.mjs                    … CHROMIUM_PATH のブラウザで検証
//   node tools/verify/verify-env.mjs --channel msedge   … Windows にインストール済みの Edge で検証
//
// 検証内容は docs/TECHNICAL_DESIGN.md「Phase 0 技術検証結果」を参照。
// 外部への通信は発生させません（http(s) リクエストはすべて記録したうえで遮断します）。

import { chromium } from 'playwright-core';
import { mkdtempSync, cpSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, extname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const envCheckDir = resolve(here, '../env-check');
const workRoot = mkdtempSync(join(process.env.VERIFY_TMP || tmpdir(), 'quicktask-verify-'));
const channelIdx = process.argv.indexOf('--channel');
const launchBase = {
  headless: !process.argv.includes('--headed'),
  ...(channelIdx > -1 ? { channel: process.argv[channelIdx + 1] } : {}),
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
};

const report = [];
const externalRequests = [];
const consoleErrors = [];
const record = (name, pass, detail) => {
  report.push({ name, pass, detail });
  console.log(`${pass === true ? 'PASS' : pass === false ? 'FAIL' : 'INFO'}  ${name}  ${detail ?? ''}`);
};

function instrument(context, label) {
  context.on('request', (req) => {
    const url = req.url();
    if (!/^(file:|blob:|data:)/.test(url) && !url.startsWith('http://127.0.0.1:')) externalRequests.push(`${label}: ${url}`);
  });
  // 外部への通信は（万一発生しても）ネットワークに出さない
  context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
}

const watchedPages = new WeakSet();
function watchConsole(page, label) {
  if (watchedPages.has(page)) return;
  watchedPages.add(page);
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${label}: ${m.text()}`); });
}

async function openPersistent(userDataDir, label) {
  const ctx = await chromium.launchPersistentContext(userDataDir, { ...launchBase, acceptDownloads: true });
  instrument(ctx, label);
  return ctx;
}

async function runEnvCheck(ctx, url) {
  const page = ctx.pages()[0] ?? await ctx.newPage();
  watchConsole(page, url);
  await page.goto(url);
  await page.waitForFunction(() => window.__envCheckDone === true, null, { timeout: 15000 });
  const results = await page.evaluate(() => window.__envCheckResults);
  const byId = Object.fromEntries(results.map((r) => [r.id, r]));
  return { page, results, byId, openCount: await page.evaluate(() => window.__envCheckOpenCount ?? null) };
}

const fileUrl = pathToFileURL(join(envCheckDir, 'env-check.html')).href;
const profileA = join(workRoot, 'profile-a');

// ---- T1: file:// で基本機能 ----
let ctx = await openPersistent(profileA, 'T1');
let r = await runEnvCheck(ctx, fileUrl);
console.log('\n--- env-check results (file://) ---');
for (const x of r.results) console.log(`  [${x.status}] ${x.label}: ${x.detail}`);
console.log('');
record('T1 file:// で IndexedDB を開ける', r.byId['idb.open']?.status === 'ok', r.byId['idb.open']?.detail);
record('T1 location.origin / isSecureContext', null, `${r.byId['env.protocol']?.detail} / ${r.byId['env.secure']?.detail}`);
record('T1 トランザクション abort で書き込みが破棄される', r.byId['idb.atomic']?.status === 'ok', r.byId['idb.atomic']?.detail);
record('T1 ES Modules は file:// で読み込めない（想定）', r.byId['script.module']?.status !== 'ok', r.byId['script.module']?.detail);
record('T1 通常 script は file:// で読み込める', r.byId['script.classic']?.status === 'ok', r.byId['script.classic']?.detail);
record('T1 fetch は file:// で使えない（想定）', null, r.byId['fetch.local']?.detail);

// ---- T2: 再読み込み後のデータ保持 ----
const before = r.openCount;
await r.page.reload();
await r.page.waitForFunction(() => window.__envCheckDone === true);
const afterReload = await r.page.evaluate(() => window.__envCheckOpenCount);
record('T2 再読み込み後もデータ保持', afterReload === before + 1, `openCount ${before} -> ${afterReload}`);

// ---- T7: エクスポート（Blob ダウンロード） ----
const [download] = await Promise.all([r.page.waitForEvent('download'), r.page.click('#btn-download')]);
const dlPath = join(workRoot, 'download.json');
await download.saveAs(dlPath);
let dlOk = false;
try { dlOk = JSON.parse(readFileSync(dlPath, 'utf8')).format === 'quicktask-envcheck'; } catch { /* noop */ }
record('T7 file:// から Blob ダウンロードで JSON 保存', dlOk, `suggestedFilename=${download.suggestedFilename()}`);

// ---- T8: インポート（ファイル選択→読込） ----
await r.page.setInputFiles('#file-input', dlPath);
await r.page.waitForFunction(() => document.getElementById('log').textContent.includes('読込'));
const importLog = await r.page.textContent('#log');
record('T8 file:// で input[type=file] から JSON 読込', importLog.includes('読込成功'), importLog.trim().split('\n').pop());

// ---- T9: 永続化リクエスト ----
await r.page.click('#btn-persist');
await r.page.waitForFunction(() => document.getElementById('log').textContent.includes('永続化リクエスト'));
const persistLog = (await r.page.textContent('#log')).trim().split('\n').pop();
record('T9 navigator.storage.persist()（file://, 新規プロファイル）', null, persistLog);

// ---- T11: 性能（5,000件の書き込み・全件読込・1件更新） ----
const bench = await r.page.evaluate(async () => {
  const open = () => new Promise((res, rej) => { const q = indexedDB.open('quicktask-bench', 1); q.onupgradeneeded = () => { const s = q.result.createObjectStore('tasks', { keyPath: 'id' }); s.createIndex('status', 'status'); s.createIndex('dueDate', 'dueDate'); }; q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const done = (tx) => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
  const db = await open();
  const N = 5000;
  const now = new Date().toISOString();
  const mk = (i) => ({ id: crypto.randomUUID(), title: `タスク ${i} 設計書レビューと顧客回答の準備`, description: 'x'.repeat(200), status: ['inbox', 'todo', 'doing', 'done'][i % 4], priority: ['high', 'medium', 'low'][i % 3], category: `案件${i % 10}`, scheduledDate: '2026-12-03', dueDate: '2026-12-10', createdAt: now, updatedAt: now, completedAt: null });
  let t = performance.now();
  const tx = db.transaction('tasks', 'readwrite'); const st = tx.objectStore('tasks'); const items = Array.from({ length: N }, (_, i) => mk(i)); items.forEach((x) => st.put(x)); await done(tx);
  const bulkMs = performance.now() - t;
  t = performance.now();
  const all = await new Promise((res, rej) => { const q = db.transaction('tasks').objectStore('tasks').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const getAllMs = performance.now() - t;
  const singles = [];
  for (let i = 0; i < 30; i++) { const s = performance.now(); const tx2 = db.transaction('tasks', 'readwrite'); tx2.objectStore('tasks').put({ ...items[i], updatedAt: new Date().toISOString() }); await done(tx2); singles.push(performance.now() - s); }
  singles.sort((a, b) => a - b);
  const est = await navigator.storage.estimate();
  db.close();
  await new Promise((res) => { const d = indexedDB.deleteDatabase('quicktask-bench'); d.onsuccess = res; d.onerror = res; });
  return { N, bulkMs: Math.round(bulkMs), getAllMs: Math.round(getAllMs), count: all.length, singlePutMedianMs: +singles[15].toFixed(1), singlePutMaxMs: +singles[29].toFixed(1), usageKB: Math.round(est.usage / 1024) };
});
record('T11 性能: 5,000件', bench.count === bench.N, `一括書込=${bench.bulkMs}ms / 全件読込=${bench.getAllMs}ms / 1件更新 中央値=${bench.singlePutMedianMs}ms 最大=${bench.singlePutMaxMs}ms / 使用量≈${bench.usageKB}KB`);
await ctx.close();

// ---- T3: ブラウザ再起動後のデータ保持 ----
ctx = await openPersistent(profileA, 'T3');
r = await runEnvCheck(ctx, fileUrl);
record('T3 ブラウザ再起動後もデータ保持', r.openCount === afterReload + 1, `openCount ${afterReload} -> ${r.openCount}`);
const persistedAfterRestart = r.byId['storage.persisted']?.detail;
record('T9b 再起動後の永続化状態', null, persistedAfterRestart);

// ---- T4: 別フォルダ・別ファイル名に置いた HTML から同じデータが見えるか（file:// のオリジン共有） ----
const otherDir = join(workRoot, 'other-folder', 'nested');
mkdirSync(otherDir, { recursive: true });
cpSync(envCheckDir, otherDir, { recursive: true });
cpSync(join(otherDir, 'env-check.html'), join(otherDir, 'renamed.html'));
const prevCount = r.openCount;
const r4 = await runEnvCheck(ctx, pathToFileURL(join(otherDir, 'renamed.html')).href);
record('T4 別フォルダ・別名の HTML も同じ IndexedDB を共有する', null,
  r4.openCount === prevCount + 1 ? `共有される（openCount ${prevCount} -> ${r4.openCount}）: 任意のローカルHTMLから QuickTask のデータを読める` : `共有されない（openCount=${r4.openCount}）`);
await ctx.close();

// ---- T6: 別プロファイル（InPrivate 相当の新規コンテキスト）ではデータは見えない ----
{
  const browser = await chromium.launch(launchBase);
  const c = await browser.newContext({ acceptDownloads: true });
  instrument(c, 'T6');
  const r6 = await runEnvCheck(c, fileUrl);
  record('T6 InPrivate 相当（一時コンテキスト）ではデータは別・終了時に消える', r6.openCount === 1, `openCount=${r6.openCount}`);
  await browser.close();
}

// ---- T12: CSP（Content-Security-Policy）による外部通信の遮断と file:// での script 読込 ----
// 外部サーバーの代わりに 127.0.0.1 の受信サーバー（sink）を立て、実際に届いたリクエスト数で判定する。
// CSP なしの対照ページでは sink に届くこと、CSP ありでは 1 件も届かないことを確認する。
{
  let sinkHits = [];
  const sink = createServer((req, res) => { sinkHits.push(req.method + ' ' + req.url); res.writeHead(204).end(); });
  await new Promise((ok) => sink.listen(0, '127.0.0.1', ok));
  const sinkUrl = `http://127.0.0.1:${sink.address().port}`;
  const cspDir = join(workRoot, 'csp');
  mkdirSync(cspDir, { recursive: true });
  const inline = 'window.__inlineRan=true;';
  writeFileSync(join(cspDir, 'app.js'), 'window.__externalRan = true;');
  const probe = `
    window.__violations = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(e.violatedDirective));
    window.__probe = async () => {
      try { await fetch('${sinkUrl}/fetch', { mode: 'no-cors' }); } catch (e) { /* blocked */ }
      new Image().src = '${sinkUrl}/img.png';
      try { navigator.sendBeacon('${sinkUrl}/beacon', 'x'); } catch (e) { /* blocked */ }
      await new Promise((r) => setTimeout(r, 800));
      return window.__violations;
    };`;
  const sha = (t) => createHash('sha256').update(t).digest('base64');
  const csp = `default-src 'none'; script-src 'self' 'sha256-${sha(inline)}' 'sha256-${sha(probe)}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
  const page = (withCsp) => `<!DOCTYPE html><html><head><meta charset="utf-8">${withCsp ? `<meta http-equiv="Content-Security-Policy" content="${csp}">` : ''}<script>${probe}</script></head><body><script>${inline}</script><script src="./app.js"></script></body></html>`;
  writeFileSync(join(cspDir, 'csp.html'), page(true));
  writeFileSync(join(cspDir, 'nocsp.html'), page(false));
  const browser = await chromium.launch(launchBase);
  const c = await browser.newContext();
  const p = await c.newPage();

  await p.goto(pathToFileURL(join(cspDir, 'nocsp.html')).href);
  await p.evaluate(() => window.__probe());
  const controlHits = sinkHits.length;
  sinkHits = [];

  await p.goto(pathToFileURL(join(cspDir, 'csp.html')).href);
  const ran = await p.evaluate(() => ({ inline: !!window.__inlineRan, external: !!window.__externalRan }));
  const violations = await p.evaluate(() => window.__probe());
  record('T12 CSP: ハッシュ付きインライン script は実行される', ran.inline, '');
  record("T12 CSP: file:// で script-src 'self' の外部 script は実行される", null, ran.external ? '実行される' : "実行されない（'self' は file:// に一致しない）");
  record('T12 CSP: fetch / 画像 / sendBeacon による送信を遮断', controlHits > 0 && sinkHits.length === 0,
    `対照(CSPなし)で受信=${controlHits}件 → CSPありで受信=${sinkHits.length}件 / 違反検知=${violations.join(', ')}`);
  await browser.close();
  sink.close();
}

// ---- T13: ローカル Web サーバー配置時（http://127.0.0.1）の挙動 ----
{
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
  const server = createServer((req, res) => {
    const p = join(envCheckDir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(envCheckDir)) { res.writeHead(403).end(); return; }
    try { const body = readFileSync(p); res.writeHead(200, { 'Content-Type': types[extname(p)] || 'application/octet-stream' }); res.end(body); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  ctx = await openPersistent(profileA, 'T13');
  const r13 = await runEnvCheck(ctx, `http://127.0.0.1:${port}/env-check.html`);
  record('T13 サーバー配置時: ES Modules 読込可', r13.byId['script.module']?.status === 'ok', r13.byId['script.module']?.detail);
  record('T13 サーバー配置時: file:// とはデータが別（オリジン分離）', r13.openCount === 1, `openCount=${r13.openCount}（file:// 側は ${r4.openCount}）`);
  await ctx.close();
  server.close();
}

// ---- T14: 「すべての Cookie をブロック」設定（企業ポリシー想定）での挙動 ----
{
  const profileB = join(workRoot, 'profile-cookie-blocked');
  mkdirSync(join(profileB, 'Default'), { recursive: true });
  writeFileSync(join(profileB, 'Default', 'Preferences'), JSON.stringify({ profile: { default_content_setting_values: { cookies: 2 } } }));
  const c = await openPersistent(profileB, 'T14');
  const r14 = await runEnvCheck(c, fileUrl);
  record('T14 サイトデータ（Cookie）全面ブロック時の IndexedDB', null, `${r14.byId['idb.open']?.status}: ${r14.byId['idb.open']?.detail} / localStorage: ${r14.byId['ls']?.detail}`);
  await c.close();
}

// ---- 集計 ----
record('外部通信（http/https）の発生', externalRequests.length === 0, externalRequests.length ? externalRequests.join(', ') : '0件');
const unexpectedConsole = consoleErrors.filter((e) => !/env-check-module\.js|CORS|Failed to fetch|ERR_FAILED|Failed to load resource/.test(e));
record('コンソールエラー（想定外のもの）', unexpectedConsole.length === 0, unexpectedConsole.length ? unexpectedConsole.join(' | ') : `0件（想定内: ES Modules/fetch の file:// 制約 ${consoleErrors.length}件）`);

const failed = report.filter((x) => x.pass === false);
console.log(`\n${report.filter((x) => x.pass === true).length} passed, ${failed.length} failed, ${report.filter((x) => x.pass === null).length} info`);
writeFileSync(join(workRoot, 'report.json'), JSON.stringify({ browser: launchBase, report, consoleErrors }, null, 2));
console.log(`report: ${join(workRoot, 'report.json')}`);
if (!process.env.KEEP_TMP) rmSync(workRoot, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
