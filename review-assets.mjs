// Online and double-click builds share the same data model. Local user files
// never enter this module. Only bundled example paths are read from here.
const packed = document.getElementById('offline-files');
const root = new URL('./', document.baseURI).href;
const links = new Map();
let archive;

function embedded(path) {
  archive ??= JSON.parse(packed.textContent);
  const url = new URL(path, root).href;
  const key = url.startsWith(root) ? url.slice(root.length) : '';
  if (!Object.hasOwn(archive.files, key)) throw new Error('离线包中没有此文件 ' + key);
  return archive.texts[archive.files[key]];
}

export async function publicText(path) {
  if (packed) return embedded(path);
  const url = new URL(path, root);
  if (!url.href.startsWith(root)) throw new Error('示例路径越界');
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) throw new Error(`示例文件读取失败（HTTP ${response.status}）：${url.pathname}`);
  return response.text();
}

export function publicLink(anchor, path) {
  if (!packed) {
    anchor.href = path;
    return;
  }
  if (!links.has(path)) {
    const type = path.endsWith('.json') ? 'application/json' : 'text/plain;charset=utf-8';
    links.set(path, URL.createObjectURL(new Blob([embedded(path)], { type })));
  }
  anchor.href = links.get(path);
  anchor.download = path.split('/').slice(-2).join('-');
  anchor.removeAttribute('target');
}

if (packed) {
  for (const a of document.querySelectorAll('a[href^="./goals/"]')) publicLink(a, a.getAttribute('href'));
}
