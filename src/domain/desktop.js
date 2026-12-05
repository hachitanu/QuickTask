// デスクトップアプリとして使うための起動コマンド（Edge のアプリモード）
//
// Edge を --app="URL" 付きで起動すると、アドレスバーやタブのない専用ウィンドウで開く。
// インストール・管理者権限・exe の配布は不要で、保存場所（file:// の IndexedDB）は通常のタブと同じ。
// URL は location.href のまま（パーセントエンコード済み）を使う。日本語をそのまま書いた URL は
// Chromium の --app で開けないことを確認したため（Phase 1 追加分の検証）。

/** Windows 10/11 での Edge の標準の場所 */
export const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

/** ショートカットの「項目の場所（リンク先）」に入る文字数の上限（Windows の入力欄の制限） */
export const SHORTCUT_TARGET_LIMIT = 259;

/**
 * アプリモードで開く URL（ハッシュ・クエリを除き、常にダッシュボードから始める）。
 * file: / http: / https: 以外では null。
 */
export function appLaunchUrl(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (!['file:', 'http:', 'https:'].includes(url.protocol)) return null;
  url.hash = '';
  url.search = '';
  return url.href;
}

/**
 * 起動コマンドを作る。
 * @returns {null | {url: string, shortcut: string, run: string, mac: string, length: number, tooLong: boolean}}
 */
export function buildDesktopLaunch(href, { edgePath = EDGE_PATH } = {}) {
  const url = appLaunchUrl(href);
  if (!url) return null;
  // URL はエンコード済みなので " を含まない（%22 になる）
  const shortcut = `"${edgePath}" --app="${url}"`;
  return {
    url,
    shortcut,
    run: `msedge --app="${url}"`,
    mac: `open -na "Microsoft Edge" --args --app="${url}"`,
    length: shortcut.length,
    tooLong: shortcut.length > SHORTCUT_TARGET_LIMIT,
  };
}

/** 「すぐに Inbox に追加」するウィンドウとして開く URL のハッシュ（決定 Q11） */
export const CAPTURE_HASH = '#/capture';

/**
 * 「すぐに Inbox に追加」するウィンドウの起動コマンド（ショートカットにキーを割り当てて使う）。
 * @returns {null | {url: string, shortcut: string, length: number, tooLong: boolean}}
 */
export function buildCaptureLaunch(href, { edgePath = EDGE_PATH } = {}) {
  const base = appLaunchUrl(href);
  if (!base) return null;
  const url = `${base}${CAPTURE_HASH}`;
  const shortcut = `"${edgePath}" --app="${url}"`;
  return { url, shortcut, length: shortcut.length, tooLong: shortcut.length > SHORTCUT_TARGET_LIMIT };
}
