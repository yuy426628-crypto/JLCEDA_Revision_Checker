import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { extractPcb } from '../pcb-extract.mjs';
import { boardPath } from '../pcb-core.mjs';
import { readEditorSession } from './editor-session.mjs';

const [indexPath, revision] = process.argv.slice(2);
if (!indexPath) throw new Error('用法：node scripts/verify-editor-pcb.mjs <工程.eprj3> [来源版本号]');
const index = resolve(indexPath);
const hash = value => createHash('sha256').update(value).digest('hex');

async function readBoard() {
  const delay = () => new Promise(resolve => setTimeout(resolve, 250));
  let project, boards;
  for (let i = 0; i < 120; i++) {
    project = await eda.dmt_Project.getCurrentProjectInfo();
    boards = (project?.data || []).flatMap(item => item.pcb ? [item.pcb] : []);
    if (boards.length) break;
    await delay();
  }
  if (boards.length !== 1) throw new Error('需要一个 PCB');
  await eda.dmt_EditorControl.openDocument(boards[0].uuid);
  let doc;
  for (let i = 0; i < 120; i++) {
    doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    if (doc?.uuid === boards[0].uuid && doc.parentProjectUuid === project.uuid) break;
    await delay();
  }
  if (doc?.uuid !== boards[0].uuid || doc.parentProjectUuid !== project.uuid) throw new Error('PCB 校验失败');
  const parts = [], pads = [], instancesWithoutPadData = [];
  for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
    const id = c.getState_PrimitiveId();
    const designator = c.getState_Designator();
    const device = c.getState_Component()?.uuid;
    parts.push([designator, id, device?.uuid ?? device ?? null, c.getState_Footprint()?.uuid ?? null]);
    const physical = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id);
    if (physical === undefined && c.getState_Pads() === undefined) {
      // 4.1.100 returns undefined in both APIs for pad-free graphics footprints.
      instancesWithoutPadData.push(designator);
      continue;
    }
    if (!Array.isArray(physical)) throw new Error('无法核验 ' + designator + ' 焊盘列表');
    for (const p of physical) {
      pads.push([designator, p.getState_PrimitiveId(), p.getState_PadNumber(), p.getState_Net()]);
    }
  }
  return { version: eda.sys_Environment.getEditorCurrentVersion(), uuid: doc.uuid, parts, pads, instancesWithoutPadData };
}

function compareRecords(label, offline, editor) {
  const signatures = rows => rows.map(row => JSON.stringify(row)).sort();
  const disk = signatures(offline), live = signatures(editor);
  const matches = disk.length === live.length && disk.every((row, i) => row === live[i]);
  if (!matches) {
    const diskSet = new Set(disk), liveSet = new Set(live);
    console.error(label, '磁盘独有', disk.filter(x => !liveSet.has(x)).slice(0, 8),
      '编辑器独有', live.filter(x => !diskSet.has(x)).slice(0, 8));
  }
  return { matches, editorCount: editor.length, offlineCount: offline.length,
    editorSHA256: hash(JSON.stringify(live)), offlineSHA256: hash(JSON.stringify(disk)) };
}

const board = extractPcb(index);
if (board.issues.length) throw new Error(board.issues.join('\n'));
const editor = readEditorSession(index, readBoard);
const components = board.components.map(c => [c.designator, c.primitiveId, c.deviceUuid ?? null, c.footprintUuid]);
const pads = board.components.flatMap(c => c.pads.map(p => [c.designator, c.primitiveId + p.padId, p.number, p.net]));
const componentsCheck = compareRecords('位号、实例、器件、封装 ID', components, editor.parts);
const padsCheck = compareRecords('位号、物理焊盘 ID、编号、逻辑网络', pads, editor.pads);
const padless = new Set(board.components.filter(c => !c.pads.length).map(c => c.designator));
const completeMatch = editor.uuid === board.board.uuid && componentsCheck.matches && padsCheck.matches &&
  editor.instancesWithoutPadData.every(id => padless.has(id));
const file = join(dirname(index), boardPath(JSON.parse(readFileSync(index, 'utf8').replace(/^\uFEFF/, ''))));
console.log(JSON.stringify({
  revision: revision ?? null, indexFilename: basename(index), pcbFile: basename(file),
  pcbFileSHA256: hash(readFileSync(file)), clientVersion: editor.version, boardUuid: editor.uuid,
  method: 'Open an independent headless editor session. Compare every component instance and every physical pad tuple with pcb_PrimitiveComponent.getAll() and getAllPinsByPrimitiveId().',
  completeMatch, components: componentsCheck, physicalPads: padsCheck,
  numberedEndpoints: board.nets.reduce((sum, net) => sum + net.pins.length, 0),
  unassignedPhysicalPads: pads.filter(p => p[3] === '').length,
  namedLogicalNets: board.nets.filter(n => n.name).length, noElectricalPads: board.excluded.length,
  instancesWithoutEditorPadData: editor.instancesWithoutPadData
}, null, 2));
if (!completeMatch) process.exitCode = 1;
