import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { droppedProjectFiles, readBrowserProject } from '../browser-project.mjs';
import { reviewProjects } from '../review-core.mjs';
import { extractProject } from '../extract.mjs';

const fixtures = fileURLToPath(new URL('../examples/multipage/', import.meta.url));

// Simulate FileSystemEntry with callbacks and deliberately short batches.
// A single readEntries call must never count as a complete directory.
function directory(name, children) {
  return { name, isDirectory: true, children, createReader() {
    let i = 0;
    return { readEntries(resolve) {
      const next = children.slice(i, i + 1);
      i++;
      queueMicrotask(() => resolve(next));
    } };
  } };
}
const item = entry => ({ kind: 'file', webkitGetAsEntry: () => entry });
const open = entry => droppedProjectFiles([item(entry)]);
function fixture(name, reads = []) {
  function entries(path) {
    return readdirSync(path, { withFileTypes: true }).map(entry => {
      const location = join(path, entry.name);
      if (entry.isDirectory()) return directory(entry.name, entries(location));
      return { name: entry.name, isFile: true, file(resolve) {
        reads.push(entry.name);
        resolve(new File([readFileSync(location)], entry.name));
      } };
    });
  }
  return directory(name, entries(join(fixtures, name)));
}

test('文件夹拖入分批返回目录，仅读取判定用到的内容，允许单层包装', async () => {
  const reads = [];
  const files = await open(directory('双页工程', [fixture('base', reads)]));
  assert.deepEqual(reads, []);
  const before = await readBrowserProject(files);
  assert.deepEqual(reads.sort(), ['DividerFilter.eprj3', 'P1.esch2', 'P2.esch2']);
  assert.deepEqual(before.sch.nets, extractProject(join(fixtures, 'base')).nets);
  const after = await readBrowserProject(await open(fixture('miswire')));
  const result = reviewProjects(before, after, { changes: [{ designator: 'C1', field: 'Value', from: '100nF', to: '1µF' }] });
  assert.equal(result.verdict, '偏离');
  assert.ok(result.extra.some(message => message.includes('OUT → VIN')));
  const withBoard = await readBrowserProject(files, true);
  assert.ok(reads.includes('PCB1.epcb2'));
  assert.ok(withBoard.pcb.issues.length);
});

test('拒绝单文件、重复目录、无目录读取能力及多工程，避免错误复用先前工程', async () => {
  await assert.rejects(open({ isFile: true }), /完整文件夹/u);
  await assert.rejects(droppedProjectFiles([item(fixture('base')), item(fixture('global'))]), /只能拖入一个/u);
  await assert.rejects(droppedProjectFiles([{ kind: 'file' }]), /单击选择/u);
  await assert.rejects(open(directory('两个工程', [fixture('base'), fixture('global')])), /唯一/u);
  await assert.rejects(open(directory('empty', [])), /唯一/u);
});

test('拖放不会略过多余图页、装配变体或文件夹读取错误', async () => {
  for (const [name, pattern] of [['new.esch2', /未索引/u], ['test.evar', /装配变体/u]]) {
    const root = fixture('base');
    const sheets = root.children.find(x => x.name === 'sch').children[0];
    sheets.children.push({ name, isFile: true });
    await assert.rejects(readBrowserProject(await open(root)), pattern);
  }
  await assert.rejects(open({ isDirectory: true, createReader() {
    return { readEntries(_resolve, reject) { reject(new Error('文件夹已移动')); } };
  } }), /已移动/u);
});
