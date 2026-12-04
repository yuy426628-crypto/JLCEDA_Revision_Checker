import test from 'node:test';
import assert from 'node:assert/strict';
import { crossCheckProjects } from '../cross-check.mjs';

const divider = [
  ['R1.1', 'VIN'], ['R1.2', 'OUT'], ['R2.1', 'OUT'], ['R2.2', 'GND'], ['TP1.1', 'OUT']
];
function fixture({ probe = 'OUT', pin3 = false, extra = [], omit = [] } = {}) {
  const nets = new Map(), parts = new Map();
  for (const [endpoint, originalName] of [...divider, ...extra]) {
    const [ref, number] = endpoint.split('.');
    if (omit.includes(ref)) continue;
    const pin = pin3 && ref === 'TP1' ? '3' : number;
    const name = ref === 'TP1' ? probe : originalName;
    if (!parts.has(ref)) parts.set(ref, []);
    parts.get(ref).push({ number: pin, net: name });
    if (!nets.has(name)) nets.set(name, []);
    nets.get(name).push(ref + '.' + pin);
  }
  return {
    sch: { issues: [], nets: [...nets].map(([name, pins]) => ({ name, pins })),
      components: [...parts].map(([designator, pads]) => ({ designator, attributes: {},
        pins: pads.map(p => designator + '.' + p.number) })) },
    pcb: { issues: [], components: [...parts].map(([designator, pads]) => ({ designator, pads })) }
  };
}
const base = fixture();
const changed = fixture({ probe: 'GND' });
const inspect = (s, p) => crossCheckProjects(base.sch, base.pcb, s, p);

test('两边已同步可定位 TP1.1 的网络变动', () => {
  const result = inspect(changed.sch, changed.pcb);
  assert.equal(result.verdict, '符合');
  assert.equal(result.coverage.after.comparableEndpoints, 5);
  assert.match(result.matched.join(' '), /TP1\.1.*OUT → GND/);
});

test('仅改原理图与 PCB 接错第三个网均指出具体焊盘及当前两侧网络', () => {
  const stale = inspect(changed.sch, base.pcb);
  assert.equal(stale.verdict, '偏离');
  assert.match(stale.extra.join(' '), /焊盘 TP1\.1.*GND.*OUT/);
  const wrong = inspect(changed.sch, fixture({ probe: 'VIN' }).pcb);
  assert.equal(wrong.verdict, '偏离');
  assert.match(wrong.extra.join(' '), /焊盘 TP1\.1.*GND.*VIN/);
});

test('无名网络按成员比较，PCB 自动网名独立于排序与网络分配名称', () => {
  const { sch, pcb } = structuredClone(base);
  for (const group of sch.nets) group.name = '';
  const rerender = structuredClone(pcb);
  for (const part of rerender.components) for (const pad of part.pads) pad.net = 'auto-' + pad.net;
  assert.equal(crossCheckProjects(sch, pcb, sch, rerender).verdict, '符合');
  rerender.components.at(-1).pads[0].net = 'auto-GND';
  const mismatch = crossCheckProjects(sch, pcb, sch, rerender);
  assert.equal(mismatch.verdict, '偏离');
  assert.match(mismatch.extra.join(' '), /TP1\.1/);
});

test('基准已存在的差异与新引入、已消除的差异区分', () => {
  const preserve = crossCheckProjects(changed.sch, base.pcb, changed.sch, base.pcb);
  assert.equal(preserve.verdict, '符合');
  assert.deepEqual(preserve.extra, []);
  assert.match(preserve.baseline.join(' '), /焊盘 TP1\.1/);
  const repair = crossCheckProjects(changed.sch, base.pcb, changed.sch, changed.pcb);
  assert.equal(repair.verdict, '符合');
  assert.match(repair.resolved.join(' '), /焊盘 TP1\.1/);
  const worsened = crossCheckProjects(changed.sch, base.pcb, changed.sch, fixture({ probe: 'VIN' }).pcb);
  assert.equal(worsened.verdict, '偏离');
  assert.match(worsened.extra.join(' '), /GND.*VIN/);
});

test('识别新增元件漏同步、双方新增和删除后 PCB 残留', () => {
  const withExtra = fixture({ extra: [['C1.1', 'OUT'], ['C1.2', 'GND']] });
  assert.match(inspect(withExtra.sch, base.pcb).extra.join(' '), /C1.*缺少/);
  assert.equal(inspect(withExtra.sch, withExtra.pcb).verdict, '符合');
  assert.match(inspect(withExtra.sch, withExtra.pcb).matched.join(' '), /新增器件 C1/);
  const removed = fixture({ omit: ['R2'] });
  assert.match(inspect(removed.sch, base.pcb).extra.join(' '), /移除 R2.*仍保留/);
});

test('新旧图形/机械项、同号同网物理焊盘不误报', () => {
  const pcb = structuredClone(base.pcb);
  pcb.components.push({ designator: 'LOGO1', nonElectrical: true, pads: [] });
  pcb.components[0].pads.push({ number: '', mechanical: true, net: '' }, { ...pcb.components[0].pads[0] });
  const result = inspect(base.sch, pcb);
  assert.equal(result.verdict, '符合');
  assert.equal(result.coverage.after.nonElectricalComponents, 1);
  assert.equal(result.coverage.after.unnumberedPads, 1);
  assert.equal(result.coverage.after.comparableEndpoints, 5);
});

test('无对应编号的原理图引脚、未知用途的新增电气实体、提取异常保守判定', () => {
  const unmapped = inspect(base.sch, fixture({ pin3: true }).pcb);
  assert.equal(unmapped.verdict, '证据不足');
  assert.match(unmapped.issues.join(' '), /TP1\.1/);
  const boardOnly = fixture({ extra: [['TP9.1', 'GND']] });
  assert.equal(inspect(base.sch, boardOnly.pcb).verdict, '证据不足');
  assert.equal(inspect(base.sch, { ...base.pcb, issues: ['焊盘映射缺失'] }).verdict, '证据不足');
});

test('空 PCB 和同号异网的焊盘无法通过', () => {
  const empty = { issues: [], components: [] };
  assert.equal(crossCheckProjects(base.sch, empty, changed.sch, empty).verdict, '证据不足');
  const pcb = structuredClone(base.pcb);
  pcb.components[0].pads.push({ number: '1', net: 'GND' });
  assert.equal(inspect(base.sch, pcb).verdict, '证据不足');
});

test('既有缺件的连接变动和既有 PCB 独有焊盘的改网均待核实', () => {
  const incomplete = fixture({ omit: ['TP1'] }).pcb;
  const changedMissing = crossCheckProjects(base.sch, incomplete, changed.sch, incomplete);
  assert.equal(changedMissing.verdict, '证据不足');
  assert.match(changedMissing.issues.join(' '), /TP1\.1.*缺少 TP1/u);
  assert.equal(changedMissing.coverage.after.schematicOnlyPins, 1);
  const extra = fixture({ extra: [['TP9.1', 'OUT']] }).pcb;
  const move = fixture({ extra: [['TP9.1', 'GND']] }).pcb;
  const moved = crossCheckProjects(base.sch, extra, base.sch, move);
  assert.equal(moved.verdict, '证据不足');
  assert.match(moved.issues.join(' '), /TP9\.1.*OUT.*GND/u);
});
