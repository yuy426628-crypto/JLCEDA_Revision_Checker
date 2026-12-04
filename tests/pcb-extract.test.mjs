import assert from 'node:assert/strict';
import test from 'node:test';
import { boardPath, extractPcbText } from '../pcb-core.mjs';
import { extractPcb } from '../pcb-extract.mjs';

const index = { profile: { boards: { b: {} }, pcbs: { pcb: { title: 'PCB1', board: 'b' } } } };
const row = (type, id, data, ticket = 1) => JSON.stringify({ type, id, ticket }) + '||' +
  (data === null ? '' : JSON.stringify(data)) + '|';
const map = (number, pad, net, ticket = 1) => row('PAD_NET', JSON.stringify(['PAD_NET', 'part', number, pad]),
  net === null ? null : { padNet: net }, ticket);
function read(...rows) {
  const text = [
    row('DOCHEAD', '', { docType: 'FOOTPRINT', uuid: 'fp' }),
    row('META', 'META', { title: 'test connector' }),
    row('PAD', 'pad1', { num: '1' }), row('PAD', 'pad2', { num: '1' }),
    row('PAD', 'pad3', { num: '2' }), row('PAD', 'mount', { num: '', plated: false, hole: {} }),
    row('DOCHEAD', '', { docType: 'PCB', uuid: 'pcb' }),
    row('META', 'META', { board: 'b' }), row('COMPONENT', 'part', {}),
    row('ATTR', 'a', { parentId: 'part', key: 'Designator', value: 'J1' }),
    row('ATTR', 'b', { parentId: 'part', key: 'Footprint', value: 'fp' }),
    map('1', 'pad1', 'OUT'), map('1', 'pad2', 'OUT'), map('2', 'pad3', ''), ...rows
  ].join('\n');
  return extractPcbText(index, text, 'fixture.eprj3');
}

test('同号同网保留物理焊盘，空网独立，机械安装孔明确标记', () => {
  const board = read();
  assert.deepEqual(board.issues, []);
  assert.equal(board.components[0].pads.length, 4);
  assert.equal(board.components[0].pads.at(-1).mechanical, true);
  assert.deepEqual(board.nets, [{ name: '', pins: ['J1.2'] }, { name: 'OUT', pins: ['J1.1'] }]);
});

test('冲突分网、缺失映射及不明焊盘记录报告证据缺口', () => {
  assert.match(read(map('1', 'pad2', 'GND', 2)).issues.join(' '), /同号焊盘/);
  assert.match(read(map('1', 'pad1', null, 2)).issues.join(' '), /缺少编号或明确/);
  assert.match(read(map('2', 'unknown', '')).issues.join(' '), /无法核对/);
  assert.match(read(row('PAD_OVERRIDE', 'custom', {})).issues.join(' '), /未支持/);
});

test('多板拒绝自动选择，空白真实 PCB 返回未放置元件', () => {
  const many = structuredClone(index);
  many.profile.boards.second = {};
  assert.throws(() => boardPath(many), /一个板/);
  assert.match(extractPcb('examples/R1/A').issues.join(' '), /没有已放置/);
});
