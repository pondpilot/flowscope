import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const root = fileURLToPath(new URL('../app/dist', import.meta.url));
const files = {};
for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = join(entry.parentPath, entry.name);
  const name = relative(root, path).split(sep).join('/');
  if (/\.(?:html|m?js|css|wasm|svg|png|ico|json|woff2?|txt)$/i.test(name)) {
    files[name] = readFileSync(path);
  }
}
if (
  !files['index.html'] ||
  !files['NOTICE.txt'] ||
  !files['LICENSE-app.txt'] ||
  Object.keys(files).filter((p) => p.endsWith('.wasm')).length !== 1
) {
  throw new Error('Build the app with its Blood WebAssembly module first');
}

// Literal bytes work with the native and cross compilers, including those
// without C23 #embed. A fixed timestamp makes repeated builds identical.
const zip = zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
// Fixed-width octal escapes cannot consume a following printable digit.
// Keep printable ASCII literal to stay under the Blood source cache limit.
const literal = Array.from({ length: 256 }, (_, i) =>
  i >= 32 && i <= 126 && ![34, 63, 92].includes(i)
    ? String.fromCharCode(i)
    : '\\' + i.toString(8).padStart(3, '0')
);
const lines = [];
for (let i = 0; i < zip.length; i += 128) {
  lines.push('"' + Array.from(zip.subarray(i, i + 128), (b) => literal[b]).join('') + '"');
}
writeFileSync(new URL('../cli/native/web.inc', import.meta.url), lines.join('\n') + '\n');
console.log(`Embedded ${Object.keys(files).length} files (${zip.length} compressed bytes)`);
