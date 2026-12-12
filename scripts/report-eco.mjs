import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const [caseRoot, outDir] = process.argv.slice(2);
if (!caseRoot || !outDir) throw new Error('用法：node scripts/report-eco.mjs <案例目录> <报告目录>');
const oracle = JSON.parse(readFileSync(join(root, 'evidence/cross-domain/readbacks.json'), 'utf8'));
const independent = name => JSON.parse(readFileSync(join(root, 'evidence/cross-domain', name + '.json'), 'utf8'));
const multiple = independent('multi-readbacks');
const get = id => [...oracle.checks, ...multiple.checks].find(c => c.version === id);
const base = get('base');
const digest = text => createHash('sha256').update(text).digest('hex');
function verifyInputs(target, report) {
  // Git may give the external fixture CRLF or LF on checkout. No other
  // substitutions are permitted when matching the desktop readback.
  for (const [file, expected] of Object.entries(target.hashes)) {
    const content = readFileSync(join(caseRoot, dirname(target.index), file), 'utf8');
    const lf = content.replaceAll('\r\n', '\n');
    assert.ok([content, lf, lf.replaceAll('\n', '\r\n')].some(v => digest(v) === expected),
      '复建文件与编辑器读回时不同：' + file);
  }
  const netlist = independent('page-synced-netlist');
  const pcb = independent(target.version + '-pcb');
  assert.ok(netlist.completeMatch && pcb.completeMatch);
  assert.equal(netlist.indexSHA256, target.hashes['prompt-badge-4layer.eprj3']);
  for (const page of netlist.pages) assert.equal(page.sha256, target.hashes['sch/Schematic1/' + page.name + '.esch2']);
  assert.equal(pcb.pcbFileSHA256, target.hashes['pcb/PCB1.epcb2']);
  assert.equal(netlist.checks.components.editorCount, report.after.components.length);
  const netSigs = report.after.nets.map(g => JSON.stringify([...g.pins].sort())).sort();
  assert.equal(digest(JSON.stringify(netSigs)), netlist.checks.endpointGroups.editorSHA256);
  assert.deepEqual(report.crossPage.after.pages, ['P1', 'P2']);
  for (const [net, pin] of [['3V3', 'R301.1'], ['NRST', 'R301.2']]) {
    const signal = report.crossPage.signals.find(s => s.name === net);
    assert.equal(signal.after.connected, true);
    assert.deepEqual(signal.after.rows.find(r => r.page === 'P2').pins, [pin]);
  }
}
const selection = [
  ['page-missing', '跨页漏放 · P2 新增 R301，PCB 未放置', 1],
  ['page-wrong', '跨页错网 · P2 接 NRST，PCB 却接到 GND', 1],
  ['page-synced', '跨页已同步 · 上拉电阻两脚均正确', 0],
  ['missing-part', '漏放器件 · 新增复位上拉 R301', 1],
  ['added-synced', '新增上拉已同步 · 两个 R301 焊盘均已分配', 0],
  ['wrong', '焊盘错网 · R7.2 误接 GND', 1],
  ['stale', '漏同步 · 两个焊盘仍在旧网', 1],
  ['synced', '完整同步 · 两个焊盘均已更新', 0]
];
const manifest = [];
mkdirSync(outDir, { recursive: true });
for (const [id, title, exitCode] of selection) {
  const target = get(id);
  const multi = id.startsWith('page-');
  const addition = multi || id === 'missing-part' || id === 'added-synced';
  const goal = join(root, 'goals', addition ? 'r301-pullup.json' : 'r7-swap.json');
  const child = spawnSync(process.execPath, [join(root, 'check.mjs'), '--pcb', '--json',
    base.index, target.index, goal], { cwd: resolve(caseRoot), encoding: 'utf8', maxBuffer: 4 * 1024 ** 2 });
  if (child.error) throw child.error;
  const report = JSON.parse(child.stdout);
  assert.equal(child.status, exitCode, JSON.stringify(report.issues));
  assert.equal(report.schematic.verdict, '符合');
  assert.equal(report.pcb.coverage.after.comparableEndpoints, target.editor.addedPullup.pcbInstances ? 719 : 717);
  if (multi) verifyInputs(target, report);
  for (const [side, check] of [['before', base], ['after', target]]) {
    const part = addition ? 'R301' : 'R7';
    const readings = addition ? check.editor.addedPullup : check.editor;
    for (const pin of readings.pins) {
      const evidence = report.endpoints.find(row => row.pin === part + '.' + pin.number)[side];
      assert.equal(evidence.schematicNet, pin.net);
      if (addition) {
        if (readings.pcbInstances === 0) assert.equal(evidence.pads, undefined);
        else {
          assert.equal(readings.pcbInstances, 1);
          assert.deepEqual(evidence.pads.map(p => p.net), readings.pcbPlacements[0].pads
            .filter(p => p.number === pin.number).map(p => p.net));
        }
      } else {
        assert.deepEqual(evidence.pads.map(p => p.net), readings.pads
          .filter(p => p.number === pin.number).map(p => p.net));
      }
    }
    if (addition) assert.deepEqual(report[side].components.filter(p => p.designator === 'R301').map(p => p.value),
      readings.components.map(p => p.value));
  }
  // Keep only source references and the relevant endpoints in the public case.
  // Full inventories remain available from the ordinary --json CLI command.
  for (const [side, check] of [['before', base], ['after', target]]) report[side] = { project: check.index };
  report.editorEvidence = multi ? '../cross-domain/multi-readbacks.json' : '../cross-domain/readbacks.json';
  writeFileSync(join(outDir, id + '.json'), JSON.stringify(report, null, 2) + '\n');
  manifest.push({ title, report: './evidence/eco/' + id + '.json' });
  console.log(id, report.verdict, '与编辑器独立读数一致');
}
writeFileSync(join(outDir, 'cases.json'), JSON.stringify(manifest, null, 2) + '\n');
