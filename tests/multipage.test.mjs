import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { readBrowserProject } from '../browser-project.mjs';
import { extractProject } from '../extract.mjs';
import { schematicSheets, extractSchematicText } from '../schematic-core.mjs';
import { reviewProjects } from '../review-core.mjs';
import { crossCheckProjects } from '../cross-check.mjs';
import { markdown, reportData } from '../report.mjs';
import { parseNets, checkNames } from '../scripts/editor-schematic.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = name => join(root, 'examples/multipage', name);
const index = 'DividerFilter.eprj3';
const p1 = 'sch/Schematic1/P1.esch2', p2 = 'sch/Schematic1/P2.esch2';
const sha = data => createHash('sha256').update(data).digest('hex');
const read = path => readFileSync(path, 'utf8');
const project = name => ({ sch: extractProject(fixture(name)) });
const unchanged = { changes: [] };
const change = JSON.parse(read(join(root, 'goals/c1-1uf.json')));
const asFiles = (name, overrides = {}) => {
  const entries = Object.fromEntries([index, p1, p2].map(path => [path, read(join(fixture(name), path))]));
  return Object.entries({ ...entries, ...overrides }).filter(([, body]) => body !== null)
    .map(([path, body]) => ({ webkitRelativePath: name + '/' + path, text: async () => body }));
};
const byName = (a, b) => a.name.localeCompare(b.name);

for (const version of ['base', 'value', 'miswire', 'local', 'global']) {
  test(version + '：工程、两张图页、编辑器原始网表和浏览器读数完整对应', async () => {
    const dir = fixture(version);
    const evidence = join(root, 'evidence/multipage', version);
    const oracle = JSON.parse(read(join(evidence, 'readback.json')));
    const netlist = read(join(evidence, 'editor.net'));
    const { sch } = project(version);
    const browser = await readBrowserProject(asFiles(version).reverse());
    assert.equal(oracle.completeMatch && oracle.samePages && oracle.sameValues, true);
    assert.equal(sha(read(join(dir, index))), oracle.indexSHA256);
    assert.equal(sha(netlist), oracle.rawNetlistSHA256);
    assert.deepEqual(sch.issues, []);
    assert.deepEqual({ ...sch, source: browser.sch.source }, browser.sch);
    assert.deepEqual(sch.pages.map(p => [p.name, p.componentCount]), [['P1', 3], ['P2', 1]]);
    assert.equal(oracle.pages.length, 2);
    for (const page of oracle.pages) {
      assert.equal(sha(read(join(dir, 'sch/Schematic1', page.name + '.esch2'))), page.sha256);
    }
    const pins = new Map();
    for (const part of oracle.inventory) {
      const found = sch.components.find(c => c.designator === part.designator);
      assert.equal(found.page, part.page);
      assert.equal(found.value, part.value);
      assert.deepEqual(found.pins, part.pins.map(p => part.designator + '.' + p).sort());
      for (const pin of part.pins) pins.set(part.designator + '-' + pin, part.designator + '.' + pin);
    }
    const live = parseNets(netlist, pins);
    assert.equal(live.listed.size, 7);
    const expanded = sch.nets.map(n => ({ pins: n.pins, name: n.page ? oracle.localPrefixes[n.page] + n.localName : n.name }));
    assert.deepEqual(expanded.sort(byName), live.nets.sort(byName));
    assert.deepEqual(checkNames(sch.nets, live.nets), { mismatches: [], localPrefixes: oracle.localPrefixes });
    assert.equal(readdirSync(join(dir, 'pcb')).filter(p => p.endsWith('.epcb2')).length, 1);
  });
}

test('跨页连接开关独立生效，普通标签与全局标识的作用域不同', () => {
  const base = project('base'), local = project('local'), global = project('global');
  for (const path of [p1, p2]) assert.equal(read(join(fixture('base'), path)), read(join(fixture('local'), path)));
  const a = JSON.parse(read(base.sch.source)), b = JSON.parse(read(local.sch.source));
  a.config.settings.UNIVERSAL.data.netLabelCrossPageConnection = false;
  assert.deepEqual(a, b);
  const split = reviewProjects(base, local, unchanged);
  assert.equal(split.verdict, '偏离');
  assert.deepEqual(split.crossPage.signals.map(s => [s.name, s.before.connected, s.after.connected]),
    [['GND', true, false], ['OUT', true, false]]);
  assert.deepEqual(local.sch.nets.find(g => g.name === 'P2::OUT').pins, ['C1.1']);
  assert.deepEqual(local.sch.nets.find(g => g.name === 'GND').pins, ['R2.2']);
  assert.equal(reviewProjects(base, global, unchanged).verdict, '符合');
  assert.equal(reviewProjects(local, local, unchanged).verdict, '符合');
  assert.equal(reviewProjects(local, global, unchanged).verdict, '偏离');
});

test('两个图页坐标重叠不相连，去掉 P2 网名不会把两个单脚短接到 P1', async () => {
  const unlabeled = read(join(fixture('base'), p2)).replace(/"value":"(?:OUT|GND)"/gu, '"value":""');
  const { sch } = await readBrowserProject(asFiles('base', { [p2]: unlabeled }));
  assert.deepEqual(sch.issues, []);
  assert.deepEqual(sch.nets.filter(g => !g.name).map(g => g.pins).sort(), [['C1.1'], ['C1.2']]);
  assert.deepEqual(sch.nets.find(g => g.name === 'OUT').pins, ['R1.2', 'R2.1', 'TP1.1']);
});

test('跨页只改值符合，误接同时定位 P1 网组和 P2 的 C1.1 源行', () => {
  const base = project('base'), wrong = project('miswire');
  const correct = reviewProjects(base, project('value'), change);
  assert.equal(correct.verdict, '符合');
  assert.ok(correct.crossPage.signals.every(s => !s.changed));
  const report = reviewProjects(base, wrong, change);
  assert.equal(report.verdict, '偏离');
  assert.match(report.expected[0], /100nF.*1µF/);
  assert.deepEqual(report.crossPage.signals.filter(s => s.changed).map(s => s.name), ['OUT', 'VIN']);
  const row = report.endpoints.find(p => p.pin === 'C1.1');
  assert.deepEqual([row.before.schematicNet, row.after.schematicNet], ['OUT', 'VIN']);
  assert.match(row.after.schematicLocation, /^P2\.esch2:\d+$/);
  const md = markdown(reportData(report, base.sch, wrong.sch, change));
  assert.match(md, /P1 \/ OUT（R1.2、R2.1、TP1.1）.*P2 \/ OUT（C1.1）/);
  assert.match(md, /C1\.1：改前 原理图 OUT.*改后 原理图 VIN/);
});

test('拒绝漏页、目录内多余页、变体和 UUID 错配，不能降级成检查第一页', async () => {
  const meta = JSON.parse(read(join(fixture('base'), index)));
  assert.throws(() => extractSchematicText(meta, read(join(fixture('base'), p1)), 'partial'), /未全部读取/);
  const text = read(join(fixture('base'), p2));
  const second = schematicSheets(meta)[1];
  for (const [override, problem] of [
    [{ [p2]: null }, /缺少图页 P2/], [{ 'sch/Schematic1/P3.esch2': text }, /未索引/],
    [{ 'sch/Schematic1/ALT.evar': '' }, /装配变体/],
    [{ [p2]: text.replaceAll(second.uuid, 'wrong') }, /P2.*UUID/],
    [{ [p2]: text.replaceAll(second.schematicUuid, 'wrong') }, /所属原理图/]
  ]) await assert.rejects(readBrowserProject(asFiles('base', override)), problem);
});

test('拒绝跨页开关不明、重名页、越界路径、不同原理图和层次图块', () => {
  const original = JSON.parse(read(join(fixture('base'), index)));
  for (const [mutate, issue] of [
    [p => { delete p.config.settings.UNIVERSAL.data.netLabelCrossPageConnection; }, /跨页网络标签/],
    [p => { p.config.settings.UNIVERSAL.data.netLabelCrossPageConnection = 'false'; }, /跨页网络标签/],
    [(_, sheet) => { sheet.title = 'p1'; }, /重名/], [(_, sheet) => { sheet.title = '../outside'; }, /无效/],
    [(_, sheet) => { sheet.schematic_uuid = 'different'; }, /多原理图/],
    [p => { p.profile.blockSymbols = { h: {} }; }, /层次图块/]
  ]) {
    const p = structuredClone(original);
    mutate(p, Object.values(p.profile.sheets)[1]);
    assert.throws(() => schematicSheets(p), issue);
  }
});

test('两页复用位号或项目 Unique ID 时保留两个来源并中止跨页推断', async () => {
  const text = read(join(fixture('base'), p2));
  for (const [from, to] of [['"value":"C1"', '"value":"R1"'], ['"value":"gge4"', '"value":"gge1"']]) {
    const bad = await readBrowserProject(asFiles('base', { [p2]: text.replace(from, to) }));
    assert.match(bad.sch.issues.join(' '), /重复出现于 P1\.esch2.*P2\.esch2/);
    const report = reviewProjects(project('base'), bad, unchanged);
    assert.equal(report.verdict, '证据不足');
    assert.deepEqual(report.crossPage.signals, []);
  }
});

test('局部名称验证不能接受把两张图页的前缀混为一谈或推断 PCB 对应关系', () => {
  const { sch } = project('local');
  const samePrefix = sch.nets.map(n => ({ ...n, name: n.page ? '$1$' + n.localName : n.name }));
  assert.ok(checkNames(sch.nets, samePrefix).mismatches.length > 0);
  const pcb = { components: [], issues: [] };
  const result = crossCheckProjects(sch, pcb, sch, pcb);
  assert.equal(result.verdict, '证据不足');
  assert.match(result.issues.join(' '), /PCB 页号映射/);
});

test('多页 CLI 状态码和 JSON 可直接供持续集成读取', () => {
  for (const [id, code] of [['value', 0], ['miswire', 1], ['local', 1], ['missing', 2]]) {
    const run = spawnSync(process.execPath, ['check.mjs', '--json', fixture('base'), fixture(id),
      id === 'local' ? 'goals/unchanged.json' : 'goals/c1-1uf.json'], { cwd: root, encoding: 'utf8' });
    const report = JSON.parse(run.stdout);
    assert.equal(run.status, code, run.stderr + report.issues.join(' '));
    if (code !== 2) {
      assert.equal(report.after.pages.length, 2);
      assert.equal(report.after.components.find(c => c.designator === 'C1').page, 'P2');
    }
  }
});
