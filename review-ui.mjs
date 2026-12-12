import { readBrowserProject } from './browser-project.mjs';
import { reviewProjects } from './review-core.mjs';
import { reportData, markdown, scopeText, signalState, keyFinding } from './report.mjs';
import { publicText, publicLink } from './review-assets.mjs';

const el = id => document.getElementById(id);
const indexUrl = new URL('./evidence/eco/cases.json', document.baseURI);
let current = null, generation = 0;
const samples = new Map();
const verdicts = ['符合', '偏离', '证据不足'];

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function folderName(files) {
  return files?.length ? files[0].webkitRelativePath.split('/')[0] : '';
}

function reset() {
  generation++;
  current = null;
  el('output').hidden = true;
  el('empty').hidden = false;
  el('download').disabled = true;
  el('download-md').disabled = true;
  el('readback').replaceChildren();
  el('run').disabled = false;
  el('run-demo').disabled = false;
  el('show-case').disabled = !samples.has(el('case-picker').value);
  el('form-status').textContent = '';
  el('demo-status').textContent = '';
  el('sample-status').textContent = '';
  el('filter').value = '';
}

function signalPanel(cross, query) {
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
              renderSections();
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

function renderSections() {
  if (!current) return;
  const report = current.report;
  const query = el('filter').value.trim().toLocaleLowerCase();
  const output = el('sections');
  output.replaceChildren();
  let visible = 0;
  const categories = [
    ['issues', '证据缺口'], ['extra', '额外改动'], ['missing', '未达到的目标'], ['expected', '已达到的目标']
  ];
  if (report.crossPage) {
    const section = signalPanel(report.crossPage, query);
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

function showReport(report, label, filename) {
  if (!verdicts.includes(report?.verdict)) throw new Error('报告缺少可识别的结论。');
  current = { report, filename };
  el('verdict').textContent = '结论：' + report.verdict;
  el('verdict').dataset.verdict = report.verdict;
  el('source').textContent = label;
  el('finding').textContent = keyFinding(report);
  el('empty').hidden = true;
  el('output').hidden = false;
  el('download').disabled = false;
  el('download-md').disabled = false;
  if (report.pcb && report.schematic) {
    el('readback').append(element('strong', '原理图目标 ' + report.schematic.verdict + '　 /　PCB 同步 ' + report.pcb.verdict));
  }
  el('filter').value = '';
  renderSections();
}

function evidenceLink(url, text) {
  const link = element('a', text);
  link.target = '_blank';
  link.rel = 'noopener';
  publicLink(link, url);
  el('readback').append(link);
}

function setGoalMode() {
  const mode = el('goal-mode').value;
  el('value-inputs').hidden = mode !== 'value';
  for (const field of ['ref', 'from', 'to']) el(field).disabled = mode !== 'value';
  el('json-inputs').hidden = mode !== 'advanced';
  el('goal').disabled = mode !== 'advanced';
  el('goal-help').hidden = mode === 'advanced';
  el('goal-help').textContent = mode === 'keep' ? '检查受检元件参数、属性与引脚分组是否发生变化。' :
    '请带上单位，例如 100 nF、1 µF 或 22 kΩ。';
  reset();
}

function readGoal() {
  if (el('goal-mode').value === 'keep') return { changes: [] };
  if (el('goal-mode').value === 'value') {
    return { changes: [{ designator: el('ref').value.trim(), field: 'Value',
      from: el('from').value.trim(), to: el('to').value.trim() }] };
  }
  try { return JSON.parse(el('goal').value.replace(/^\uFEFF/, '')); }
  catch (error) { throw new Error('目标 JSON 无法解析。' + error.message); }
}

for (const id of ['before', 'after']) {
  el(id).addEventListener('change', () => {
    const files = el(id).files;
    el(id + '-name').textContent = files.length ? `${folderName(files)} · ${files.length} 个文件` : '尚未选择';
    reset();
  });
}
for (const id of ['goal', 'ref', 'from', 'to']) el(id).addEventListener('input', reset);
el('goal-mode').addEventListener('change', setGoalMode);
setGoalMode();
el('include-pcb').addEventListener('change', reset);
el('filter').addEventListener('input', renderSections);

el('check-form').addEventListener('submit', async event => {
  event.preventDefault();
  reset();
  const task = generation;
  const beforeFiles = el('before').files, afterFiles = el('after').files;
  if (!beforeFiles.length || !afterFiles.length) {
    el('form-status').textContent = '请选择改版前后的两个工程文件夹。';
    return;
  }
  const label = `本次读取 · ${folderName(beforeFiles)} → ${folderName(afterFiles)}`;
  const includePcb = el('include-pcb').checked;
  el('run').disabled = true;
  el('form-status').textContent = '正在读取所选工程…';
  try {
    const goal = readGoal();
    const [before, after] = await Promise.all([
      readBrowserProject(beforeFiles, includePcb), readBrowserProject(afterFiles, includePcb)
    ]);
    if (task !== generation) return;
    const report = reportData(reviewProjects(before, after, goal, includePcb), before.sch, after.sch, goal);
    showReport(report, label, '工程改版检查报告.json');
    el('form-status').textContent = '已完成本次检查。';
  } catch (error) {
    if (task !== generation) return;
    showReport({ verdict: '证据不足', expected: [], missing: [], extra: [], issues: [error.message] },
      label, '工程改版检查报告.json');
    el('form-status').textContent = '请查看报告中的证据缺口。';
  } finally {
    if (task === generation) el('run').disabled = false;
  }
});

function download(asText) {
  if (!current) return;
  const content = asText ? markdown(current.report) : JSON.stringify(current.report, null, 2);
  const blob = new Blob([content + '\n'], { type: asText ? 'text/markdown;charset=utf-8' : 'application/json' });
  const href = URL.createObjectURL(blob);
  const link = element('a');
  link.href = href;
  link.download = asText ? current.filename.replace(/\.json$/u, '.md') : current.filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 2000);
}
el('download').addEventListener('click', () => download(false));
el('download-md').addEventListener('click', () => download(true));

// The public examples use the same reader as the user's local directory.
const dividerFolder = 'MCP-Divider_Revision_Cases-391b7f98';
const demos = new Map([
  ['miswire', ['miswire', 'c1-1uf', 'C1']], ['value', ['value', 'c1-1uf', 'C1']],
  ['local', ['local', 'unchanged', 'C1']], ['global', ['global', 'unchanged', 'C1']],
  ['divider', ['miswire', 'r1-22k', 'R1']]
]);
function publishedProject(version, multi) {
  const prefix = multi ? 'multipage/' + version : 'divider/' + version + '/' + dividerFolder;
  const files = multi ? ['DividerFilter.eprj3', 'sch/Schematic1/P1.esch2', 'sch/Schematic1/P2.esch2'] :
    [dividerFolder + '.eprj3', 'sch/Schematic1/P1.esch2'];
  return files.map(path => ({
    webkitRelativePath: version + '/' + path,
    text: () => publicText(`./examples/${prefix}/${path}`)
  }));
}
el('demo-picker').addEventListener('change', reset);
el('run-demo').addEventListener('click', async () => {
  reset();
  const task = generation;
  const id = el('demo-picker').value;
  const [version, goalFile, ref] = demos.get(id);
  const multi = id !== 'divider';
  const example = el('demo-picker').selectedOptions[0].textContent;
  el('run-demo').disabled = true;
  el('demo-status').textContent = '正在读取示例原始工程…';
  try {
    const [before, after, goal] = await Promise.all([
      readBrowserProject(publishedProject('base', multi)),
      readBrowserProject(publishedProject(version, multi)),
      jsonAt('./goals/' + goalFile + '.json')
    ]);
    if (task !== generation) return;
    const report = reportData(reviewProjects(before, after, goal), before.sch, after.sch, goal);
    const value = project => project.sch.components.find(component => component.designator === ref)?.value ?? '未提取';
    showReport(report, '实时计算 · ' + example, '改版核对-' + id + '.json');
    const path = './evidence/' + (multi ? 'multipage/' : 'divider/');
    evidenceLink(path + 'base/editor.net', '改前网表');
    evidenceLink(path + version + '/editor.net', '改后网表');
    if (multi) evidenceLink(path + version + '/readback.json', '编辑器读回记录');
    el('demo-status').textContent = `实际读取 ${ref}　${value(before)} → ${value(after)}。目标为${goalFile === 'unchanged' ? '保持参数和连接不变' : '仅修改 ' + ref + ' 的数值'}。`;
    if (matchMedia('(max-width: 760px)').matches) el('output').scrollIntoView({ block: 'start' });
  } catch (error) {
    if (task !== generation) return;
    showReport({ verdict: '证据不足', expected: [], missing: [], extra: [], issues: [error.message] },
      '本次读取 · ' + example, '示例检查报告.json');
    el('demo-status').textContent = '请查看报告中的证据缺口。';
  } finally {
    if (task === generation) el('run-demo').disabled = false;
  }
});

async function jsonAt(url) {
  return JSON.parse(await publicText(url));
}

async function loadSamples() {
  const start = generation;
  const select = el('case-picker');
  try {
    const cases = await jsonAt(indexUrl);
    for (const entry of cases) {
      const url = new URL(entry.report, document.baseURI);
      if (url.origin !== location.origin || !url.pathname.startsWith(new URL('.', indexUrl).pathname)) continue;
      if (typeof entry.title === 'string') samples.set(url.href, entry.title);
    }
    if (!samples.size) throw new Error('暂无可查看的实测报告。');
    select.replaceChildren();
    for (const [url, title] of samples) select.add(new Option(title, url));
    select.disabled = false;
    el('show-case').disabled = false;
    const requested = new URL(location.href).searchParams.get('case');
    const match = [...samples.keys()].find(url => new URL(url).pathname.endsWith('/' + requested + '.json'));
    if (generation === start && !requestedDemo && requested && match) {
      select.value = match;
      el('show-case').click();
    }
  } catch (error) {
    select.replaceChildren(new Option('案例目录不可用', ''));
    el('sample-status').textContent = error.message;
  }
}
el('case-picker').addEventListener('change', () => {
  if (el('show-case').disabled || current?.sample) reset();
});
el('show-case').addEventListener('click', async () => {
  reset();
  const task = generation;
  const url = el('case-picker').value;
  if (!samples.has(url)) return;
  el('show-case').disabled = true;
  el('sample-status').textContent = '正在读取已保存的实测报告…';
  try {
    const report = await jsonAt(url);
    if (task !== generation) return;
    showReport(report, '实测存档 · ' + samples.get(url), '实测案例检查报告.json');
    evidenceLink(report.crossPage ? './evidence/cross-domain/multi-readbacks.json' :
      './evidence/cross-domain/readbacks.json', '编辑器读回记录');
    current.sample = true;
    el('sample-status').textContent = '';
  } catch (error) {
    if (task === generation) el('sample-status').textContent = error.message;
  } finally {
    if (task === generation) el('show-case').disabled = false;
  }
});
const requestedDemo = new URL(location.href).searchParams.get('demo');
if (demos.has(requestedDemo)) {
  el('demo-picker').value = requestedDemo;
  el('run-demo').click();
}
loadSamples();
