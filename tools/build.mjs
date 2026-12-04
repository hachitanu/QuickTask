// QuickTask ビルド: src/ を1つの HTML ファイル dist/QuickTask.html にまとめる
//
//   node tools/build.mjs          … 本番ビルド（圧縮）
//   node tools/build.mjs --watch  … 変更を監視して再ビルド（Edge で dist/QuickTask.html を再読み込み）
//
// 1. esbuild で JS（Preact を含む）と CSS をバンドル
// 2. HTML テンプレートにインライン化（file:// では ES Modules・外部 fetch が使えないため）
// 3. script / style のハッシュを計算し、CSP に埋め込む（外部通信の遮断・インラインスクリプト注入の防止）
// 4. 成果物に外部 URL が含まれていないか検査（許可リスト以外があればビルド失敗）

import * as esbuild from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const outFile = join(root, 'dist', 'QuickTask.html');

/** 通信を伴わない既知の URI（SVG・MathML の名前空間など） */
const ALLOWED_URLS = new Set([
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xlink',
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/1998/Math/MathML',
  'http://www.w3.org/XML/1998/namespace',
]);

const FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Crect x='1' y='1' width='26' height='26' rx='8' fill='%234655d4'/%3E%3Cpath d='M8.5 14.5l3.8 3.8L19.8 10' fill='none' stroke='white' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E";

const sha256 = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

function thirdPartyNotices() {
  const preactLicense = readFileSync(join(root, 'node_modules', 'preact', 'LICENSE'), 'utf8').trim();
  const preactVersion = JSON.parse(readFileSync(join(root, 'node_modules', 'preact', 'package.json'), 'utf8')).version;
  return `\n  同梱ライブラリ:\n  Preact ${preactVersion} (https://preactjs.com/)\n\n${preactLicense}`.replace(/-->/g, '--&gt;');
}

function buildHtml(js, css) {
  // インラインの script / style が途中で閉じられないようにする
  const script = js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
  const style = css.replace(/<\/style/gi, '<\\/style');
  const csp = [
    "default-src 'none'",
    `script-src ${sha256(script)}`,
    `style-src ${sha256(style)}`,
    'img-src data: blob:',
    "connect-src 'none'",
    "font-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join('; ');
  const template = readFileSync(join(root, 'src', 'index.html'), 'utf8');
  const fill = { CSP: csp, FAVICON, VERSION: pkg.version, NOTICES: thirdPartyNotices(), STYLE: style, SCRIPT: script };
  // 置換文字列中の $ を特別扱いさせないよう関数で置換する
  return template.replace(/%(CSP|FAVICON|VERSION|NOTICES|STYLE|SCRIPT)%/g, (_, key) => fill[key]);
}

function checkExternalUrls(html) {
  const found = new Set();
  for (const match of html.matchAll(/(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s"'`)<>\\]*/gi)) {
    const url = match[0];
    if (!/^https?:/i.test(url)) continue; // プロトコル相対の誤検出（正規表現・コメント中の // 等）は除外
    const normalized = url.replace(/[.,;]+$/, '');
    if (ALLOWED_URLS.has(normalized)) continue;
    if (normalized.startsWith('https://preactjs.com')) continue; // ライセンス表記（HTML コメント内）
    found.add(normalized);
  }
  return [...found];
}

const writeHtmlPlugin = {
  name: 'quicktask-html',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length) return;
      const js = result.outputFiles.find((f) => f.path.endsWith('.js')).text;
      const css = result.outputFiles.find((f) => f.path.endsWith('.css'))?.text ?? '';
      const html = buildHtml(js, css);
      const external = checkExternalUrls(html);
      if (external.length) {
        const message = `外部 URL が含まれています（外部通信の可能性）:\n  ${external.join('\n  ')}`;
        if (watch) console.error(`✖ ${message}`);
        else throw new Error(message);
      }
      mkdirSync(dirname(outFile), { recursive: true });
      writeFileSync(outFile, html);
      const kb = (Buffer.byteLength(html) / 1024).toFixed(1);
      console.log(`✔ dist/QuickTask.html (${kb} KB)${watch ? ` — ${new Date().toLocaleTimeString('ja-JP')}` : ''}`);
    });
  },
};

const options = {
  entryPoints: [join(root, 'src', 'main.jsx')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome120'],
  minify: !watch,
  jsx: 'automatic',
  jsxImportSource: 'preact',
  charset: 'utf8',
  legalComments: 'none',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  outdir: join(root, 'dist', '.bundle'),
  write: false,
  logLevel: 'warning',
  plugins: [writeHtmlPlugin],
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('監視中… src/ を変更すると dist/QuickTask.html を再生成します（Ctrl+C で終了）');
} else {
  try {
    await esbuild.build(options);
  } catch (error) {
    console.error(`✖ ビルド失敗: ${error.message}`);
    process.exit(1);
  }
}
