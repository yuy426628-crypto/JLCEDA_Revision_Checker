import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

// Generate controlled deltas on complete temporary copies of the pinned public board.
const [sourceArg, outputArg] = process.argv.slice(2);
if (!sourceArg || !outputArg) throw new Error('用法：node scripts/create-cross-cases.mjs <原版 rev3-4layer 目录> <新目录>');
const source = realpathSync(sourceArg);
const output = resolve(outputArg);
const relation = relative(source, output);
if (existsSync(output) || (!isAbsolute(relation) && relation !== '..' && !relation.startsWith('..' + sep))) {
  throw new Error('请给出源工程之外尚不存在的目标目录。');
}
const schematic = 'sch/Schematic1/P1.esch2', pcb = 'pcb/PCB1.epcb2';
const fingerprints = {
  'prompt-badge-4layer.eprj3': 'eba66527fe7da35f4ed1c98c41ff2b30c3366ef10e3890b9925cd1e041615cb3',
  [schematic]: '0c718e85bf852c3bbc1a85151d45428a8e1d5aeb25afb103c7c3e02baaf72d62',
  'sch/Schematic1/Schematic1.ecfg': '8c368a1c5d5e299d6002368ae8c33f7dd6f5db066a7a97331b17e41029152b13',
  [pcb]: '0536f385f9fd4093fc865629a34dd69347afbb7f13863bf1e8d77bb8db64d7e0',
  'panel/Panel1.epan2': 'f92103c51948700b235ffbeaa6ade9ad94c019cb0a7483291b55acb31bc70a88'
};
for (const [file, expected] of Object.entries(fingerprints)) {
  const data = readFileSync(join(source, file), 'utf8').replaceAll('\r\n', '\n');
  if (createHash('sha256').update(data).digest('hex') !== expected) throw new Error('输入不符固定版本：' + file);
}
function replaceRecord(text, header, before, after) {
  const matches = text.split(/\r?\n/).filter(line => line.startsWith(header));
  if (matches.length !== 1 || matches[0].split(before).length !== 2) {
    throw new Error('目标记录或旧字段不唯一：' + header);
  }
  return text.replace(matches[0], matches[0].replace(before, after));
}
const originalSheet = readFileSync(join(source, schematic), 'utf8');
const rotated = replaceRecord(originalSheet, '{"type":"COMPONENT","ticket":68652,"id":"32b149b6d21539a7"}||', '"rotation":270,', '"rotation":90,');
const originalBoard = readFileSync(join(source, pcb), 'utf8');
function assigned(board, ticket, number, physical, from, to) {
  const id = JSON.stringify(['PAD_NET', 'b12caa5360071c1d', number, physical]);
  const header = JSON.stringify({ type: 'PAD_NET', ticket, id }) + '||';
  return replaceRecord(board, header, '"padNet":"' + from + '"', '"padNet":"' + to + '"');
}
const firstPad = assigned(originalBoard, 133382, '1', 'e13', '3V3', 'NRST');
const synchronized = assigned(firstPad, 133381, '2', 'e12', 'NRST', '3V3');
const wrong = assigned(firstPad, 133381, '2', 'e12', 'NRST', 'GND');

// Copy the pinned R7 instance into a parallel pull-up with its own designator
// and UID. Extend the two existing wire groups to the new pins at x=70.
function addPullup(sheet) {
  const template = '32b149b6d21539a7';
  const recordId = label => createHash('sha256').update('cross-R301:' + label).digest('hex').slice(0, 16);
  const component = recordId('component');
  const records = [];
  let ticket = 112421;
  function append(type, id, data) {
    if (sheet.includes(id)) throw new Error('新图元标识已被原图占用：' + id);
    records.push(JSON.stringify({ type, ticket: ticket++, id }) + '||' + JSON.stringify(data) + '|');
  }
  const originalLines = sheet.split(/\r?\n/);
  for (const line of originalLines.filter(line => line.includes(template))) {
    const [head, body] = line.slice(0,-1).split('||');
    if (!body) continue;
    const h = JSON.parse(head), d = JSON.parse(body);
    if (h.type === 'COMPONENT' && h.id === template) {
      append('COMPONENT', component, { ...d, x: 70 });
    } else if (h.type === 'ATTR' && d.parentId === template) {
      d.parentId = component;
      if (typeof d.x === 'number') d.x -= 40;
      if (d.key === 'Designator') d.value = 'R301';
      if (d.key === 'Unique ID') d.value = 'cross-R301';
      append('ATTR', recordId(h.id), d);
    }
  }
  for (const [y, group] of [[620, '526e88cad108a8f7'], [660, 'f4639f291c8f40ac']]) {
    const segment = originalLines.find(line => line.startsWith('{"type":"LINE"') && line.includes('"lineGroup":"' + group + '"'));
    if (!segment) throw new Error('缺少 R7 既有线段');
    const d = JSON.parse(segment.split('||')[1].slice(0,-1));
    append('LINE', recordId(group), { ...d, startX: 110, startY: y, endX: 70, endY: y });
  }
  const newline = sheet.includes('\r\n') ? '\r\n' : '\n';
  return sheet.trimEnd() + newline + records.join(newline) + newline;
}
const addedPullup = addPullup(originalSheet);
function placePullup(board) {
  const template = 'b12caa5360071c1d';
  const instanceId = createHash('sha256').update('cross-R301:pcb').digest('hex').slice(0,16);
  if (board.includes(instanceId)) throw new Error('R301 PCB 图元 ID 已占用');
  let ticket = 149893;
  const records = board.split(/\r?\n/).filter(line => line.includes(template)).map(line => {
    // Keep the footprint's local pad identifiers (e12/e13), replacing only the
    // instance prefix, including embedded pinSwapInfo keys and PAD_NET ids.
    const [header, body] = line.replaceAll(template, instanceId).slice(0,-1).split('||');
    const h = JSON.parse(header), d = JSON.parse(body);
    h.ticket = ticket++;
    if (h.type === 'COMPONENT') {
      d.x -= 140;
      d.attrs['Unique ID'] = 'cross-R301';
      d.attrs['Channel ID'] = '';
    } else if (h.type === 'ATTR' && d.key === 'Designator') {
      d.value = 'R301';
      d.x -= 140;
    }
    return JSON.stringify(h) + '||' + JSON.stringify(d) + '|';
  });
  if (records.length !== 6) throw new Error('R7 PCB 模板应包含实例、两个焊盘赋网和三个属性');
  const newline = board.includes('\r\n') ? '\r\n' : '\n';
  return board.trimEnd() + newline + records.join(newline) + newline;
}
const addedBoard = placePullup(originalBoard);
mkdirSync(output);
for (const [name, sheet, board] of [
  ['base', originalSheet, originalBoard], ['synced', rotated, synchronized],
  ['stale', rotated, originalBoard], ['wrong', rotated, wrong], ['missing-part', addedPullup, originalBoard],
  ['added-synced', addedPullup, addedBoard]
]) {
  const destination = join(output, name, 'rev3-4layer');
  cpSync(source, destination, { recursive: true, errorOnExist: true, force: false });
  if (sheet !== originalSheet) writeFileSync(join(destination, schematic), sheet);
  if (board !== originalBoard) writeFileSync(join(destination, pcb), board);
  console.log(name + '\t' + join(destination, 'prompt-badge-4layer.eprj3'));
}
