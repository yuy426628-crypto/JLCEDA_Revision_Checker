import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readEditorSession } from './editor-session.mjs';

// Each session is opened from disk; neither the source parser nor the checker supplies a net.
async function readTestComponents() {
  const sleep = () => new Promise(done => setTimeout(done, 250));
  let project, board;
  for (let i = 0; i < 120; i++) {
    project = await eda.dmt_Project.getCurrentProjectInfo();
    board = project?.data?.find(item => item.pcb && item.schematic?.page?.length);
    if (board) break;
    await sleep();
  }
  if (!board) throw new Error('未找到原理图和对应 PCB');
  async function open(uuid) {
    await eda.dmt_EditorControl.openDocument(uuid);
    for (let i = 0; i < 120; i++) {
      const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
      if (doc?.uuid === uuid && doc.parentProjectUuid === project.uuid) return;
      await sleep();
    }
    throw new Error('活动文档未就绪');
  }
  const pages = board.schematic.page;
  const addedComponents = [];
  for (const page of pages) {
    await open(page.uuid);
    const sheetParts = await eda.sch_PrimitiveComponent.getAll();
    for (const part of sheetParts.filter(p => p.getState_Designator() === 'R301')) {
      addedComponents.push({ id: part.getState_PrimitiveId(), value: part.getState_OtherProperty()?.Value,
        ...(pages.length > 1 ? { page: page.name } : {}) });
    }
  }
  const file = await eda.sch_ManufactureData.getNetlistFile('cross-readback', 'Protel2');
  const netlist = await file.text();
  if (!netlist.startsWith('PROTEL NETLIST 2.0')) throw new Error('原理图网表格式错误');
  const pins = [], addedPins = [];
  let net = '', inPart = false;
  const lines = netlist.replaceAll('\r', '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '[') inPart = true;
    if (line === ']') inPart = false;
    if (inPart) continue;
    if (line === '(') net = lines[++i].trim();
    else if (line === ')') net = '';
    else if (net && /^R7-[12]\s/.test(line)) pins.push({ number: line[3], net, exportLine: line });
    else if (net && /^R301-[12]\s/.test(line)) addedPins.push({ number: line[5], net, exportLine: line });
  }
  await open(board.pcb.uuid);
  const pcbParts = await eda.pcb_PrimitiveComponent.getAll();
  const instances = pcbParts.filter(c => c.getState_Designator() === 'R7');
  if (instances.length !== 1) throw new Error('PCB 未找到唯一 R7');
  async function readPads(id) {
    const physical = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id);
    return physical.map(p => ({
      number: String(p.getState_PadNumber()), net: p.getState_Net(), padId: p.getState_PrimitiveId()
    }));
  }
  const instanceId = instances[0].getState_PrimitiveId(), pads = await readPads(instanceId);
  const placements = [];
  for (const c of pcbParts.filter(part => part.getState_Designator() === 'R301')) {
    const id = c.getState_PrimitiveId();
    placements.push({ instanceId: id, footprintUuid: c.getState_Footprint()?.uuid,
      x: c.getState_X(), y: c.getState_Y(), pads: await readPads(id) });
  }
  return { client: eda.sys_Environment.getEditorCurrentVersion(),
    ...(pages.length === 1 ? { page: pages[0].name, pageUuid: pages[0].uuid } :
      { pages: pages.map(p => ({ name: p.name, uuid: p.uuid })) }),
    pcb: board.pcb.name, pcbUuid: board.pcb.uuid, instanceId, pins, pads,
    addedPullup: { designator: 'R301', components: addedComponents, pins: addedPins,
      pcbInstances: placements.length, pcbPlacements: placements } };
}

const root = process.argv[2];
if (!root) throw new Error('用法：node scripts/verify-cross-cases.mjs <生成的案例根目录> [--pages]');
const checks = [];
const multi = process.argv[3] === '--pages';
const versions = multi ? ['page-missing', 'page-synced', 'page-wrong']
  .map(id => [id, ['3V3', 'NRST'], ['3V3', 'NRST']]) : [
  ['base', ['3V3', 'NRST'], ['3V3', 'NRST']],
  ['synced', ['NRST', '3V3'], ['NRST', '3V3']],
  ['stale', ['NRST', '3V3'], ['3V3', 'NRST']],
  ['wrong', ['NRST', '3V3'], ['NRST', 'GND']],
  ['missing-part', ['3V3', 'NRST'], ['3V3', 'NRST']],
  ['added-synced', ['3V3', 'NRST'], ['3V3', 'NRST']]
];
for (const [version, expectedPins, expectedPads] of versions) {
  const dir = resolve(root, version, 'rev3-4layer');
  const entry = 'prompt-badge-4layer.eprj3';
  const fingerprint = () => Object.fromEntries([entry, 'sch/Schematic1/P1.esch2',
    ...(multi ? ['sch/Schematic1/P2.esch2'] : []), 'pcb/PCB1.epcb2'].map(
    file => [file, createHash('sha256').update(readFileSync(join(dir, file))).digest('hex')]));
  const hashes = fingerprint();
  const editor = readEditorSession(join(dir, entry), readTestComponents);
  if (JSON.stringify(fingerprint()) !== JSON.stringify(hashes)) throw new Error('重开期间输入内容发生变化 ' + version);
  for (const [kind, expected] of [['pins', expectedPins], ['pads', expectedPads]]) {
    const rows = editor[kind].sort((a,b) => a.number.localeCompare(b.number));
    if (rows.length !== 2 || rows.some((r, i) => r.number !== String(i+1) || r.net !== expected[i])) {
      throw new Error(version + '/' + kind + ' 独立读回与预先规定不符：' + JSON.stringify(rows));
    }
  }
  const added = editor.addedPullup;
  const placed = ['added-synced', 'page-synced', 'page-wrong'].includes(version);
  const expectedAdd = multi || version === 'missing-part' || placed;
  if (multi && (editor.pages?.length !== 2 || added.components[0]?.page !== 'P2')) throw new Error('R301 必须位于第二页');
  if (added.pcbInstances !== Number(placed) || added.components.length !== Number(expectedAdd)) throw new Error('R301 实例数不符合预期');
  if (placed) {
    const [pcbPart] = added.pcbPlacements;
    const assignments = pcbPart.pads.map(pad => pad.number + ':' + pad.net).sort();
    if (pcbPart.footprintUuid !== 'a2cd2b31b9d65ecb' || pcbPart.instanceId === editor.instanceId ||
      pcbPart.x !== 1450 || pcbPart.y !== -1500 || assignments.join(',') !==
        (version === 'page-wrong' ? '1:3V3,2:GND' : '1:3V3,2:NRST')) {
      throw new Error('R301 封装、位置或焊盘归网不符：' + JSON.stringify(pcbPart));
    }
  }
  const addedPins = added.pins.map(p => p.number + ':' + p.net).sort();
  if (JSON.stringify(addedPins) !== JSON.stringify(expectedAdd ? ['1:3V3', '2:NRST'] : []) ||
      (expectedAdd && added.components[0].value !== '10kΩ')) throw new Error('R301 引脚或阻值不符合预期');
  checks.push({ version, index: [version, 'rev3-4layer', entry].join('/'), hashes, editor });
}
for (const file of multi ? ['sch/Schematic1/P1.esch2', 'sch/Schematic1/P2.esch2'] : ['sch/Schematic1/P1.esch2']) {
  const hashes = checks.filter(c => multi || ['added-synced', 'missing-part'].includes(c.version)).map(c => c.hashes[file]);
  if (new Set(hashes).size !== 1) throw new Error('新增 R301 的原理图应逐字节相同');
}
console.log(JSON.stringify({ upstream: 'easyeda/using-easyeda-cli-to-design-pcb-with-ai',
  revision: '84560a02a06ae3804fc7fb548f816f890463e947', sourcePath: 'board/rev3-4layer',
  method: '每个完整工程单独冷开。原理图引脚取自编辑器 Protel2 网表，PCB 焊盘取自编辑器 getAllPinsByPrimitiveId() 和 getState_Net()。' +
    (multi ? '三个版本的 P1、P2 完全相同，仅改变 PCB 上 R301 的放置或焊盘归网。' : '案例受控修改指定实例的转角和焊盘逻辑归网。'), checks
}, null, 2));
