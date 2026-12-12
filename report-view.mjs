import { scopeText, signalState } from './report.mjs';

const el = id => document.getElementById(id);

export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function signalPanel(cross, query, report) {
  const panel = element('section', undefined, 'signals');
  panel.append(element('h3', '跨页网络'));
  const scope = element('div', undefined, 'scope');
  scope.append(element('span', '改前　' + scopeText(cross.before)), element('span', '改后　' + scopeText(cross.after)));
  panel.append(scope);
  let count = 0;
  for (const signal of cross.signals) {
    const searchable = [signal.name, ...[signal.before, signal.after].flatMap(side =>
      [signalState(side), ...side.rows.flatMap(row => [row.page, row.network, ...row.pins])])];
    if (!searchable.some(s => s.toLocaleLowerCase().includes(query))) continue;
    const item = element('details', undefined, 'signal');
    item.open = Boolean(query) || count < 2;
    const head = element('summary', signal.name);
    head.append(element('span', signal.changed ? '有变化' : '保持一致', 'tag'));
    item.append(head);
    const comparison = element('div', undefined, 'comparison');
    for (const [label, side] of [['改前', signal.before], ['改后', signal.after]]) {
      const column = element('div', undefined, 'signal-side');
      column.append(element('strong', label + ' · ' + signalState(side)));
      for (const row of side.rows) {
        const box = element('div', undefined, 'pin-group');
        box.append(element('b', row.network === signal.name ? row.page : row.network));
        const pins = element('div', undefined, 'pins');
        const all = [...row.pins].sort((a, b) => Number(b.toLowerCase().includes(query)) - Number(a.toLowerCase().includes(query)));
        const appendPins = items => {
          for (const pin of items) {
            const chip = element('button', pin, 'pin');
            chip.type = 'button';
            chip.title = '查找 ' + pin + ' 的证据';
            if (query && pin.toLocaleLowerCase().includes(query)) chip.classList.add('match');
            chip.addEventListener('click', () => {
              el('filter').value = pin;
              el('filter').focus();
              renderSections(report);
            });
            pins.append(chip);
          }
        };
        appendPins(all.slice(0, 6));
        if (all.length > 6) {
          const more = element('button', '另 ' + (all.length - 6) + ' 个', 'pin more');
          more.type = 'button';
          more.addEventListener('click', () => { more.remove(); appendPins(all.slice(6)); });
          pins.append(more);
        }
        box.append(pins);
        column.append(box);
      }
      comparison.append(column);
    }
    item.append(comparison);
    panel.append(item);
    count++;
  }
  return count || !query ? panel : null;
}

export function renderSections(report) {
  const query = el('filter').value.trim().toLocaleLowerCase();
  const output = el('sections');
  output.replaceChildren();
  let visible = 0;
  const categories = [
    ['issues', '证据缺口'], ['extra', '额外改动'], ['missing', '未达到的目标'], ['expected', '已达到的目标']
  ];
  if (report.crossPage) {
    const section = signalPanel(report.crossPage, query, report);
    if (section) { output.append(section); visible++; }
  }
  function section(title, data, groups) {
    const panel = element('section');
    let entries = 0;
    if (title) panel.append(element('h3', title));
    for (const [key, label] of groups) {
      const all = data[key] ?? [];
      const filtered = all.filter(text => String(text).toLocaleLowerCase().includes(query));
      if (!filtered.length) continue;
      const details = element('details');
      details.open = Boolean(query) || !['baseline', 'observations', 'resolved'].includes(key);
      const head = element('summary', label);
      head.append(element('span', String(filtered.length), 'count'));
      const list = element('ul');
      for (const line of filtered) list.append(element('li', line));
      details.append(head, list);
      panel.append(details);
      entries += filtered.length;
    }
    if (entries) output.append(panel);
    visible += entries;
  }
  if (report.pcb) {
    // Combined reports expose the original domain reports as well as the
    // top-level verdict. Display each finding only once.
    if (report.schematic) section('原理图改版', report.schematic, categories);
    else section('原理图改版', report, categories.filter(([key]) => key !== 'issues'));
    section('原理图与 PCB 同步', report.pcb, [
      ['issues', '证据缺口'], ['extra', '改后发现的不同步项'], ['matched', '已同步的变更'],
      ['baseline', '基准遗留差异'], ['resolved', '已消除的差异'], ['observations', '比对范围说明']
    ]);
    if (!query && report.pcb.coverage) {
      const { before, after } = report.pcb.coverage;
      output.prepend(element('p', `可比引脚与焊盘：改前 ${before.comparableEndpoints} 个，改后 ${after.comparableEndpoints} 个。`, 'coverage'));
    }
  } else {
    section('', report, categories);
  }
  function formatEndpoint(row) {
    if (!row) return '未提取到该端点';
    const entries = [];
    if ('schematicNet' in row) entries.push(`原理图 ${row.schematicNet || '未命名'} · ${row.schematicLocation || '位置未提供'}`);
    for (const pad of row.pads ?? []) entries.push(`PCB ${pad.net || '无网络'} · ${pad.location || '位置未提供'}`);
    return entries.join('\n') || '未提取到网络记录';
  }
  const traces = (report.endpoints ?? []).map(item => [item.pin, formatEndpoint(item.before), formatEndpoint(item.after)])
    .filter(cells => cells.join(' ').toLocaleLowerCase().includes(query));
  if (traces.length) {
    const details = element('details');
    details.open = true;
    const summary = element('summary', '端点与原始记录位置');
    summary.append(element('span', String(traces.length), 'count'));
    const wrap = element('div', undefined, 'table-wrap');
    const table = element('table');
    const header = table.createTHead().insertRow();
    for (const title of ['端点', '改前', '改后']) {
      const th = element('th', title);
      th.scope = 'col';
      header.append(th);
    }
    const body = table.createTBody();
    for (const cells of traces) {
      const row = body.insertRow();
      for (const [i, text] of cells.entries()) {
        const cell = row.insertCell();
        cell.textContent = text;
        cell.dataset.label = header.cells[i].textContent;
      }
    }
    wrap.append(table);
    details.append(summary, wrap);
    output.prepend(details);
    visible += traces.length;
  }
  if (!visible) output.append(element('p', query ? '没有匹配的证据。' :
    '本次检查没有额外改动、缺少的目标或证据缺口。', 'no-findings'));
}
