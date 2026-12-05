// ファイルの保存（ダウンロード）と読み込み
// file:// では fetch が使えないため、保存は Blob のダウンロード、読み込みはファイル選択で行う（Phase 0 検証 T7, T8）。

import { topModal } from '../components/modalStack.js';

/**
 * 文字列をファイルとしてダウンロードさせる（保存先は Edge のダウンロード設定に従う）。
 * 注意: ブラウザの仕様上、実際に保存されたか（保存ダイアログでキャンセルされた・ポリシーで禁止されたなど）は
 * ページからは分からない。
 * @param {string} text
 * @param {string} fileName
 * @param {string} [type]
 */
export function downloadTextFile(text, fileName, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  // モーダルの外は操作できない状態（inert）になるため、表示中のダイアログの中に置いてクリックする
  (topModal() ?? document.body).append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export class FileReadError extends Error {
  /** @param {'too-large'|'empty'|'encoding'|'read'} kind */
  constructor(kind, message, cause) {
    super(message);
    this.name = 'FileReadError';
    this.kind = kind;
    this.technical = cause ? `${cause.name ?? 'Error'}: ${cause.message ?? ''}` : '';
  }
}

/**
 * 選んだファイルを UTF-8 の文字列として読む。
 * UTF-8 として正しくないバイト列（Shift_JIS で保存し直したファイルなど）は、文字化けしたまま取り込まないよう失敗にする。
 * @param {File} file
 * @param {number} maxBytes
 */
export async function readTextFile(file, maxBytes) {
  if (file.size > maxBytes) {
    const mb = (n) => (n / 1024 / 1024).toFixed(1);
    throw new FileReadError('too-large', `ファイルが大きすぎます（${mb(file.size)}MB。上限は ${mb(maxBytes)}MB）`);
  }
  if (file.size === 0) throw new FileReadError('empty', 'ファイルが空です');
  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (error) {
    throw new FileReadError('read', 'ファイルを読み込めませんでした。ファイルが移動・削除されていないか確認してください', error);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer); // 先頭の BOM は取り除かれる
  } catch (error) {
    throw new FileReadError('encoding', '文字コードが UTF-8 ではありません。メモ帳などで文字コードを変えて保存し直した可能性があります', error);
  }
}
