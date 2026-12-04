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

function trace(before, after, goal) {
  const pins = new Set();
  for (const move of Array.isArray(goal?.rewires) ? goal.rewires : []) if (move?.pin) pins.add(move.pin);
  for (const add of Array.isArray(goal?.additions) ? goal.additions : []) {
    for (const number of Object.keys(add?.pins ?? {})) pins.add(add.designator + '.' + number);
  }
  const left = endpoints(before), right = endpoints(after);
  for (const [pin, row] of right) {
    if (row.schematicNet && row.pads?.some(pad => row.schematicNet !== pad.net)) pins.add(pin);
  }
  return [...pins].sort().map(pin => ({ pin, before: left.get(pin) ?? null, after: right.get(pin) ?? null }));
}

export function reviewProjects(before, after, goal, includePcb = false) {
  const schematic = compareRevision(before.sch, after.sch, goal);
  if (!includePcb) return schematic;
  const pcb = crossCheckProjects(before.sch, before.pcb, after.sch, after.pcb);
  const status = [schematic.verdict, pcb.verdict];
  const verdict = status.includes('证据不足') ? '证据不足' : status.includes('偏离') ? '偏离' : '符合';
  return { verdict, expected: [...schematic.expected, ...pcb.matched], missing: schematic.missing,
    extra: [...schematic.extra, ...pcb.extra], issues: [...schematic.issues, ...pcb.issues],
    schematic, pcb, endpoints: trace(before, after, goal) };
}
