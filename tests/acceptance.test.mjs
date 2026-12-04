import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function check(version, goal) {
  const run = spawnSync(process.execPath, [
    'check.mjs', 'examples/divider/base', `examples/divider/${version}`, `goals/${goal}.json`
  ], { cwd: root, encoding: 'utf8' });
  if (run.error) throw run.error;
  return { code: run.status, report: run.stdout + run.stderr };
}

test('真实工程仅改阻值，报告确认 10 kΩ 变为 22 kΩ', () => {
  const { code, report } = check('value', 'r1-22k');
  assert.equal(code, 0, report);
  assert.match(report, /结论：符合/);
  for (const expected of [/R1/, /10\s*kΩ/i, /22\s*kΩ/i]) assert.match(report, expected);
});

test('真实工程改值并误接，报告同时确认改值、定位 OUT 和 GND', () => {
  const { code, report } = check('miswire', 'r1-22k');
  assert.equal(code, 1, report);
  for (const expected of [/结论：偏离/, /已达到的目标/, /额外改动/, /TP1\.1[^\n]*OUT → GND/]) assert.match(report, expected);
});

test('真实工程只调整图形，电气设计保持一致', () => {
  const { code, report } = check('move', 'unchanged');
  assert.equal(code, 0, report);
  assert.match(report, /结论：符合/);
});

test('漏改 R1 属于偏离', () => {
  const { code, report } = check('base', 'r1-22k');
  assert.equal(code, 1, report);
  assert.match(report, /未达到的目标/);
});

test('工程缺失时仍生成可读的证据不足报告', () => {
  const { code, report } = check('missing-input', 'unchanged');
  assert.equal(code, 2, report);
  assert.match(report, /结论：证据不足/);
});
