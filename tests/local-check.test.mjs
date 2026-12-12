import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { fillReportHtml } from '../report.mjs';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(name, 'utf8');
const template = read(join(cwd, 'report-template.html'));
const tmp = mkdtempSync(join(tmpdir(), 'jlceda-check-'));
const run = (args, input) => spawnSync(process.execPath, ['scripts/local-check.mjs', ...args],
  { cwd, encoding: 'utf8', input, timeout: 15000 });
const saved = html => JSON.parse(html.match(/<script id="saved-report" type="application\/json">([\s\S]+?)<\/script>/u)[1]);
const report = dir => JSON.parse(read(join(dir, 'report.json')));

test('本机入口保留 A/B 外层版本名，三个输出一致，禁止覆盖既有目录', () => {
  const out = join(tmp, 'A 与 B (R1)');
  const args = ['examples/R1/A', 'examples/R1/B', 'goals/r1-22k.json', out];
  const result = run(args);
  assert.equal(result.status, 0, result.stderr);
  const json = report(out);
  assert.equal(json.verdict, '符合');
  assert.match(json.before.project, /^A\//u);
  assert.match(json.after.project, /^B\//u);
  assert.equal(json.before.components[0].value, '10kΩ');
  assert.equal(json.after.components[0].value, '22kΩ');
  const html = read(join(out, 'report.html'));
  assert.ok(!html.includes(cwd));
  assert.equal(saved(html).verdict, json.verdict);
  assert.equal(saved(html).before.components, undefined);
  assert.deepEqual(saved(html).expected, json.expected);
  assert.ok(read(join(out, 'report.md')).includes('10kΩ'));
  const retry = run(args);
  assert.equal(retry.status, 2);
  assert.match(retry.stderr, /已存在/u);
  assert.equal(read(join(out, 'report.html')), html);
});

test('交互式路径允许中文、引号和空格，单项改值、无改动、JSON 与内置演示走同一检查器', () => {
  const dir = join(tmp, '交互 检查 & 复核');
  const specs = [
    [['"examples/multipage/base"', "'examples/multipage/value'", '1', 'C1', '100 nF', '1 µF', 'n'], 0, /1µF/u],
    [['examples/multipage/base', 'examples/multipage/local', '2', ''], 1, /跨页连接已断开/u],
    [['examples/multipage/base', 'examples/multipage/value', '3', '"goals/c1-1uf.json"', 'y'], 2, /证据不足/u],
    [[''], 1, /OUT → VIN/u]
  ];
  for (const [fields, code, match] of specs) {
    const result = run([], [...fields, '"' + dir + '"', ''].join('\n'));
    assert.equal(result.status, code, result.stdout + result.stderr);
    assert.match(result.stdout, match);
  }
  const sub = readdirSync(dir);
  assert.equal(sub.length, specs.length);
  for (const folder of sub) {
    const data = report(join(dir, folder));
    const view = saved(read(join(dir, folder, 'report.html')));
    assert.equal(view.verdict, data.verdict);
    assert.deepEqual(view.endpoints, data.endpoints);
    assert.deepEqual(view.crossPage, data.crossPage);
  }
});

test('坏输入生成证据不足报告，缺失的本机文件不暴露上层目录', () => {
  const dir = join(tmp, 'missing');
  const result = run([join(tmp, 'missing-input'), 'examples/multipage/base', 'goals/unchanged.json', dir]);
  assert.equal(result.status, 2);
  assert.equal(report(dir).verdict, '证据不足');
  const page = read(join(dir, 'report.html'));
  assert.ok(!page.includes('jlceda-check-'));
  assert.match(page, /missing-input/u);
});

test('保存 HTML 时引脚与目标文本保持原样，文件内无需访问工程、脚本网址或外部样式', () => {
  const sample = JSON.parse(read(join(cwd, 'evidence/eco/page-wrong.json')));
  const tricky = '</script><img src="https://example.invalid/"><script>$&$1$2$';
  sample.goal.note = tricky;
  sample.crossPage.signals[0].name = tricky;
  sample.extra.push(tricky);
  const html = fillReportHtml(template, sample);
  assert.equal(saved(html).goal.note, tricky);
  assert.equal(saved(html).crossPage.signals[0].name, tricky);
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes("connect-src 'none'"));
  assert.doesNotMatch(html, /<script[^>]+\ssrc=|<link[^>]+stylesheet/u);
  assert.equal((html.match(/<\/script>/gu) ?? []).length, 3);
  assert.match(html, /P2\.esch2:69/u);
  assert.match(html, /PCB1\.epcb2:28632/u);
  const { imports } = JSON.parse(html.match(/<script type="importmap">(.+?)<\/script>/u)[1]);
  assert.deepEqual(Object.keys(imports).sort(), ['revision/report-view.mjs', 'revision/report.mjs']);
  for (const [name, value] of Object.entries(imports)) {
    const code = Buffer.from(value.split(',')[1], 'base64').toString('utf8');
    const source = read(join(cwd, name.slice('revision/'.length))).replaceAll('\r\n', '\n').replaceAll("from './", "from 'revision/");
    assert.equal(code, source);
  }
  assert.throws(() => fillReportHtml('<html></html>', sample), /模板缺失/u);
});
