// ファイルの保存と読み込み
//
// 保存（2026-12-05 決定 Q9）: 保存先を選ぶ画面（File System Access API の showSaveFilePicker）で保存し、
// 書き込みが完了して内容を読み戻せたことを確認してから「保存した」とみなす。
// この API が使えない環境（http:// の社内サーバー、ポリシーで禁止など）では Blob のダウンロードで保存する
// （その場合、実際に保存されたかはページから分からない）。
// 読み込みはファイル選択で行う（file:// では fetch が使えないため。Phase 0 検証 T8）。

import { topModal } from '../components/modalStack.js';

/** 保存先を選ぶ画面が使えるか */
export const canPickSaveFile = () => typeof globalThis.showSaveFilePicker === 'function';

export class FileSaveError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'FileSaveError';
    this.technical = cause ? `${cause.name ?? 'Error'}: ${cause.message ?? ''}` : '';
  }
}

/**
 * テキストをファイルに保存する。
 * - 保存先を選ぶ画面が使える場合: 選ばれたファイルに書き込み、読み戻して同じ内容であることを確認する → status 'saved'
 *   利用者が画面を閉じた（キャンセル）場合 → status 'cancelled'（何も保存しない）
 * - 使えない場合（ポリシーで禁止を含む）: ダウンロード → status 'downloaded'（保存されたかは分からない）
 * 保存先を選ぶ画面はクリックなどの操作の直後にしか開けないため、内容（getText）は画面で保存先が決まってから作る。
 * @param {() => Promise<string>} getText
 * @param {string} suggestedName
 * @returns {Promise<{status: 'saved'|'downloaded', fileName: string, fallbackReason?: string} | {status: 'cancelled'}>}
 */
export async function saveTextFile(getText, suggestedName) {
  let fallbackReason = 'unsupported';
  if (canPickSaveFile()) {
    let handle = null;
    try {
      handle = await globalThis.showSaveFilePicker({
        suggestedName,
        id: 'quicktask-backup', // 前回保存したフォルダを覚えておく
        startIn: 'documents',
        types: [{ description: 'QuickTask のバックアップ（JSON）', accept: { 'application/json': ['.json'] } }],
      });
    } catch (error) {
      if (error?.name === 'AbortError') return { status: 'cancelled' };
      fallbackReason = 'blocked'; // ポリシーで禁止されている等 → ダウンロードで保存する
    }
    if (handle) {
      const text = await getText();
      let writable;
      try {
        writable = await handle.createWritable();
        await writable.write(text);
        await writable.close(); // close で初めてファイルに反映される（途中で失敗した場合は元のファイルのまま）
      } catch (error) {
        try {
          await writable?.abort?.();
        } catch {
          // 既に閉じている
        }
        throw new FileSaveError(
          error?.name === 'QuotaExceededError' ? '保存先の空き容量が足りません' : 'ファイルに書き込めませんでした（保存先の権限・空き容量を確認してください）',
          error,
        );
      }
      // 書き込んだ内容を読み戻して確認する
      let saved;
      try {
        saved = await (await handle.getFile()).text();
      } catch (error) {
        throw new FileSaveError('保存したファイルを確認できませんでした', error);
      }
      if (saved !== text) throw new FileSaveError('保存したファイルの内容が一致しませんでした');
      return { status: 'saved', fileName: handle.name };
    }
  }
  downloadTextFile(await getText(), suggestedName);
  return { status: 'downloaded', fileName: suggestedName, fallbackReason };
}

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
