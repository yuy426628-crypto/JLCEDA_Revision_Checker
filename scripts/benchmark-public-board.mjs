import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

// This is a controlled-change benchmark. Ground truth is specified below
// before invoking the CLI. No upstream source files are placed in this repo.
const cli = fileURLToPath(new URL('../check.mjs', import.meta.url));
const verifier = fileURLToPath(new URL('./verify-editor-netlist.mjs', import.meta.url));
const sheet = 'sch/Schematic1/P1.esch2';
const projectIndex = 'prompt-badge-4layer.eprj3';
const commit = '84560a02a06ae3804fc7fb548f816f890463e947';
const projectPath = 'board/rev3-4layer';
const files = {
  [projectIndex]: 'eba66527fe7da35f4ed1c98c41ff2b30c3366ef10e3890b9925cd1e041615cb3',
  [sheet]: '0c718e85bf852c3bbc1a85151d45428a8e1d5aeb25afb103c7c3e02baaf72d62',
  'sch/Schematic1/Schematic1.ecfg': '8c368a1c5d5e299d6002368ae8c33f7dd6f5db066a7a97331b17e41029152b13',
  'panel/Panel1.epan2': 'f92103c51948700b235ffbeaa6ade9ad94c019cb0a7483291b55acb31bc70a88',
  'pcb/PCB1.epcb2': '0536f385f9fd4093fc865629a34dd69347afbb7f13863bf1e8d77bb8db64d7e0'
};
const targets = {
  R7: { id: 'e2ed05cbfbbb7499', parent: '32b149b6d21539a7', original: '10kΩ' },
  C10: { id: 'e045589c0fd2c68d', parent: '560a0c7258d54a93', original: '100nF' }
};
const resistor = { designator: 'R7', field: 'Value', from: '10 kΩ', to: '22 kΩ' };
const capacitor = { designator: 'C10', field: 'Value', from: '0.1 µF', to: '220 nF' };
const openCircuit = {
  designator: 'R7', primitiveId: targets.R7.parent, from: [110, 640], to: [-4000, -4000],
  disconnected: [
    { pin: 'R7.1', formerNet: '3V3', formerPeer: 'C10.1' },
    { pin: 'R7.2', formerNet: 'NRST', formerPeer: 'U1.7' }
  ]
};
const ok = '符合';
const offTarget = '偏离';
const insufficient = '证据不足';
const cases = [
  { id: 'unchanged', edits: {}, changes: [], verdict: ok },
  { id: 'resistor-only', edits: { R7: '22kΩ' }, changes: [resistor], verdict: ok, expected: ['R7'] },
  { id: 'capacitor-equivalent-target', edits: { C10: '0.22µF' }, changes: [capacitor],
    verdict: ok, expected: ['C10'] },
  { id: 'two-intended-changes', edits: { R7: '22000Ω', C10: '220nF' }, changes: [resistor, capacitor],
    verdict: ok, expected: ['C10', 'R7'] },
  { id: 'equivalent-notation', edits: { R7: '10000Ω', C10: '0.1μF' }, changes: [], verdict: ok },
  { id: 'missed-resistor', edits: {}, changes: [resistor], verdict: offTarget, missing: ['R7'] },
  { id: 'extra-capacitor', edits: { R7: '22kΩ', C10: '47nF' }, changes: [resistor],
    verdict: offTarget, expected: ['R7'], extra: ['C10'] },
  { id: 'wrong-capacitance', edits: { C10: '47nF' }, changes: [capacitor],
    verdict: offTarget, missing: ['C10'], extra: ['C10'] },
  { id: 'wrong-baseline', edits: { R7: '22kΩ' }, changes: [{ ...resistor, from: '4.7kΩ' }],
    verdict: offTarget, missing: ['R7'], extra: ['R7'] },
  { id: 'unclear-capacitance', edits: { R7: '22kΩ', C10: '104' }, changes: [resistor, capacitor],
    verdict: insufficient, expected: ['R7'], issues: ['C10'] },
  { id: 'unclear-resistance', edits: { R7: '10000' }, changes: [],
    verdict: insufficient, issues: ['R7'] },
  { id: 'r7-open-circuit', edits: {}, move: openCircuit, changes: [], verdict: offTarget,
    extra: ['R7.1', 'R7.2', 'C10.1', 'U1.7'] }
];

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function verifyInputs(source) {
  const hashes = {};
  for (const [name, pinned] of Object.entries(files)) {
    const data = readFileSync(join(source, name));
    // Git may convert line endings in a Windows checkout.
    if (sha256(data.toString('utf8').replaceAll('\r\n', '\n')) !== pinned) {
      throw new Error(`输入文件与固定上游版本不符：${name}`);
    }
    hashes[name] = sha256(data);
  }
  return hashes;
}

function findAttributes(original) {
  const lines = original.split(/\r?\n/);
  const attrs = {};
  for (const [ref, target] of Object.entries(targets)) {
    const identifiers = lines.filter(line => line.includes(`"id":"${target.id}"`));
    const owners = lines.filter(line => line.includes(`"parentId":"${target.parent}"`) &&
      line.includes('"key":"Designator"'));
    if (identifiers.length !== 1 || owners.length !== 1) throw new Error(`${ref} 的实例属性不唯一。`);
    const parse = line => {
      const i = line.indexOf('||');
      return [JSON.parse(line.slice(0, i)), JSON.parse(line.slice(i + 2, -1))];
    };
    const [head, body] = parse(identifiers[0]);
    const [ownerHead, owner] = parse(owners[0]);
    if (head.type !== 'ATTR' || body.key !== 'Value' || body.value !== target.original ||
        body.parentId !== target.parent || ownerHead.type !== 'ATTR' || owner.value !== ref) {
      throw new Error(`${ref} 的位号、属性归属或原始值与预期不符。`);
    }
    attrs[ref] = identifiers[0];
  }
  return attrs;
}

function moveResistor(original, move) {
  const [line] = original.split(/\r?\n/).filter(record => record.includes(`"id":"${move.primitiveId}"`));
  if (!line || !line.startsWith('{"type":"COMPONENT"') || original.indexOf(line) !== original.lastIndexOf(line)) {
    throw new Error('R7 的元件实例不唯一。');
  }
  const coordinates = ([x, y]) => `"x":${x},"y":${y},`;
  const from = coordinates(move.from);
  if (line.indexOf(from) < 0 || line.indexOf(from) !== line.lastIndexOf(from)) {
    throw new Error('R7 的原始坐标不符。');
  }
  return original.replace(line, () => line.replace(from, coordinates(move.to)));
}

function groupsDigest(groups) {
  const sorted = groups.map(pins => JSON.stringify([...pins].sort())).sort();
  return sha256(JSON.stringify(sorted));
}

function measureTopology(report, spec, failures) {
  const disconnected = spec.move?.disconnected ?? [];
  const splitPins = new Set(disconnected.map(({ pin }) => pin));
  const before = report.before.nets;
  const after = report.after.nets;
  const checks = [];
  for (const { pin, formerNet, formerPeer } of disconnected) {
    const origin = before.find(group => group.pins.includes(pin));
    const changed = after.find(group => group.pins.includes(pin));
    const passed = origin?.name === formerNet && origin.pins.includes(formerPeer) &&
      changed?.pins.length === 1;
    checks.push({ pin, beforeNet: origin?.name, checkedPeer: formerPeer,
      beforePins: origin?.pins.length, afterPins: changed?.pins, passed });
    if (!passed) failures.push(`topology:${pin}`);
  }
  // Every other pin must keep its original peers, apart from the two removed
  // R7 endpoints. Network labels and ordering do not participate in the digest.
  const predicted = before.map(group => group.pins.filter(pin => !splitPins.has(pin)))
    .filter(group => group.length);
  for (const pin of splitPins) predicted.push([pin]);
  const expectedDigest = groupsDigest(predicted);
  const actualDigest = groupsDigest(after.map(n => n.pins));
  if (expectedDigest !== actualDigest) failures.push('topology:partition');
  return { beforeGroups: before.length, afterGroups: after.length,
    expectedGroupsSha256: expectedDigest, actualGroupsSha256: actualDigest, checks };
}

function score(report, spec, code) {
  const expectedExit = { [ok]: 0, [offTarget]: 1, [insufficient]: 2 }[spec.verdict];
  const failures = [];
  if (code !== expectedExit || report.verdict !== spec.verdict) failures.push('verdict/exitCode');
  for (const group of ['expected', 'missing', 'extra', 'issues']) {
    const refs = spec[group] ?? [];
    const lines = report[group];
    if (!Array.isArray(lines) || lines.length !== refs.length ||
        !refs.every(ref => lines.some(line => new RegExp(`\\b${ref.replaceAll('.', '\\.')}\\b`).test(line)))) failures.push(group);
  }
  return failures;
}

function verifyFault(index, modifiedHash, topology, failures) {
  const child = spawnSync(process.execPath, [verifier, index, commit + '+R7-disconnected'],
    { encoding: 'utf8', windowsHide: true, timeout: 300000 });
  if (child.error) throw child.error;
  if (!child.stdout?.trim()) {
    throw new Error(`故障工程的独立网表核验未生成报告（退出码 ${child.status}）。${child.stderr || ''}`);
  }
  const evidence = JSON.parse(child.stdout);
  if (child.status !== 0 || !evidence.completeMatch || evidence.sheetSHA256 !== modifiedHash ||
      evidence.checks?.endpointGroups?.editorSHA256 !== topology.expectedGroupsSha256) {
    failures.push('editor:independent-netlist');
  }
  return evidence;
}

function run(source, verifyEditor) {
  const originalHashes = verifyInputs(source);
  const original = readFileSync(join(source, sheet), 'utf8');
  const attributes = findAttributes(original);
  const tempRoot = realpathSync(tmpdir());
  const scratch = mkdtempSync(join(tempRoot, 'jlceda-benchmark-'));
  const casesRun = [];
  try {
    // Only the original is read. All writes go to a fresh temporary project.
    const copied = join(scratch, 'after', basename(source));
    for (const name of Object.keys(files)) {
      mkdirSync(dirname(join(copied, name)), { recursive: true });
      copyFileSync(join(source, name), join(copied, name));
    }
    for (const spec of cases) {
      let modified = spec.move ? moveResistor(original, spec.move) : original;
      for (const [ref, rawValue] of Object.entries(spec.edits)) {
        const attr = attributes[ref];
        const from = '"value":' + JSON.stringify(targets[ref].original);
        if (!attr.includes(from)) throw new Error(`未找到 ${ref} 的原始序列化值。`);
        modified = modified.replace(attr, () => attr.replace(from, '"value":' + JSON.stringify(rawValue)));
      }
      writeFileSync(join(copied, sheet), modified);
      writeFileSync(join(scratch, 'goal.json'), JSON.stringify({ changes: spec.changes }));
      const t0 = performance.now();
      const child = spawnSync(process.execPath, [cli, '--json', join(source, projectIndex),
        join(copied, projectIndex), 'goal.json'], { cwd: scratch, encoding: 'utf8', timeout: 120000 });
      const elapsedMs = Math.round(performance.now() - t0);
      if (child.error) throw child.error;
      if (child.signal || child.status === null) throw new Error(`CLI 中断：${spec.id}`);
      let report;
      try {
        report = JSON.parse(child.stdout);
      } catch {
        throw new Error(`CLI 未产生 JSON：${spec.id}（退出码 ${child.status}）`);
      }
      const actual = Object.fromEntries(['verdict', 'expected', 'missing', 'extra', 'issues']
        .map(key => [key, report[key]]));
      const failedChecks = score(actual, spec, child.status);
      const topology = measureTopology(report, spec, failedChecks);
      const afterSheetSha256 = sha256(modified);
      const editor = verifyEditor && spec.move ?
        verifyFault(join(copied, projectIndex), afterSheetSha256, topology, failedChecks) : null;
      casesRun.push({ id: spec.id, edits: spec.edits, goal: { changes: spec.changes },
        ...(spec.move ? { move: spec.move } : {}),
        required: { verdict: spec.verdict, expected: spec.expected ?? [], missing: spec.missing ?? [],
          extra: spec.extra ?? [], issues: spec.issues ?? [] }, actual, exitCode: child.status,
        elapsedMs, afterSheetSha256, topology, ...(editor ? { editor } : {}), failedChecks });
    }
  } finally {
    const cleanupTarget = realpathSync(scratch);
    if (cleanupTarget !== scratch || dirname(cleanupTarget) !== tempRoot ||
        !basename(cleanupTarget).startsWith('jlceda-benchmark-')) {
      throw new Error('临时目录位置变更，已停止清理。');
    }
    rmSync(cleanupTarget, { recursive: true, maxRetries: 5, retryDelay: 200 });
  }
  const verified = verifyInputs(source);
  if (JSON.stringify(verified) !== JSON.stringify(originalHashes)) throw new Error('上游输入校验失败。');
  return {
    upstream: { url: 'https://github.com/easyeda/using-easyeda-cli-to-design-pcb-with-ai',
      commit, projectPath, sheetPath: sheet, sheetSha256: originalHashes[sheet] },
    scope: '同一公开工程的受控改版，非独立盲测。11 例核验 R7、C10 的实例 Value；第 12 例将 R7 移离导线，人为注入双引脚断路。每例核对完整端点分组的预期变化及判定耗时；本脚本本身不独立证明基线拓扑正确性。',
    timing: { unit: 'ms', protocol: '每个案例单次启动新的 Node CLI 进程，包括工程读取、比较、JSON 输出及进程开销',
      node: process.version, platform: process.platform, arch: process.arch },
    unchangedInputFiles: Object.keys(originalHashes).length,
    total: casesRun.length, passed: casesRun.filter(c => !c.failedChecks.length).length, cases: casesRun
  };
}

const args = process.argv.slice(2);
const verifyEditor = args[0] === '--verify-editor-fault';
if (verifyEditor) args.shift();
if (args.length !== 1 || args[0].startsWith('--')) {
  console.error('用法：node scripts/benchmark-public-board.mjs [--verify-editor-fault] <固定版本的 board/rev3-4layer 目录>');
  process.exitCode = 2;
} else {
  try {
    const result = run(resolve(args[0]), verifyEditor);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.passed === result.total ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
