import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

function run(after) {
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  const result = spawnSync(process.execPath, ['check.mjs', '--json',
    'examples/divider/base', after, 'goals/r1-22k.json'], { cwd, encoding: 'utf8' });
  return { code: result.status, report: JSON.parse(result.stdout) };
}

test('JSON 报告给出原始值、源行和前后网络端点', () => {
  const { code, report } = run('examples/divider/miswire');
  assert.equal(code, 1);
  assert.equal(report.verdict, '偏离');
  for (const [snapshot, value, net] of [[report.before, '10kΩ', 'OUT'], [report.after, '22kΩ', 'GND']]) {
    const r1 = snapshot.components.find(part => part.designator === 'R1');
    assert.equal(r1.value, value);
    assert.match(r1.location, /P1\.esch2:\d+$/);
    assert.ok(snapshot.nets.find(group => group.name === net).pins.includes('TP1.1'));
  }
});

test('JSON 模式下读取失败仍输出可解析结果', () => {
  const { code, report } = run('missing-input');
  assert.equal(code, 2);
  assert.equal(report.verdict, '证据不足');
  assert.ok(report.issues.length);
});
