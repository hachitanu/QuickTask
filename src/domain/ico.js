// Windows のアイコンファイル（.ico）を組み立てる（ショートカットのアイコン用）
//
// 小さいサイズは互換性の高い 32bit BMP 形式、256px は PNG 形式で格納する（Windows Vista 以降の標準的な構成）。

/**
 * キャンバスの RGBA（上の行から順）を、アイコン用の BMP（BITMAPINFOHEADER＋下の行から順の BGRA＋AND マスク）に変換する。
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {number} size
 */
export function rgbaToIconBmp(rgba, size) {
  if (rgba.length !== size * size * 4) throw new Error('画像の大きさが一致しません');
  const headerSize = 40;
  const pixelBytes = size * size * 4;
  const maskRowBytes = Math.ceil(size / 32) * 4;
  const maskBytes = maskRowBytes * size;
  const bytes = new Uint8Array(headerSize + pixelBytes + maskBytes);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, headerSize, true); // biSize
  view.setInt32(4, size, true); // biWidth
  view.setInt32(8, size * 2, true); // biHeight（画像＋マスクの高さ）
  view.setUint16(12, 1, true); // biPlanes
  view.setUint16(14, 32, true); // biBitCount
  view.setUint32(16, 0, true); // BI_RGB
  view.setUint32(20, pixelBytes + maskBytes, true); // biSizeImage
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 4;
      const dst = headerSize + ((size - 1 - y) * size + x) * 4;
      bytes[dst] = rgba[src + 2];
      bytes[dst + 1] = rgba[src + 1];
      bytes[dst + 2] = rgba[src];
      bytes[dst + 3] = rgba[src + 3];
    }
  }
  // AND マスクはすべて 0（透過はアルファ値で表す）
  return bytes;
}

/**
 * 複数サイズの画像から .ico を作る。
 * @param {{size: number, data: Uint8Array}[]} images data は BMP（rgbaToIconBmp の結果）または PNG
 */
export function encodeIco(images) {
  const headerSize = 6 + 16 * images.length;
  const total = headerSize + images.reduce((sum, img) => sum + img.data.length, 0);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0, true); // 予約
  view.setUint16(2, 1, true); // 1 = アイコン
  view.setUint16(4, images.length, true);
  let offset = headerSize;
  images.forEach((img, i) => {
    if (img.size < 1 || img.size > 256) throw new Error(`アイコンの大きさが不正です: ${img.size}`);
    const entry = 6 + 16 * i;
    view.setUint8(entry, img.size === 256 ? 0 : img.size); // 幅（256 は 0）
    view.setUint8(entry + 1, img.size === 256 ? 0 : img.size); // 高さ
    view.setUint8(entry + 2, 0); // パレット数
    view.setUint8(entry + 3, 0); // 予約
    view.setUint16(entry + 4, 1, true); // プレーン数
    view.setUint16(entry + 6, 32, true); // ビット数
    view.setUint32(entry + 8, img.data.length, true);
    view.setUint32(entry + 12, offset, true);
    bytes.set(img.data, offset);
    offset += img.data.length;
  });
  return bytes;
}
