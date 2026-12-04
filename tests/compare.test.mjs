import assert from 'node:assert/strict';
import test from 'node:test';
import { compareProjects } from '../compare.mjs';

const goal = { changes: [{ designator: 'R1', field: 'Value', from: '10 kΩ', to: '22 kΩ' }] };
const stable = { changes: [] };
const base = {
  components: [
    { designator: 'R1', value: '10kΩ', attributes: { Tolerance: '±1%' }, pins: ['R1.1', 'R1.2'] },
    { designator: 'R2', value: '4K7', attributes: {}, pins: ['R2.1', 'R2.2'] },
    { designator: 'TP1', value: null, attributes: {}, pins: ['TP1.1'] }
  ],
  nets: [
    { name: 'VIN', pins: ['R1.1'] },
    { name: 'OUT', pins: ['R1.2', 'R2.1', 'TP1.1'] },
    { name: 'GND', pins: ['R2.2'] }
  ],
  issues: []
};

test('正常改值，保留旧值与实际读出的字符串', () => {
  const after = structuredClone(base);
  after.components[0].value = '0.022 MOhm';
  const result = compareProjects(base, after, goal);
  assert.equal(result.verdict, '符合');
  assert.match(result.expected[0], /10kΩ.*0\.022 MOhm/);
});

test('改值同时错接时显示实际引脚和网络名', () => {
  const after = structuredClone(base);
  after.components[0].value = '22kΩ';
  after.nets[1].pins = ['R1.2', 'R2.1'];
  after.nets[2].pins.push('TP1.1');
  const result = compareProjects(base, after, goal);
  assert.equal(result.verdict, '偏离');
  assert.equal(result.expected.length, 1);
  assert.ok(result.extra.some(line => line.includes('引脚 TP1.1') && line.includes('OUT → GND')));
});

test('坐标、网络顺序、引脚顺序与自动网名不改变电气结果', () => {
  const after = structuredClone(base);
  after.components[1].value = '4700 ohm';
  after.components[0].x = 120;
  after.nets.reverse();
  after.nets.forEach(n => { n.name = ''; n.pins.reverse(); });
  assert.equal(compareProjects(base, after, stable).verdict, '符合');
});

test('漏改、错误的目标起点、额外改动分开列出', () => {
  const unchanged = compareProjects(base, base, goal);
  assert.equal(unchanged.verdict, '偏离');
  assert.match(unchanged.missing[0], /R1/);
  const after = structuredClone(base);
  after.components[0].value = '22kΩ';
  after.components[0].attributes.Tolerance = '±5%';
  const result = compareProjects(base, after, goal);
  assert.equal(result.verdict, '偏离');
  assert.match(result.extra[0], /Tolerance.*±1%.*±5%/);
  const differentBaseline = structuredClone(base);
  differentBaseline.components[0].value = '9kΩ';
  assert.match(compareProjects(differentBaseline, after, goal).missing[0], /9kΩ/);
});

test('毫欧与兆欧保留大小写，模糊的单位返回证据不足', () => {
  const before = structuredClone(base);
  const after = structuredClone(base);
  before.components[0].value = '1mΩ';
  after.components[0].value = '1MΩ';
  assert.equal(compareProjects(before, after, stable).verdict, '偏离');
  for (const value of ['1 lightyear', '10000', null]) {
    after.components[0].value = value;
    assert.equal(compareProjects(before, after, stable).verdict, '证据不足');
  }
});

test('缺失引脚、重复位号、不完整提取均不能通过', () => {
  const missing = structuredClone(base);
  missing.nets.pop();
  assert.match(compareProjects(base, missing, stable).issues.join(' '), /R2.2/);
  const duplicate = structuredClone(base);
  duplicate.components.push(duplicate.components[0]);
  assert.equal(compareProjects(base, duplicate, stable).verdict, '证据不足');
  const incomplete = { ...base, issues: ['未识别图元'] };
  assert.equal(compareProjects(base, incomplete, stable).verdict, '证据不足');
});

test('拒绝未知字段、缺失目标、无效目标以及重复目标', () => {
  const change = goal.changes[0];
  for (const invalid of [
    { typo: [] }, { changes: [], unknown: true }, { changes: [null] },
    { changes: [{ ...change, typo: true }] }, { changes: [{ ...change, field: 'Tolerance' }] },
    { changes: [change, change] }
  ]) assert.equal(compareProjects(base, base, invalid).verdict, '证据不足');
});

test('部分提取失败不会误报删除，但还能保留已读到的改值', () => {
  const partial = structuredClone(base);
  partial.components = [partial.components[0]];
  partial.components[0].value = '22kΩ';
  partial.nets = [];
  partial.issues = ['图页解析不完整'];
  const result = compareProjects(base, partial, goal);
  assert.equal(result.verdict, '证据不足');
  assert.deepEqual(result.extra, []);
  assert.deepEqual(result.missing, []);
  assert.equal(result.expected.length, 1);
  const absent = compareProjects(base, {}, goal);
  assert.equal(absent.verdict, '证据不足');
  assert.deepEqual(absent.extra, []);
  assert.deepEqual(absent.missing, []);
});
