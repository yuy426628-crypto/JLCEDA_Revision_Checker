import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findIndex } from '../extract.mjs';

// Construct independent test projects from our two editor-saved designs.
// Keep the actual symbols, device metadata, page IDs and pin positions.
const examples = fileURLToPath(new URL('../examples/', import.meta.url));
const out = process.argv[2];
if (!out) throw new Error('用法：node scripts/create-multipage-cases.mjs <新目录>');
const destination = resolve(out);
const load = name => {
  const source = findIndex(join(examples, name));
  const index = JSON.parse(readFileSync(source, 'utf8'));
  const [sheet] = Object.values(index.profile.sheets);
  const path = join(dirname(source), 'sch/Schematic1/P1.esch2');
  const lines = readFileSync(path, 'utf8').trimEnd().split(/\r?\n/);
  return { dir: dirname(source), index, sheet, lines };
};
const divider = load('divider/base');
const capacitor = load('capacitor/base');
const changed = load('capacitor/changed');
const head = (type, id, ticket) => JSON.stringify({ type, ticket, id }) + '||';
const newId = key => createHash('sha256').update('DividerFilter/P2/' + key).digest('hex').slice(0, 16);
function parse(line) {
  const split = line.indexOf('||');
  const header = JSON.parse(line.slice(0, split));
  const body = line.slice(split + 2, line.endsWith('|') ? -1 : undefined);
  return { header, data: body ? JSON.parse(body) : null };
}

function addWire(x1, x2, name, ticket) {
  const [group, line, label] = ['wire', 'line', 'net'].map(k => newId(k + x1));
  return [
    head('WIRE', group, ticket) + '{"zIndex":3}|',
    head('LINE', line, ticket + 1) + JSON.stringify({ lineGroup: group,
      startX: x1, startY: 400, endX: x2, endY: 400, yAxisDirection: 'up',
      fillColor: null, fillStyle: null, strokeColor: null, strokeStyle: null, strokeWidth: null }) + '|',
    head('ATTR', label, ticket + 2) + JSON.stringify({ parentId: group, key: 'NET',
      keyVisible: false, valueVisible: true, value: name, x: (x1 + x2) / 2, y: 400,
      rotation: 0, yAxisDirection: 'up' }) + '|'
  ];
}

function outputLabels() {
  // Replace both OUT flag instances with explicit wire labels on page 1.
  // VIN and GND stay as power symbols to test the distinct name scopes.
  const flags = new Set(['3657362b33ba5cf5', 'b44bb4016048b2ac']);
  const wires = new Set(['92461f0b19b02d6b', '1c1801b10f5d8d86']);
  const result = [];
  for (const line of divider.lines) {
    const { header, data } = parse(line);
    if (flags.has(header.id) || flags.has(data?.parentId)) continue;
    if (data?.key === 'NET' && wires.has(data.parentId)) {
      data.value = 'OUT';
      result.push(JSON.stringify(header) + '||' + JSON.stringify(data) + '|');
    } else result.push(line);
  }
  return result;
}

function addFlags(page) {
  // Reuse the actual power symbols and translate their visible annotations
  // with the instance. Every new page primitive gets its own stable ID.
  const definitions = [], instances = [];
  const offsets = new Map([['3657362b33ba5cf5', [-80, -40]], ['f3f0a41f3cd0c523', [-50, 30]]]);
  let doc;
  for (const line of divider.lines) {
    const { header, data } = parse(line);
    if (header.type === 'DOCHEAD') doc = data.uuid;
    if (['cf28f635cb384f7b', 'fed9f0a43d0788d8'].includes(doc)) definitions.push(line);
    const shift = offsets.get(data?.parentId ?? header.id);
    if (!shift) continue;
    if (data.parentId) data.parentId = newId(data.parentId);
    if (Number.isFinite(data.x)) data.x += shift[0];
    if (Number.isFinite(data.y)) data.y += shift[1];
    instances.push(head(header.type, newId(header.id), 610 + instances.length) + JSON.stringify(data) + '|');
  }
  return [...definitions, ...page, ...instances];
}

const firstPage = outputLabels();
const fromSource = relative(divider.dir, destination);
if (!isAbsolute(fromSource) && !fromSource.startsWith('..' + sep)) {
  throw new Error('输出位置不能在分压电路原工程内');
}
mkdirSync(destination);
for (const [id, source, signal, crossPage] of [
  ['base', capacitor, 'OUT', true],
  ['value', changed, 'OUT', true],
  ['miswire', changed, 'VIN', true],
  ['local', capacitor, 'OUT', false],
  ['global', capacitor, 'OUT', false]
]) {
  const dir = join(destination, id);
  const index = structuredClone(divider.index);
  index.name = 'DividerFilter';
  index.content = '分压输出与滤波电容跨页核对';
  index.profile.sheets[source.sheet.uuid] = { ...source.sheet, title: 'P2',
    schematic_uuid: divider.sheet.schematic_uuid, zIndex: 2 };
  index.config.settings.UNIVERSAL.data.netLabelCrossPageConnection = crossPage;
  const secondPage = source.lines.map(line => {
    const { header, data } = parse(line);
    // Each standalone source allocated gge1. Keep IDs unique across the new
    // project so the editor does not silently renumber a component on open.
    if (header.type === 'ATTR' && data?.key === 'Unique ID' && data.value === 'gge1') {
      return JSON.stringify(header) + '||' + JSON.stringify({ ...data, value: 'gge4' }) + '|';
    }
    if (header.type !== 'META' || data?.schematic !== source.sheet.schematic_uuid) return line;
    return JSON.stringify(header) + '||' + JSON.stringify({ ...data, title: 'P2',
      schematic: divider.sheet.schematic_uuid, zIndex: 2 }) + '|';
  });
  // Both schematic pages use y=400. Overlaying their geometry would short C1.
  const flags = id === 'global';
  secondPage.push(...addWire(400, 480, flags ? '' : signal, 600));
  secondPage.push(...addWire(520, 600, flags ? '' : 'GND', 603));
  const sch = join(dir, 'sch/Schematic1');
  mkdirSync(sch, { recursive: true });
  for (const path of ['pcb', 'panel', 'sch/Schematic1/Schematic1.ecfg']) {
    cpSync(join(divider.dir, path), join(dir, path), { recursive: true });
  }
  writeFileSync(join(dir, 'DividerFilter.eprj3'), JSON.stringify(index, null, 2));
  writeFileSync(join(sch, 'P1.esch2'), (flags ? divider.lines : firstPage).join('\n') + '\n');
  writeFileSync(join(sch, 'P2.esch2'), (flags ? addFlags(secondPage) : secondPage).join('\n') + '\n');
}
