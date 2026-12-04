const has = (object, key) => Object.hasOwn(object, key);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isResistor = designator => /^R\d+[A-Za-z]*$/i.test(designator);
const siExponent = new Map([
  ['', 0], ['R', 0], ['k', 3], ['K', 3], ['M', 6], ['G', 9],
  ['m', -3], ['u', -6], ['μ', -6], ['n', -9]
]);

// Canonical decimal in ohms, retaining SI prefix case and avoiding roundoff.
function resistance(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.normalize('NFKC').trim();
  const marked = /^(\d*)([RkKMmG])(\d+)$/.exec(text);
  let digits, scale;
  if (marked) {
    digits = marked[1] + marked[3];
    scale = siExponent.get(marked[2]) - marked[3].length;
  } else {
    const match = /^(\d+(?:\.\d+)?|\.\d+)\s*([RkKMmGuμn]?)\s*(Ω|[Oo][Hh][Mm][Ss]?)?$/.exec(text);
    if (!match || !(match[2] || match[3])) return null;
    const [whole, fraction = ''] = match[1].split('.');
    digits = whole + fraction;
    scale = siExponent.get(match[2]) - fraction.length;
  }
  digits = digits.replace(/^0+/, '');
  if (!digits) return '0';
  const significant = digits.replace(/0+$/, '');
  return significant + 'e' + (scale + digits.length - significant.length);
}

function checkKeys(value, keys) {
  return record(value) && Object.keys(value).length === keys.length &&
    keys.every(key => has(value, key));
}

function readGoal(goal, issues) {
  const targets = new Map();
  if (!checkKeys(goal, ['changes']) || !Array.isArray(goal.changes)) {
    issues.push('目标文件应仅包含 changes 数组。');
    return targets;
  }
  for (const [index, change] of goal.changes.entries()) {
    const label = `目标第 ${index + 1} 项`;
    if (!checkKeys(change, ['designator', 'field', 'from', 'to']) ||
        typeof change.designator !== 'string' || !isResistor(change.designator) ||
        change.field !== 'Value') {
      issues.push(`${label}须为电阻位号的 Value 变更，且包含 designator、field、from、to 四项。`);
      continue;
    }
    const from = resistance(change.from);
    const to = resistance(change.to);
    if (from === null || to === null || from === to) {
      issues.push(`${label}的起止阻值应能识别单位且数值不同。`);
      continue;
    }
    if (targets.has(change.designator)) {
      issues.push(`${label}重复指定了 ${change.designator}。`);
      continue;
    }
    targets.set(change.designator, { ...change, start: from, end: to });
  }
  return targets;
}

function readSnapshot(snapshot, label, issues) {
  const parts = new Map();
  const pinSet = new Set();
  const groups = new Map();
  const ambiguous = new Set();
  const issueCount = issues.length;
  const problem = message => issues.push(`${label}：${message}`);
  if (!record(snapshot) || !Array.isArray(snapshot.components) || !Array.isArray(snapshot.nets) ||
      !Array.isArray(snapshot.issues)) {
    problem('缺少元件、网络或读取状态。');
    return { parts, groups, ambiguous, complete: false };
  }
  snapshot.issues.forEach(problem);
  if (!snapshot.components.length) problem('未提取到受检元件。');
  for (const part of snapshot.components) {
    if (!record(part) || typeof part.designator !== 'string' || !part.designator.trim()) {
      problem('存在缺少位号的元件。');
      continue;
    }
    const id = part.designator;
    if (parts.has(id)) {
      ambiguous.add(id);
      problem(`位号 ${id} 重复，无法唯一配对。`);
      continue;
    }
    parts.set(id, part);
    if (!record(part.attributes)) problem(`${id} 缺少属性清单。`);
    if (isResistor(id) && resistance(part.value) === null) {
      problem(`${id} 的 Value 缺失或单位不明，原始值为 ${display(part.value)}。`);
    }
    if (!Array.isArray(part.pins) || !part.pins.length) {
      problem(`${id} 缺少引脚清单。`);
      continue;
    }
    for (const pin of part.pins) {
      if (typeof pin !== 'string' || !pin.startsWith(id + '.') || pin.length <= id.length + 1 ||
          pinSet.has(pin)) {
        problem(`${id} 的引脚标识无效或重复：${display(pin)}。`);
        continue;
      }
      pinSet.add(pin);
    }
  }
  for (const net of snapshot.nets) {
    if (!record(net) || !Array.isArray(net.pins) || !net.pins.length ||
        !net.pins.every(pin => typeof pin === 'string')) {
      problem('网络缺少有效端点清单。');
      continue;
    }
    const pins = [...net.pins].sort();
    const group = { name: net.name || (pins.length === 1 ? '单引脚' : '无名网络'), pins,
      signature: JSON.stringify(pins) };
    for (const pin of pins) {
      if (!pinSet.has(pin)) problem(`网络引用了引脚清单之外的 ${pin}。`);
      if (groups.has(pin)) problem(`引脚 ${pin} 在网络清单中重复。`);
      groups.set(pin, group);
    }
  }
  for (const pin of pinSet) {
    if (!groups.has(pin)) problem(`未取得 ${pin} 的连接状态。`);
  }
  return { parts, groups, ambiguous, complete: issues.length === issueCount };
}

function display(value) {
  return value === undefined || value === null ? '〈缺失〉' : JSON.stringify(value);
}

function comparePart(id, left, right, target, report) {
  if (left.ambiguous.has(id) || right.ambiguous.has(id)) return;
  const before = left.parts.get(id);
  const after = right.parts.get(id);
  if (!before || !after) {
    // A partial inventory cannot establish the absence of a part.
    if ((!before && !left.complete) || (!after && !right.complete)) return;
    if (target) report.missing.push(`${id} 未在前后工程中同时找到，无法达成指定改值。`);
    if (before || after) report.extra.push(`${before ? '删除' : '新增'}元件 ${id}。`);
    return;
  }
  const start = isResistor(id) ? resistance(before.value) : before.value;
  const end = isResistor(id) ? resistance(after.value) : after.value;
  const values = `${id} 的 Value：${display(before.value)} → ${display(after.value)}`;
  if (target && start === target.start && end === target.end) {
    report.expected.push(values + '。');
  } else {
    if (target && start !== null && end !== null) {
      report.missing.push(`${id} 预期 ${display(target.from)} → ${display(target.to)}；实际 ${display(before.value)} → ${display(after.value)}。`);
    }
    if (start !== end && !(isResistor(id) && (start === null || end === null))) {
      report.extra.push(values + '。');
    }
  }
  if (!record(before.attributes) || !record(after.attributes)) return;
  const keys = new Set([...Object.keys(before.attributes), ...Object.keys(after.attributes)]);
  for (const key of [...keys].sort()) {
    if (key === 'Value') continue;
    if ((!has(before.attributes, key) && !left.complete) ||
        (!has(after.attributes, key) && !right.complete)) continue;
    const oldValue = before.attributes[key];
    const newValue = after.attributes[key];
    if (!has(before.attributes, key) || !has(after.attributes, key) || oldValue !== newValue) {
      report.extra.push(`${id} 的 ${key}：${display(oldValue)} → ${display(newValue)}。`);
    }
  }
}

function compareConnections(before, after, report) {
  const transitions = new Map();
  for (const pin of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const oldNet = before.get(pin);
    const newNet = after.get(pin);
    if (!oldNet || !newNet) {
      report.extra.push(`${oldNet ? '删除' : '新增'}连接端点 ${pin}。`);
      continue;
    }
    if (oldNet.signature === newNet.signature) continue;
    let byDestination = transitions.get(oldNet);
    if (!byDestination) transitions.set(oldNet, byDestination = new Map());
    if (!byDestination.has(newNet)) byDestination.set(newNet, []);
    byDestination.get(newNet).push(pin);
  }
  const affected = [];
  for (const [oldNet, byDestination] of transitions) {
    for (const [newNet, pins] of byDestination) {
      const details = `改前端点 [${oldNet.pins.join('、')}]，改后端点 [${newNet.pins.join('、')}]。`;
      if (oldNet.name === newNet.name) {
        affected.push(`引脚 ${pins.join('、')} 所在的 ${newNet.name} 网络成员发生变化。${details}`);
      } else {
        report.extra.push(`引脚 ${pins.join('、')} 的连接变化：${oldNet.name} → ${newNet.name}。${details}`);
      }
    }
  }
  report.extra.push(...affected);
}

export function compareProjects(before, after, goal) {
  const report = { verdict: '符合', expected: [], missing: [], extra: [], issues: [] };
  const targets = readGoal(goal, report.issues);
  if (report.issues.length) {
    report.verdict = '证据不足';
    return report;
  }
  const left = readSnapshot(before, '改前工程', report.issues);
  const right = readSnapshot(after, '改后工程', report.issues);
  const ids = new Set([...left.parts.keys(), ...right.parts.keys(), ...targets.keys()]);
  for (const id of [...ids].sort()) {
    comparePart(id, left, right, targets.get(id), report);
  }
  if (left.complete && right.complete) compareConnections(left.groups, right.groups, report);
  if (report.issues.length) report.verdict = '证据不足';
  else if (report.missing.length || report.extra.length) report.verdict = '偏离';
  return report;
}
