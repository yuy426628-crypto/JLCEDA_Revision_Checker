import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { readBrowserProject } from '../browser-project.mjs';
import { reviewProjects } from '../review-core.mjs';
import { keyFinding, markdown, reportData } from '../report.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const html = readFileSync(join(root, 'offline.html'), 'utf8');
const bundle = JSON.parse(html.match(/<script type="application\/json" id="offline-files">(.+?)<\/script>/u)[1]);
const text = path => bundle.texts[bundle.files[path]];

function asFile(path, contents) {
  const file = new File([contents], path.split('/').at(-1));
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
}

test('离线包包含本地模块、完整的演示输入和目标，禁止联网请求', () => {
  assert.ok(html.includes("connect-src 'none'"));
  assert.doesNotMatch(html, /<script[^>]+\ssrc=|<link[^>]+stylesheet/u);
  const { imports } = JSON.parse(html.match(/<script type="importmap">(.+?)<\/script>/u)[1]);
  assert.ok(imports['revision/review-ui.mjs']);
  for (const url of Object.values(imports)) {
    assert.match(url, /^data:text\/javascript;charset=utf-8;base64,/u);
    const code = Buffer.from(url.split(',')[1], 'base64').toString('utf8');
    for (const [, dep] of code.matchAll(/^import .* from '([^']+)'/gmu)) assert.ok(imports[dep], '缺少依赖 ' + dep);
  }
  for (const path of Object.keys(bundle.files)) {
    assert.match(path, /^(?:(?:goals|evidence|examples)\/|report-template\.html$)/u);
    const raw = readFileSync(join(root, path), 'utf8');
    assert.equal(text(path).replaceAll('\r\n', '\n'), raw.replaceAll('\r\n', '\n'), path);
  }
});

test('浏览器文件对象读取含 PCB 的完整本机目录，拒绝将空白 PCB 判为同步', async () => {
  const open = async version => {
    const dir = join(root, 'examples/multipage', version);
    const list = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
      .map(f => {
        const path = join(f.parentPath, f.name);
        return asFile(version + '/' + path.slice(dir.length + 1).replaceAll('\\', '/'), readFileSync(path));
      });
    assert.equal(list.length, 6);
    return readBrowserProject(list, true);
  };
  const base = await open('base'), value = await open('value');
  const goal = JSON.parse(text('goals/c1-1uf.json'));
  assert.equal(reviewProjects(base, value, goal).verdict, '符合');
  assert.equal(reviewProjects(base, value, goal, true).verdict, '证据不足');
});

test('离线工作台从内置图页实际计算五个示例，导出可查的报告', async () => {
  const open = (group, id) => {
    const prefix = 'examples/' + group + '/' + id + '/';
    return readBrowserProject(Object.keys(bundle.files).filter(p => p.startsWith(prefix))
      .map(p => asFile(id + '/' + p.slice(prefix.length), text(p))));
  };
  for (const [group, id, goalId, expected, phrase] of [
    ['multipage', 'miswire', 'c1-1uf', '偏离', 'OUT → VIN'],
    ['multipage', 'value', 'c1-1uf', '符合', '1µF'],
    ['multipage', 'local', 'unchanged', '偏离', '跨页连接已断开'],
    ['multipage', 'global', 'unchanged', '符合', '保持一致'],
    ['divider', 'miswire', 'r1-22k', '偏离', 'OUT → GND']
  ]) {
    const a = await open(group, 'base'), b = await open(group, id);
    const goal = JSON.parse(text('goals/' + goalId + '.json'));
    const data = reportData(reviewProjects(a, b, goal), a.sch, b.sch, goal);
    assert.equal(data.verdict, expected);
    assert.ok(keyFinding(data).includes(phrase));
    assert.ok(markdown(data).includes('结论：' + expected));
    assert.deepEqual(JSON.parse(JSON.stringify(data)).goal, goal);
  }
});

test('八份四层板存档在单文件版可读，含三份双页独立核验记录', () => {
  const cases = JSON.parse(text('evidence/eco/cases.json'));
  assert.equal(cases.length, 8);
  const results = cases.map(entry => JSON.parse(text(entry.report.slice(2))));
  assert.equal(results.filter(item => item.crossPage).length, 3);
  for (const report of results) {
    assert.ok(markdown(report).includes('PCB 焊盘网络同步'));
    assert.ok(text(report.editorEvidence.replace('../', 'evidence/')));
  }
  const wrong = results.find(r => r.after.project.startsWith('page-wrong/'));
  assert.match(keyFinding(wrong), /R301\.2.*NRST.*GND/);
  assert.match(markdown(wrong), /R301\.2.*P2\.esch2:69.*PCB1\.epcb2:28632/);
});

test('渲染 Markdown 时工程名和网名不会变成外部资源', () => {
  const data = { verdict: '证据不足', issues: ['![' + '图](https://example.org)\n<img src="private">'] };
  const result = markdown(data);
  assert.doesNotMatch(result, /!\[图\]|<img/u);
  assert.match(result, /&lt;img/u);
});
