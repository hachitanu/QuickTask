import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appLaunchUrl, buildCaptureLaunch, buildDesktopLaunch, CAPTURE_HASH, EDGE_PATH, SHORTCUT_TARGET_LIMIT } from '../../src/domain/desktop.js';
import { encodeIco, rgbaToIconBmp } from '../../src/domain/ico.js';

test('起動 URL: ハッシュ・クエリを除き、file / http(s) 以外は扱わない', () => {
  assert.equal(appLaunchUrl('file:///C:/Users/yamada/Documents/QuickTask/QuickTask.html#/kanban'), 'file:///C:/Users/yamada/Documents/QuickTask/QuickTask.html');
  assert.equal(appLaunchUrl('https://intra.example/quicktask/?x=1#/calendar'), 'https://intra.example/quicktask/');
  assert.equal(appLaunchUrl('about:blank'), null);
  assert.equal(appLaunchUrl('not a url'), null);
});

test('起動コマンド: Edge の場所と --app、エンコード済みの URL を引用符で囲む', () => {
  const launch = buildDesktopLaunch('file:///C:/Users/yamada/Documents/QuickTask/QuickTask.html#/dashboard');
  assert.equal(launch.shortcut, `"${EDGE_PATH}" --app="file:///C:/Users/yamada/Documents/QuickTask/QuickTask.html"`);
  assert.equal(launch.run, 'msedge --app="file:///C:/Users/yamada/Documents/QuickTask/QuickTask.html"');
  assert.equal(launch.tooLong, false);
  assert.equal(launch.length, launch.shortcut.length);
  assert.equal(buildDesktopLaunch('about:blank'), null);
});

test('起動コマンド: 日本語・空白・記号を含むフォルダはエンコードしたまま使う', () => {
  const href = new URL('file:///C:/Users/yamada/OneDrive - 株式会社サンプル/ドキュメント/Quick#Task "1"/QuickTask.html'.replace('#', '%23')).href;
  const launch = buildDesktopLaunch(href);
  assert.ok(!/[^\x20-\x7e]/.test(launch.shortcut), 'ASCII 以外の文字を含まない');
  assert.equal((launch.shortcut.match(/"/g) ?? []).length, 4, '引用符は Edge のパスと URL を囲む 2 組だけ');
  assert.match(launch.url, /OneDrive%20-%20%E6%A0%AA/);
  assert.match(launch.url, /Quick%23Task%20%221%22/);
});

test('起動コマンド: ショートカットに入りきらない長さを検出する', () => {
  const short = buildDesktopLaunch('file:///C:/Users/yamada/QuickTask/QuickTask.html');
  assert.equal(short.tooLong, false);
  const deep = new URL(`file:///C:/Users/yamada/OneDrive - 株式会社サンプル商事ホールディングス/ドキュメント/業務管理/QuickTask/QuickTask.html`).href;
  const long = buildDesktopLaunch(deep);
  assert.ok(long.length > SHORTCUT_TARGET_LIMIT);
  assert.equal(long.tooLong, true);
});

test('すぐに Inbox に追加するコマンド: 開いている画面に関係なく #/capture で開く。長さも検査する', () => {
  const launch = buildCaptureLaunch('file:///C:/Users/yamada/QuickTask/QuickTask.html#/kanban');
  assert.equal(CAPTURE_HASH, '#/capture');
  assert.equal(launch.url, 'file:///C:/Users/yamada/QuickTask/QuickTask.html#/capture');
  assert.equal(launch.shortcut, `"${EDGE_PATH}" --app="file:///C:/Users/yamada/QuickTask/QuickTask.html#/capture"`);
  assert.equal(launch.length, launch.shortcut.length);
  assert.equal(launch.tooLong, false);
  // 通常のコマンドがぎりぎり入る深さでも、#/capture の分だけ長くなる
  const base = 'file:///C:/Users/yamada/';
  const filler = 'a'.repeat(SHORTCUT_TARGET_LIMIT - buildDesktopLaunch(`${base}QuickTask.html`).length);
  const href = `${base}${filler}QuickTask.html`;
  assert.equal(buildDesktopLaunch(href).tooLong, false);
  assert.equal(buildCaptureLaunch(href).tooLong, true);
  assert.equal(buildCaptureLaunch('about:blank'), null);
});

test('アイコン: RGBA を BMP（下の行から順・BGRA）に変換する', () => {
  // 2×2: 上の行 = 赤, 緑 / 下の行 = 青, 半透明の白
  const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 128]);
  const bmp = rgbaToIconBmp(rgba, 2);
  const view = new DataView(bmp.buffer);
  assert.equal(view.getUint32(0, true), 40);
  assert.equal(view.getInt32(4, true), 2);
  assert.equal(view.getInt32(8, true), 4, '高さは画像＋マスクの 2 倍');
  assert.equal(view.getUint16(14, true), 32);
  assert.deepEqual([...bmp.slice(40, 48)], [255, 0, 0, 255, 255, 255, 255, 128], '1 行目 = 元の下の行（青, 白）を BGRA で');
  assert.deepEqual([...bmp.slice(48, 56)], [0, 0, 255, 255, 0, 255, 0, 255], '2 行目 = 元の上の行（赤, 緑）');
  assert.equal(bmp.length, 40 + 16 + 4 * 2, 'AND マスクは 1 行 4 バイト単位');
  assert.throws(() => rgbaToIconBmp(new Uint8Array(3), 2));
});

test('アイコン: .ico のヘッダーと各サイズの位置', () => {
  const small = rgbaToIconBmp(new Uint8Array(16 * 16 * 4), 16);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const ico = encodeIco([{ size: 16, data: small }, { size: 256, data: png }]);
  const view = new DataView(ico.buffer);
  assert.deepEqual([view.getUint16(0, true), view.getUint16(2, true), view.getUint16(4, true)], [0, 1, 2]);
  assert.equal(view.getUint8(6), 16);
  assert.equal(view.getUint8(6 + 16), 0, '256px は 0 で表す');
  const firstOffset = view.getUint32(6 + 12, true);
  const secondOffset = view.getUint32(6 + 16 + 12, true);
  assert.equal(firstOffset, 6 + 32);
  assert.equal(secondOffset, firstOffset + small.length);
  assert.equal(view.getUint32(6 + 16 + 8, true), png.length);
  assert.deepEqual([...ico.slice(secondOffset, secondOffset + 4)], [0x89, 0x50, 0x4e, 0x47]);
  assert.equal(ico.length, secondOffset + png.length);
  assert.throws(() => encodeIco([{ size: 300, data: png }]));
});
