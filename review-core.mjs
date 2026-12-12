import { compareRevision } from './intent.mjs';
import { crossCheckProjects } from './cross-check.mjs';

function endpoints({ sch, pcb }) {
  const map = new Map();
  const endpoint = pin => {
    if (!map.has(pin)) map.set(pin, {});
    return map.get(pin);
  };
  for (const group of sch.nets) {
    for (const pin of group.pins) endpoint(pin).schematicNet = group.name;
  }
  for (const part of sch.components) {
    for (const pin of part.pins) endpoint(pin).schematicLocation = part.source;
  }
  for (const part of pcb?.components ?? []) {
    for (const pad of part.pads) {
      if (!pad.number) continue;
      const row = endpoint(part.designator + '.' + pad.number);
      (row.pads ??= []).push({ net: pad.net, location: pad.source });
    }
  }
  return map;
}

function trace(before, after, goal, multi = false) {
  const pins = new Set();
  for (const move of Array.isArray(goal?.rewires) ? goal.rewires : []) if (move?.pin) pins.add(move.pin);
  for (const add of Array.isArray(goal?.additions) ? goal.additions : []) {
    for (const number of Object.keys(add?.pins ?? {})) pins.add(add.designator + '.' + number);
  }
  const left = endpoints(before), right = endpoints(after);
  if (multi) {
    for (const pin of new Set([...left.keys(), ...right.keys()])) {
      if (left.get(pin)?.schematicNet !== right.get(pin)?.schematicNet) pins.add(pin);
    }
    const targets = new Set((Array.isArray(goal?.changes) ? goal.changes : []).map(c => c?.designator));
    for (const part of after.sch.components) {
      if (targets.has(part.designator)) for (const pin of part.pins) pins.add(pin);
    }
  }
  for (const [pin, row] of right) {
    if (row.schematicNet && row.pads?.some(pad => row.schematicNet !== pad.net)) pins.add(pin);
  }
  return [...pins].sort().map(pin => ({ pin, before: left.get(pin) ?? null, after: right.get(pin) ?? null }));
}

function signalGroups(sch) {
  const pageOf = new Map();
  for (const part of sch.components) {
    for (const pin of part.pins) pageOf.set(pin, part.page ?? sch.pages[0].name);
  }
  const labels = new Map();
  for (const group of sch.nets) {
    if (!group.name) continue;
    const name = group.localName ?? group.name;
    if (!labels.has(name)) labels.set(name, { connected: false, rows: [] });
    const signal = labels.get(name);
    const byPage = new Map();
    for (const pin of group.pins) {
      const page = pageOf.get(pin);
      if (!byPage.has(page)) byPage.set(page, []);
      byPage.get(page).push(pin);
    }
    if (byPage.size > 1) signal.connected = true;
    for (const [page, pins] of byPage) signal.rows.push({ page, network: group.name, pins });
  }
  for (const { rows } of labels.values()) rows.sort((a, b) => a.page.localeCompare(b.page, 'en') || a.network.localeCompare(b.network, 'en'));
  return labels;
}

function pageEvidence(before, after) {
  const scope = sch => ({ pages: sch.pages.map(p => p.name), netLabelCrossPageConnection: sch.netLabelCrossPageConnection });
  const evidence = { before: scope(before), after: scope(after), signals: [] };
  // Do not infer membership from a partial or ambiguous pin inventory.
  if (before.issues.length || after.issues.length) return evidence;
  const left = signalGroups(before), right = signalGroups(after);
  const multiple = side => new Set(side.rows.map(r => r.page)).size > 1;
  for (const name of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const a = left.get(name) ?? { connected: false, rows: [] };
    const b = right.get(name) ?? { connected: false, rows: [] };
    if (multiple(a) || multiple(b)) evidence.signals.push({ name, before: a, after: b,
      changed: JSON.stringify(a) !== JSON.stringify(b) });
  }
  evidence.signals.sort((a, b) => Number(b.changed) - Number(a.changed));
  return evidence;
}

export function reviewProjects(before, after, goal, includePcb = false) {
  const schematic = compareRevision(before.sch, after.sch, goal);
  const multi = before.sch.pages?.length > 1 || after.sch.pages?.length > 1;
  const pages = multi ? { crossPage: pageEvidence(before.sch, after.sch) } : {};
  const incomplete = before.sch.issues?.length || after.sch.issues?.length;
  const traces = (includePcb || multi) ? { endpoints: incomplete ? [] : trace(before, after, goal, multi) } : {};
  if (!includePcb) return { ...schematic, ...pages, ...traces };
  const pcb = crossCheckProjects(before.sch, before.pcb, after.sch, after.pcb);
  const status = [schematic.verdict, pcb.verdict];
  const verdict = status.includes('证据不足') ? '证据不足' : status.includes('偏离') ? '偏离' : '符合';
  return { verdict, expected: [...schematic.expected, ...pcb.matched], missing: schematic.missing,
    extra: [...schematic.extra, ...pcb.extra], issues: [...schematic.issues, ...pcb.issues],
    schematic, pcb, ...pages, ...traces };
}
