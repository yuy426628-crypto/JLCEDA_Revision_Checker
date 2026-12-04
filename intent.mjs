import { compareProjects, equivalentValue } from './compare.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = value => typeof value === 'string' && value.trim().length > 0;
const fields = (value, required) => object(value) && Object.keys(value).length === required.length &&
  required.every(key => Object.hasOwn(value, key));

// Apply only explicitly declared endpoint changes to the expected partition.
// Comparing that partition with the observed one also checks every other pin.
export function compareRevision(before, after, goal) {
  if (!object(goal) || (!Object.hasOwn(goal, 'rewires') && !Object.hasOwn(goal, 'additions'))) {
    return compareProjects(before, after, goal);
  }
  const issues = [];
  const invalid = () => ({ verdict: '证据不足', expected: [], missing: [], extra: [], issues });
  if (!Array.isArray(goal.changes) ||
      Object.keys(goal).some(key => !['changes', 'rewires', 'additions'].includes(key)) ||
      ['rewires', 'additions'].some(key => Object.hasOwn(goal, key) && !Array.isArray(goal[key]))) {
    issues.push('目标需要 changes 数组；可选 rewires 和 additions 也必须为数组。');
    return invalid();
  }
  const observed = compareProjects(before, before, { changes: [] });
  if (observed.issues.length) {
    issues.push(...new Set(observed.issues.map(line => line.replace(/^改[前后]工程：/, '基准工程：'))));
    return invalid();
  }
  const expected = structuredClone(before);
  const claimed = new Set();
  const checks = [];
  const namedNet = (name, nets) => {
    const matches = nets.filter(n => n.name === name);
    return matches.length === 1 ? matches[0] : null;
  };
  const destination = name => {
    const net = namedNet(name, expected.nets);
    if (!net) issues.push(`基准工程中无法唯一定位目标网络 ${name}。`);
    return net;
  };
  const parts = new Set(before.components.map(p => p.designator));
  const edits = [];
  for (const move of goal.rewires ?? []) {
    if (!fields(move, ['pin', 'from', 'to']) || ![move.pin, move.from, move.to].every(string) ||
        move.from === move.to || claimed.has(move.pin)) {
      issues.push('改接目标须唯一指定 pin、from、to，起止网名须不同。');
      continue;
    }
    claimed.add(move.pin);
    const from = namedNet(move.from, expected.nets);
    const to = destination(move.to);
    if (!from?.pins.includes(move.pin)) {
      issues.push(`基准原理图不能证实 ${move.pin} 原接 ${move.from}。`);
      continue;
    }
    if (to) edits.push({ ...move, source: from, target: to });
  }
  for (const add of goal.additions ?? []) {
    if (!fields(add, ['designator', 'value', 'pins']) || !string(add.designator) ||
        parts.has(add.designator) || goal.changes.some(change => change?.designator === add.designator) ||
        equivalentValue(add.designator, add.value, add.value) !== true ||
        !object(add.pins) || !Object.keys(add.pins).length) {
      issues.push('新增元件须为基准中不存在的唯一电阻或电容，含有单位的 value 和完整 pins 映射。');
      continue;
    }
    parts.add(add.designator);
    const pins = [];
    for (const [number, name] of Object.entries(add.pins)) {
      if (!string(number) || !string(name) || number.includes('.')) {
        issues.push(`${add.designator} 的引脚号或目标网名无效。`);
        continue;
      }
      const pin = add.designator + '.' + number;
      const net = destination(name);
      if (net) net.pins.push(pin);
      pins.push(pin);
    }
    const actual = after.components.find(c => c.designator === add.designator);
    // Additional metadata of a newly specified device has no predecessor.
    expected.components.push({ designator: add.designator, value: add.value, pins,
      attributes: actual?.attributes ?? {} });
    const ok = actual && equivalentValue(add.designator, actual.value, add.value) === true &&
      actual.pins.length === pins.length && Object.entries(add.pins).every(([number, name]) =>
        namedNet(name, after.nets)?.pins.includes(add.designator + '.' + number));
    checks.push({ ok, text: `新增 ${add.designator}（${add.value}），${Object.entries(add.pins)
      .map(([pin, net]) => add.designator + '.' + pin + ' 接 ' + net).join('，')}。` });
  }
  if (issues.length) return invalid();
  for (const move of edits) {
    move.source.pins = move.source.pins.filter(pin => pin !== move.pin);
    move.target.pins.push(move.pin);
    checks.push({ ok: namedNet(move.to, after.nets)?.pins.includes(move.pin),
      text: `${move.pin} 改接 ${move.from} → ${move.to}。` });
  }
  expected.nets = expected.nets.filter(net => net.pins.length);
  const report = compareProjects(expected, after, { changes: goal.changes });
  if (edits.length || goal.additions?.length) {
    report.extra = report.extra.map(text => '相对于目标设计：' + text
      .replace('改前端点', '目标端点').replace('改后端点', '实际端点'));
  }
  if (!report.issues.length) {
    for (const check of checks) report[check.ok ? 'expected' : 'missing'].push(check.text);
    if (report.missing.length) report.verdict = '偏离';
  }
  return report;
}
