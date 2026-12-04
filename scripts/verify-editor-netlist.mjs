import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { extractProject } from '../extract.mjs';

// Run against a local .eprj3 with the JLCEDA Pro desktop client already open.
// The third-party source and the editor's export remain outside the report.
const [indexPath, revision] = process.argv.slice(2);
if (!indexPath) throw new Error('用法：node scripts/verify-editor-netlist.mjs <工程.eprj3> [来源版本号]');
const index = resolve(indexPath);
const hash = data => createHash('sha256').update(data).digest('hex');
const digest = data => hash(JSON.stringify(data));

function cli(args) {
  const proc = spawnSync('lceda-pro.exe', args, {
    encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: 160000
  });
  if (proc.error) throw proc.error;
  if (proc.status !== 0) throw new Error(`CLI ${args[0]} 退出码 ${proc.status}：${proc.stderr || proc.stdout.slice(0, 800)}`);
  const response = JSON.parse(proc.stdout);
  if (response.ok !== true) throw new Error(JSON.stringify(response.error));
  return response.value;
}

// Executed inside the editor. Reads a fresh, explicitly path-bound session.
async function readEditor() {
  const sleep = () => new Promise(resolve => setTimeout(resolve, 250));
  let project, pages;
  for (let i = 0; i < 120; i++) {
    project = await eda.dmt_Project.getCurrentProjectInfo();
    pages = (project?.data || []).flatMap(b => b.schematic?.page || []);
    if (pages.length) break;
    await sleep();
  }
  if (pages.length !== 1) throw new Error('需要一个原理图页');
  await eda.dmt_EditorControl.openDocument(pages[0].uuid);
  let doc;
  for (let i = 0; i < 120; i++) {
    doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    if (doc?.uuid === pages[0].uuid && doc.parentProjectUuid === project.uuid) break;
    await sleep();
  }
  if (doc?.uuid !== pages[0].uuid || doc.parentProjectUuid !== project.uuid) throw new Error('图页校验失败');
  const inventory = [];
  for (const c of await eda.sch_PrimitiveComponent.getAll()) {
    const id = c.getState_Designator();
    if (!id) continue;
    const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId());
    inventory.push({ designator: id, pins: pins.map(p => p.getState_PinNumber()) });
  }
  const file = await eda.sch_ManufactureData.getNetlistFile('independent-verification', 'Protel2');
  return { version: eda.sys_Environment.getEditorCurrentVersion(), page: pages[0].name,
    inventory, netlist: await file.text() };
}

function readIndependentExport() {
  const previous = cli(['session', 'list']).map(s => s.sessionId);
  const created = cli(['open', '--path', index, '--headless', 'true']);
  const session = created.sessionId;
  if (!session || previous.includes(session) || created.headless !== true) throw new Error('未取得新的独立后台会话');
  try {
    const info = cli(['session', 'list']).find(s => s.sessionId === session);
    if (!info?.path || resolve(info.path) !== index) throw new Error('实际工程路径不匹配');
    return cli(['invoke', '--session', session, '--ext-uuid', 'eda', '--timeout', '150000',
      '--code', 'return await (' + readEditor.toString() + ')();']);
  } finally {
    cli(['session', 'close', '--session', session, '--destroy']);
  }
}

function parseNets(text, endpointMap) {
  if (!text.startsWith('PROTEL NETLIST 2.0')) throw new Error('导出内容不是 PROTEL NETLIST 2.0');
  const nets = [], listed = new Set();
  const lines = text.replaceAll('\r', '').split('\n');
  let inComponent = false;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '[') inComponent = true;
    if (lines[i] === ']') inComponent = false;
    if (inComponent || lines[i] !== '(') continue;
    const name = lines[++i].trim(), pins = [];
    while (++i < lines.length && lines[i] !== ')') {
      const token = lines[i].trim().split(/\s+/, 1)[0];
      const pin = endpointMap.get(token);
      if (!pin || listed.has(pin)) throw new Error('网表中出现未知或重复端点：' + token);
      listed.add(pin);
      pins.push(pin);
    }
    if (i === lines.length || !pins.length) throw new Error('网表网络段不完整');
    nets.push({ name, pins: pins.sort() });
  }
  return { nets, listed };
}

const offline = extractProject(index);
if (offline.issues.length) throw new Error(offline.issues.join('\n'));
const editor = readIndependentExport();
const endpointMap = new Map();
for (const part of editor.inventory) {
  for (const number of part.pins) {
    const key = part.designator + '-' + number;
    if (!number || endpointMap.has(key)) throw new Error('缺失或重复的编辑器引脚号：' + key);
    endpointMap.set(key, part.designator + '.' + number);
  }
}
const { nets: exported, listed } = parseNets(editor.netlist, endpointMap);
const isolated = [...endpointMap.values()].filter(pin => !listed.has(pin));
// PROTEL omits disconnected pins. They still participate in the inventory and
// must appear as singletons in the offline partition.
const editorGroups = [...exported, ...isolated.map(pin => ({ name: '', pins: [pin] }))];
const signatures = nets => nets.map(n => JSON.stringify([...n.pins].sort())).sort();
const editorSignatures = signatures(editorGroups), offlineSignatures = signatures(offline.nets);
const edParts = editor.inventory.map(c => c.designator).sort();
const offParts = offline.components.map(c => c.designator).sort();
const edPins = [...endpointMap.values()].sort(), offPins = offline.components.flatMap(c => c.pins).sort();
const editorNames = new Map(editorGroups.map(n => [JSON.stringify(n.pins), n.name]));
const namedMismatches = offline.nets.filter(n => n.name && editorNames.get(JSON.stringify([...n.pins].sort())) !== n.name);
const differences = {};
for (const [key, a, b] of [['components', edParts, offParts], ['pins', edPins, offPins],
  ['endpointGroups', editorSignatures, offlineSignatures]]) {
  const left = new Set(a), right = new Set(b);
  differences[key] = { editorOnly: a.filter(x => !right.has(x)), offlineOnly: b.filter(x => !left.has(x)) };
}
const same = Object.values(differences).every(v => !v.editorOnly.length && !v.offlineOnly.length) && !namedMismatches.length;
const metadata = JSON.parse(readFileSync(index, 'utf8').replace(/^\uFEFF/, ''));
const [sheet] = Object.values(metadata.profile.sheets);
const sheetPath = join(dirname(index), 'sch', metadata.profile.schematics[sheet.schematic_uuid].name, sheet.title + '.esch2');
const report = {
  indexFilename: basename(index), indexSHA256: hash(readFileSync(index)),
  sheetSHA256: hash(readFileSync(sheetPath)), revision: revision || null,
  clientVersion: editor.version, page: editor.page, completeMatch: same,
  method: 'Editor component/pin API and Protel2 export vs offline .esch2 extraction. Pin numbers absent from Protel2 are included as singleton groups.',
  rawNetlistSHA256: hash(editor.netlist), exportedGroups: exported.length, exportedPins: listed.size,
  pinsAbsentFromExport: isolated.length, explicitNamesChecked: offline.nets.filter(n => n.name).length,
  explicitNameDifferences: namedMismatches.length,
  checks: Object.fromEntries([['components', edParts, offParts], ['pins', edPins, offPins],
    ['endpointGroups', editorSignatures, offlineSignatures]].map(([key, a, b]) => [key, {
      editorCount: a.length, offlineCount: b.length, editorSHA256: digest(a), offlineSHA256: digest(b),
      editorOnly: differences[key].editorOnly.length, offlineOnly: differences[key].offlineOnly.length
    }]))
};
console.log(JSON.stringify(report, null, 2));
if (!same) {
  console.error(JSON.stringify({ differences, namedMismatches }, null, 2));
  process.exitCode = 1;
}
