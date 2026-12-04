// サンプルデータ投入ページのビルド: tools/demo/demo-data.js → tools/demo/demo-data.html（1ファイル、CSP 付き）
//   node tools/demo/build-demo.mjs

import * as esbuild from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sha256 = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

const STYLE = `
body { font: 15px/1.7 "Segoe UI", "Yu Gothic UI", "Meiryo", system-ui, sans-serif; color: #1f2328; background: #f7f7f5; margin: 0; }
main { max-width: 640px; margin: 48px auto; padding: 32px; background: #fff; border: 1px solid #e4e4e0; border-radius: 12px; }
h1 { font-size: 20px; margin: 0 0 12px; } h1 small { font-size: 12px; color: #8a5a00; background: #fff4d6; padding: 2px 8px; border-radius: 999px; vertical-align: middle; }
ul { padding-left: 20px; color: #555; font-size: 14px; } code { background: #f1f1ee; padding: 1px 5px; border-radius: 4px; }
.buttons { display: flex; gap: 8px; } button { font: inherit; padding: 8px 16px; border-radius: 8px; border: 1px solid #d0d0cc; background: #fff; cursor: pointer; }
#add { background: #4655d4; border-color: #4655d4; color: #fff; } button:disabled { opacity: .5; cursor: default; }
#status { font-size: 14px; } #status[data-kind="success"] { color: #1a7f4b; } #status[data-kind="error"] { color: #c62828; }
`.trim();

const result = await esbuild.build({
  entryPoints: [join(here, 'demo-data.js')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome120'],
  minify: true,
  charset: 'utf8',
  write: false,
  logLevel: 'warning',
});
const script = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const csp = ["default-src 'none'", `script-src ${sha256(script)}`, `style-src ${sha256(STYLE)}`, "connect-src 'none'", "form-action 'none'", "base-uri 'none'"].join('; ');
const fill = { CSP: csp, STYLE, SCRIPT: script };
const html = readFileSync(join(here, 'template.html'), 'utf8').replace(/%(CSP|STYLE|SCRIPT)%/g, (_, k) => fill[k]);
if (/https?:\/\//i.test(html)) throw new Error('外部 URL が含まれています');
writeFileSync(join(here, 'demo-data.html'), html);
console.log(`✔ tools/demo/demo-data.html (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
