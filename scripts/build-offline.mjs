import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The only inputs are public files already shipped in this repository.
// Import maps preserve real ES module boundaries without a bundler or CDN.
const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');
const site = 'https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/';
const imports = {};
function addModule(name) {
  const specifier = 'revision/' + name;
  if (Object.hasOwn(imports, specifier)) return;
  const code = read(name).replace(/from ['"]\.\/([\w-]+\.mjs)['"]/gu, (_, dependency) => {
    addModule(dependency);
    return "from 'revision/" + dependency + "'";
  });
  imports[specifier] = 'data:text/javascript;charset=utf-8;base64,' + Buffer.from(code).toString('base64');
}
addModule('review-ui.mjs');
const files = {}, texts = [], byText = new Map();
function pack(path) {
  if (!/^(?:goals|examples|evidence)\/[a-zA-Z0-9._/-]+$/u.test(path) || path.includes('..')) {
    throw new Error('无法打包非公开路径 ' + path);
  }
  const exact = path.startsWith('examples/') || (path.startsWith('evidence/multipage/') && path.endsWith('.net'));
  const body = exact ? readFileSync(join(root, path), 'utf8') : read(path);
  if (!byText.has(body)) byText.set(body, texts.push(body) - 1);
  files[path] = byText.get(body);
}
for (const id of ['r1-22k', 'c1-1uf', 'unchanged', 'r7-swap', 'r301-pullup']) pack('goals/' + id + '.json');
for (const id of ['base', 'value', 'miswire', 'local', 'global']) {
  const prefix = 'examples/multipage/' + id + '/';
  for (const file of ['DividerFilter.eprj3', 'sch/Schematic1/P1.esch2', 'sch/Schematic1/P2.esch2']) pack(prefix + file);
  for (const file of ['readback.json', 'editor.net']) pack('evidence/multipage/' + id + '/' + file);
}
for (const id of ['base', 'miswire']) {
  const folder = 'MCP-Divider_Revision_Cases-391b7f98';
  const prefix = 'examples/divider/' + id + '/' + folder + '/';
  pack(prefix + folder + '.eprj3');
  pack(prefix + 'sch/Schematic1/P1.esch2');
  pack('evidence/divider/' + id + '/editor.net');
}
pack('evidence/eco/cases.json');
for (const entry of JSON.parse(read('evidence/eco/cases.json'))) pack(entry.report.replace(/^\.\//u, ''));
for (const id of ['readbacks', 'multi-readbacks']) pack('evidence/cross-domain/' + id + '.json');

const serialized = JSON.stringify({ files, texts }).replaceAll('<', '\\u003c');
const policy = "default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'";
const html = read('review.html')
  .replace('<head>', '<head>\n  <meta http-equiv="Content-Security-Policy" content="' + policy + '">')
  .replace('<title>工程核对', '<title>离线工程核对')
  .replace('  <link rel="stylesheet" href="./review.css">', () => '<style>\n' + read('review.css') + '</style>')
  .replace('  <script type="module" src="./review-ui.mjs"></script>', () =>
    '<script type="importmap">' + JSON.stringify({ imports }) + '</script>\n' +
    '<script type="module">import "revision/review-ui.mjs";</script>')
  .replace(/<a id="offline"[^>]*>下载离线版<\/a>/u, '<span>离线版</span>')
  .replaceAll('href="./index.html"', 'href="' + site + '"')
  .replace('直接读取两版源文件并计算结果，无需准备工程。', '从本文件内置的两版工程计算结果，断网也可使用。')
  .replace('</body>', () => '<script type="application/json" id="offline-files">' + serialized + '</script>\n</body>');
const target = resolve(process.argv[2] ?? join(root, 'offline.html'));
if (process.argv[2] && !target.endsWith('.html')) throw new Error('输出文件须为 .html');
writeFileSync(target, html);
console.log('已内置', Object.keys(imports).length, '个模块，', Object.keys(files).length, '份公开输入和证据，共', Buffer.byteLength(html), '字节。');
