import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { compareRevision } from '../intent.mjs';
import { extractProject } from '../extract.mjs';
import { extractPcb } from '../pcb-extract.mjs';
import { readBrowserProject } from '../browser-project.mjs';
import { reviewProjects } from '../review-core.mjs';

const base = extractProject(fileURLToPath(new URL('../examples/divider/base', import.meta.url)));
const goal = { changes: [], rewires: [{ pin: 'TP1.1', from: 'OUT', to: 'GND' }] };
const changed = structuredClone(base);
const getNet = (sch, name) => sch.nets.find(net => net.name === name);
getNet(changed, 'OUT').pins = getNet(changed, 'OUT').pins.filter(pin => pin !== 'TP1.1');
getNet(changed, 'GND').pins.push('TP1.1');

test('目标指定改接时核对起点、终点，同时保留其他意外改动', () => {
  assert.equal(compareRevision(base, changed, goal).verdict, '符合');
  assert.equal(compareRevision(base, base, goal).verdict, '偏离');
  assert.equal(compareRevision(base, changed, { changes: [], rewires: [
    { pin: 'TP1.1', from: 'VIN', to: 'GND' }] }).verdict, '证据不足');
  const unexpected = structuredClone(changed);
  unexpected.components.find(c => c.designator === 'R2').value = '1Ω';
  const result = compareRevision(base, unexpected, goal);
  assert.equal(result.verdict, '偏离');
  assert.match(result.extra.join(' '), /R2/);
});

test('新增上拉需同时核对器件值和两脚目标网络', () => {
  const add = { designator: 'R17', value: '10kΩ', pins: { 1: 'VIN', 2: 'OUT' } };
  const added = structuredClone(base);
  added.components.push({ ...structuredClone(base.components.find(c => c.designator === 'R1')),
    designator: 'R17', value: '10000Ω', pins: ['R17.1', 'R17.2'] });
  getNet(added, 'VIN').pins.push('R17.1');
  getNet(added, 'OUT').pins.push('R17.2');
  const intent = { changes: [], additions: [add] };
  assert.equal(compareRevision(base, added, intent).verdict, '符合');
  assert.equal(compareRevision(base, base, intent).verdict, '偏离');
  added.components.at(-1).value = '1kΩ';
  assert.equal(compareRevision(base, added, intent).verdict, '偏离');
});

test('同一真实工程由文件夹选择器和 CLI 提取时结果相同；空板保留原理图结论', async () => {
  const dir = fileURLToPath(new URL('../examples/divider/base', import.meta.url));
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  const files = entries.filter(f => f.isFile()).map(f => {
    const path = join(f.parentPath, f.name);
    return { webkitRelativePath: 'base/' + relative(dir, path).split(sep).join('/'),
      text: () => readFile(path, 'utf8') };
  });
  const project = await readBrowserProject(files, true);
  const disk = { sch: extractProject(dir), pcb: extractPcb(dir) };
  assert.deepEqual(project.sch.components, disk.sch.components);
  assert.deepEqual(project.sch.nets, disk.sch.nets);
  assert.deepEqual(project.pcb.components, disk.pcb.components);
  const report = reviewProjects(project, disk, { changes: [] }, true);
  assert.equal(report.verdict, '证据不足');
  assert.equal(report.schematic.verdict, '符合');
  assert.match(report.issues.join(' '), /PCB/);
});
