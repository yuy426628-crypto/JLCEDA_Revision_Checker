import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { extractProject } from '../extract.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Extract only the PROTEL net blocks from the independent editor export.
// Each component metadata block is enclosed in square brackets instead.
function editorConnections(file) {
  const text = readFileSync(file, 'utf8').replace(/\r/g, '');
  assert.match(text, /^PROTEL NETLIST 2\.0/);
  const blocks = [...text.matchAll(/^\(\n([\s\S]*?)^\)\s*$/gm)];
  assert.ok(blocks.length > 0, '编辑器网表没有网络段');
  return blocks.map(match => {
    const [name, ...lines] = match[1].trim().split('\n');
    const pins = lines.map(line => {
      const pin = /^(\S+)-(\S+)\s/u.exec(line.trim());
      assert.ok(pin, '无法识别导出网表端点 ' + line);
      return pin[1] + '.' + pin[2];
    });
    return { name: name.trim(), pins: pins.sort() };
  });
}

for (const version of ['base', 'value', 'miswire', 'move']) {
  test(`真实工程 ${version} 的每个端点分组与编辑器导出网表一致`, () => {
    const snapshot = extractProject(resolve(root, 'examples', 'divider', version));
    const oracle = editorConnections(resolve(root, 'evidence', 'divider', version, 'editor.net'));
    const byName = (a, b) => a.name.localeCompare(b.name);
    assert.deepEqual(snapshot.issues, []);
    assert.deepEqual(snapshot.nets.sort(byName), oracle.sort(byName));
  });
}

for (const [version, expected] of [['A', '10kΩ'], ['B', '22kΩ']]) {
  test(`真实 R1 ${version} 读取实例值并保留两个浮空引脚`, () => {
    const snapshot = extractProject(resolve(root, 'examples', 'R1', version));
    assert.deepEqual(snapshot.issues, []);
    assert.equal(snapshot.components.length, 1);
    assert.equal(snapshot.components[0].value, expected);
    assert.deepEqual(snapshot.nets.map(n => n.pins).sort(), [['R1.1'], ['R1.2']]);
  });
}

test('线段内部相交保持独立，端点接在线段中间时形成连接', t => {
  const original = extractProject(resolve(root, 'examples', 'R1', 'A')).source;
  const temp = mkdtempSync(join(tmpdir(), 'jlceda-wire-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  cpSync(dirname(original), temp, { recursive: true });
  const sheet = join(temp, 'sch', 'Schematic1', 'P1.esch2');
  const index = join(temp, basename(original));
  const addPath = (id, dots) => {
    const head = JSON.stringify({ type: 'WIRE', id, ticket: 500 });
    appendFileSync(sheet, '\n' + head + '||' + JSON.stringify({ dots: [dots] }) + '|');
  };
  // R1.1 is at (160,200), R1.2 at (200,200) in the real CLI trial.
  addPath('regression-a', [160, 200, 160, 240, 240, 240]);
  addPath('regression-b', [200, 200, 200, 260]);
  assert.deepEqual(extractProject(index).nets.map(n => n.pins).sort(), [['R1.1'], ['R1.2']]);
  addPath('regression-junction', [200, 240, 210, 240]);
  assert.deepEqual(extractProject(index).nets.map(n => n.pins), [['R1.1', 'R1.2']]);
});

test('消除浮点尾差，保留真实的小间隙', t => {
  const original = extractProject(resolve(root, 'examples', 'R1', 'A')).source;
  const temp = mkdtempSync(join(tmpdir(), 'jlceda-pin-gap-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  cpSync(dirname(original), temp, { recursive: true });
  const index = join(temp, basename(original));
  const sheet = join(temp, 'sch', 'Schematic1', 'P1.esch2');
  function addSegment(id, x1, x2) {
    const head = JSON.stringify({ type: 'WIRE', id, ticket: 500 });
    appendFileSync(sheet, '\n' + head + '||' + JSON.stringify({ dots: [[x1, 200, x2, 200]] }) + '|');
  }
  // Start one representable coordinate away from pin 1, stop short of pin 2.
  addSegment('ulp-and-gap', 160.00000000000003, 199.99999999);
  assert.deepEqual(extractProject(index).nets.map(n => n.pins).sort(), [['R1.1'], ['R1.2']]);
  addSegment('bridge-gap', 199.99999999, 199.99999999999997);
  assert.deepEqual(extractProject(index).nets.map(n => n.pins), [['R1.1', 'R1.2']]);
});
