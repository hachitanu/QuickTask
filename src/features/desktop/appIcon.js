// ショートカット用のアイコン（QuickTask.ico）をその場で描いて作る。
// 画像ファイルを同梱せず、ロゴ（角丸の四角＋チェック）をキャンバスに描画する。

import { encodeIco, rgbaToIconBmp } from '../../domain/ico.js';

export const ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 256];
const ACCENT = '#4655d4';

function drawLogo(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.scale(size / 28, size / 28); // ロゴは 28×28 の座標で定義
  ctx.fillStyle = ACCENT;
  ctx.beginPath();
  ctx.roundRect(1, 1, 26, 26, 8);
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = size <= 24 ? 3.1 : 2.6; // 小さいサイズでは線を太くして潰れないようにする
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(8.5, 14.5);
  ctx.lineTo(12.3, 18.3);
  ctx.lineTo(19.8, 10);
  ctx.stroke();
  return canvas;
}

function toPngBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('PNG に変換できませんでした'));
      else blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
    }, 'image/png');
  });
}

/** @returns {Promise<Blob>} */
export async function createAppIconBlob() {
  const images = [];
  for (const size of ICON_SIZES) {
    const canvas = drawLogo(size);
    const data =
      size === 256
        ? await toPngBytes(canvas)
        : rgbaToIconBmp(canvas.getContext('2d').getImageData(0, 0, size, size).data, size);
    images.push({ size, data });
  }
  return new Blob([encodeIco(images)], { type: 'image/x-icon' });
}
