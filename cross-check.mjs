// The schematic describes intended logical nets; PCB nets describe assigned
// pads. No copper geometry or routing completeness is inferred here.
const ordered = list => [...list].sort();
const common = (a, b) => [...a.keys()].filter(key => b.has(key));
const equalKeys = (a, b) => a.size === b.size && [...a].every(key => b.has(key));
const excludedFromBoard = part => /^(?:no|false|0)$/i.test(String(part.attributes?.['Convert to PCB'] ?? '').trim());

function schematicView(sch, problems) {
  const byRef = new Map(), groups = new Map(), pins = new Set();
  for (const part of sch.components) {
    if (excludedFromBoard(part)) continue;
    const { designator: ref } = part;
    if (!ref || byRef.has(ref) || !Array.isArray(part.pins) || !part.pins.length) {
      problems.push(`原理图位号 ${ref || '〈空〉'} 缺失、重复或没有引脚。`);
      continue;
    }
    const own = new Set();
    for (const pin of part.pins) {
      if (typeof pin !== 'string' || !pin.startsWith(ref + '.') || pin.length === ref.length + 1 || own.has(pin)) {
        problems.push(`${ref} 引脚编号无法唯一确定。`);
        continue;
      }
      own.add(pin);
      pins.add(pin);
    }
    byRef.set(ref, own);
  }
  for (const net of sch.nets) {
    if (!Array.isArray(net?.pins)) { problems.push('原理图网络缺少引脚清单。'); continue; }
    if (net.page && net.pins.some(pin => pins.has(pin))) {
      problems.push(`局部网络 ${net.name} 缺少经验证的 PCB 页号映射，不能按名称直接核对。`);
    }
    for (const pin of net.pins) {
      if (!pins.has(pin)) continue; // e.g. schematic-only component
      if (groups.has(pin)) problems.push(`${pin} 重复出现在原理图网络中。`);
      groups.set(pin, net);
    }
  }
  for (const pin of pins) if (!groups.has(pin)) problems.push(`${pin} 的原理图连接未知。`);
  return { byRef, groups };
}

function pcbView(pcb, problems) {
  const byRef = new Map(), groups = new Map(), named = new Map(), allRefs = new Set();
  let mechanical = 0, unnumbered = 0;
  for (const part of pcb.components) {
    const { designator: ref } = part;
    if (!ref || allRefs.has(ref) || !Array.isArray(part.pads)) {
      problems.push(`PCB 位号 ${ref || '〈空〉'} 缺失、重复或缺少焊盘清单。`);
      continue;
    }
    allRefs.add(ref);
    if (part.nonElectrical) { mechanical++; continue; }
    const own = new Set();
    for (const pad of part.pads) {
      if (pad.number === '') {
        if (pad.net || !pad.mechanical) problems.push(`${ref} 存在用途未确认的无编号焊盘。`);
        unnumbered++;
        continue;
      }
      if (!(typeof pad.number === 'string' || Number.isInteger(pad.number)) || typeof pad.net !== 'string') {
        problems.push(`${ref} 的焊盘号或所属网络未知。`); continue;
      }
      const pin = ref + '.' + pad.number;
      if (own.has(pin)) {
        if (groups.get(pin).name !== pad.net) problems.push(`${pin} 的同号物理焊盘分属不同网络。`);
        continue;
      }
      own.add(pin);
      // Empty net assignments are separate singletons, never a shared net.
      let group = pad.net ? named.get(pad.net) : null;
      if (!group) {
        group = { name: pad.net, pins: [] };
        if (pad.net) named.set(pad.net, group);
      }
      group.pins.push(pin);
      groups.set(pin, group);
    }
    if (own.size) byRef.set(ref, own);
    else if (!part.pads.length) problems.push(`${ref} 缺少已证实的电气焊盘或非电气标记。`);
    else mechanical++;
  }
  return { byRef, groups, mechanical, unnumbered };
}

function addFinding(view, fields, finding) {
  view.findings.set(JSON.stringify(fields), finding);
}

function inspect(sch, pcb) {
  const issues = [], observations = [], findings = new Map();
  const view = { issues, observations, findings, comparable: new Set(),
    coverage: { schematicComponents: 0, electricalPcbComponents: 0, comparableEndpoints: 0,
      schematicOnlyPins: 0, boardOnlyPads: 0, nonElectricalComponents: 0, unnumberedPads: 0 } };
  for (const [label, snapshot] of [['原理图', sch], ['PCB', pcb]]) {
    if (!Array.isArray(snapshot?.components) || !Array.isArray(snapshot.issues)) {
      issues.push(`${label}缺少器件清单或提取状态。`);
    } else issues.push(...snapshot.issues.map(issue => `${label}：${issue}`));
  }
  if (!Array.isArray(sch?.nets)) issues.push('缺少原理图网络清单。');
  if (pcb?.board && (!sch?.boardUuid || pcb.board.parentUuid !== sch.boardUuid)) {
    issues.push('工程索引不能证明原理图和 PCB 属于同一板。');
  }
  if (issues.length) return view;
  view.sch = schematicView(sch, issues);
  view.pcb = pcbView(pcb, issues);
  if (issues.length) return view;
  const refs = view.sch.byRef, footprints = view.pcb.byRef;
  Object.assign(view.coverage, { schematicComponents: refs.size, electricalPcbComponents: footprints.size,
    nonElectricalComponents: view.pcb.mechanical, unnumberedPads: view.pcb.unnumbered });
  for (const [ref, pins] of refs) {
    if (!footprints.has(ref)) {
      addFinding(view, ['missing', ref], { ref, text: `原理图有 ${ref}，PCB 缺少对应的电气器件。` });
      view.coverage.schematicOnlyPins += pins.size;
      continue;
    }
    for (const pin of pins) {
      if (footprints.get(ref).has(pin)) view.comparable.add(pin);
      else {
        view.coverage.schematicOnlyPins++;
        issues.push(`${pin} 未找到同号 PCB 焊盘，无法确定引脚映射。`);
      }
    }
  }
  for (const [ref, pads] of footprints) {
    const boardOnly = [...pads].filter(pin => !refs.get(ref)?.has(pin));
    view.coverage.boardOnlyPads += boardOnly.length;
    if (boardOnly.length) {
      observations.push(`PCB 独有焊盘 ${ordered(boardOnly).join('、')}，未纳入引脚映射。`);
    }
  }
  view.coverage.comparableEndpoints = view.comparable.size;
  if (!view.comparable.size) issues.push('没有可按位号和编号唯一对应的原理图引脚与 PCB 焊盘。');
  for (const pin of view.comparable) {
    const intended = view.sch.groups.get(pin).name;
    const assigned = view.pcb.groups.get(pin).name;
    if (intended && intended !== assigned) {
      addFinding(view, ['net', pin, intended, assigned], { pin,
        text: `焊盘 ${pin} 的原理图网络为 ${intended}，PCB 分配为 ${assigned || '〈无网络〉'}。` });
    }
  }
  for (const [side, other, sameOn] of [[view.sch, view.pcb, '原理图'], [view.pcb, view.sch, 'PCB']]) {
    for (const group of new Set(side.groups.values())) {
      const pins = ordered(group.pins.filter(pin => view.comparable.has(pin)));
      for (let i = 0; i < pins.length; i++) {
        const a = pins[i];
        for (let j = i + 1; j < pins.length; j++) {
          const b = pins[j];
          if (other.groups.get(a) !== other.groups.get(b)) {
            addFinding(view, ['pair', sameOn, a, b], { pair: [a, b], sameOn });
          }
        }
      }
    }
  }
  return view;
}

function describe(findings) {
  const result = [];
  for (const f of findings) if (f.text) result.push(f.text);
  for (const side of ['原理图', 'PCB']) {
    const peers = new Map();
    for (const { pair, sameOn } of findings) {
      if (sameOn !== side) continue;
      const [a, b] = pair;
      if (!peers.has(a)) peers.set(a, new Set());
      if (!peers.has(b)) peers.set(b, new Set());
      peers.get(a).add(b); peers.get(b).add(a);
    }
    // Group relation discrepancies around their shared endpoint. An erroneous
    // assignment on a power net can otherwise produce hundreds of report lines.
    while (peers.size) {
      let focus;
      for (const [pin, others] of peers) if (!focus || others.size > peers.get(focus).size) focus = pin;
      const others = ordered(peers.get(focus));
      const preview = others.slice(0, 6).join('、') + (others.length > 6 ? ` 等 ${others.length} 个端点` : '');
      result.push(`${focus} 与 ${preview} 在${side}同网，在${side === 'PCB' ? '原理图' : 'PCB'}分网。`);
      peers.delete(focus);
      for (const peer of others) {
        peers.get(peer).delete(focus);
        if (!peers.get(peer).size) peers.delete(peer);
      }
    }
  }
  return result;
}

// Incremental verdict: inherited known discrepancies live in baseline;
// unresolved coverage/mapping gaps take precedence over a favorable verdict.
export function crossCheckProjects(beforeSch, beforePcb, afterSch, afterPcb) {
  const before = inspect(beforeSch, beforePcb), after = inspect(afterSch, afterPcb);
  const report = { verdict: '符合', matched: [], baseline: [], resolved: [], extra: [],
    observations: after.observations, issues: [
      ...before.issues.map(text => '改前：' + text), ...after.issues.map(text => '改后：' + text)
    ], coverage: { before: before.coverage, after: after.coverage } };
  if (report.issues.length) {
    report.verdict = '证据不足';
    return report;
  }
  for (const [ref, pins] of before.sch.byRef) {
    if (!after.sch.byRef.has(ref) && before.pcb.byRef.has(ref) && after.pcb.byRef.has(ref)) {
      addFinding(after, ['retained', ref], { ref, text: `原理图已移除 ${ref}，PCB 仍保留该器件。` });
    }
    if (!after.sch.byRef.has(ref) || before.pcb.byRef.has(ref) || after.pcb.byRef.has(ref)) continue;
    const changed = ordered(new Set([...pins, ...after.sch.byRef.get(ref)])).filter(pin => {
      const oldNet = before.sch.groups.get(pin), newNet = after.sch.groups.get(pin);
      return !oldNet || !newNet || oldNet.name !== newNet.name ||
        !equalKeys(new Set(oldNet.pins), new Set(newNet.pins));
    });
    if (changed.length) report.issues.push(`${changed.join('、')} 的原理图连接发生变化，改前和改后 PCB 均缺少 ${ref}，无法复核此次连接变更。`);
  }
  // A new board-only electrical part may be intentional. With no schematic
  // counterpart its purpose cannot be established by comparing pin numbers.
  for (const [ref, pads] of after.pcb.byRef) {
    if (!after.sch.byRef.has(ref) && !before.sch.byRef.has(ref) && !before.pcb.byRef.has(ref)) {
      report.issues.push(`改后仅 PCB 新增了带编号焊盘的 ${ref}，其用途和原理图对应关系待核实。`);
      continue;
    }
    for (const pin of pads) {
      if (after.sch.groups.has(pin) || before.sch.groups.has(pin)) continue;
      const assigned = after.pcb.groups.get(pin).name;
      const prior = before.pcb.groups.get(pin)?.name;
      if ((prior || assigned) && assigned !== prior) {
        report.issues.push(`PCB 独有焊盘 ${pin} 的分配从 ${prior || '〈无网络〉'} 变为 ${assigned || '〈无网络〉'}，未找到对应的原理图引脚。`);
      }
    }
  }
  const newlyFound = [], inherited = [], cleared = [];
  for (const [key, finding] of after.findings) {
    (before.findings.has(key) ? inherited : newlyFound).push(finding);
  }
  for (const [key, finding] of before.findings) {
    if (after.findings.has(key)) continue;
    const involved = finding.pair ?? (finding.pin ? [finding.pin] : []);
    // Loss of one side of an endpoint is a separate finding and cannot prove
    // that the old wiring discrepancy was fixed.
    if (involved.every(pin => after.comparable.has(pin) ||
        (!after.sch.groups.has(pin) && !after.pcb.groups.has(pin)))) cleared.push(finding);
  }
  report.extra = describe(newlyFound);
  report.baseline = describe(inherited);
  report.resolved = describe(cleared);
  for (const ref of common(after.sch.byRef, after.pcb.byRef)) {
    if (!before.sch.byRef.has(ref) && !before.pcb.byRef.has(ref)) {
      report.matched.push(`新增器件 ${ref} 已在原理图与 PCB 中找到。`);
    }
  }
  for (const ref of common(before.sch.byRef, before.pcb.byRef)) {
    if (!after.sch.byRef.has(ref) && !after.pcb.byRef.has(ref)) {
      report.matched.push(`原理图与 PCB 均移除了 ${ref}。`);
    }
  }
  const stable = new Set([...before.comparable].filter(pin => after.comparable.has(pin)));
  const topology = (view, pin) => new Set(view.groups.get(pin).pins.filter(peer => stable.has(peer)));
  const moves = new Map();
  for (const pin of stable) {
    const oldSch = before.sch.groups.get(pin), newSch = after.sch.groups.get(pin);
    const from = topology(before.sch, pin), to = topology(after.sch, pin);
    if (equalKeys(from, to) && oldSch.name === newSch.name) continue;
    if (!equalKeys(topology(before.pcb, pin), from) || !equalKeys(topology(after.pcb, pin), to)) continue;
    if ((oldSch.name && oldSch.name !== before.pcb.groups.get(pin).name) ||
        (newSch.name && newSch.name !== after.pcb.groups.get(pin).name)) continue;
    if (!moves.has(oldSch)) moves.set(oldSch, new Map());
    const byTarget = moves.get(oldSch);
    if (!byTarget.has(newSch)) byTarget.set(newSch, []);
    byTarget.get(newSch).push(pin);
  }
  for (const [oldNet, targets] of moves) {
    for (const [newNet, pins] of targets) {
      const transition = oldNet.name !== newNet.name ?
        `${oldNet.name || '未命名'} → ${newNet.name || '未命名'}` : `${newNet.name || '未命名网络'} 的端点调整`;
      report.matched.push(`焊盘 ${ordered(pins).join('、')} 已同步${transition}。`);
    }
  }
  if (report.issues.length) report.verdict = '证据不足';
  else if (report.extra.length) report.verdict = '偏离';
  return report;
}
