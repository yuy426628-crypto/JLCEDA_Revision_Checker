import { readBrowserProject } from './browser-project.mjs';
import { reviewProjects } from './review-core.mjs';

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
  el('run').disabled = false;
  el('run-demo').disabled = false;
  el('show-case').disabled = !samples.has(el('case-picker').value);
  el('form-status').textContent = '';
  el('demo-status').textContent = '';
  el('sample-status').textContent = '';
  el('filter').value = '';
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
      for (const text of cells) row.insertCell().textContent = text;
    }
    wrap.append(table);
    details.append(summary, wrap);
    output.append(details);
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
  el('empty').hidden = true;
  el('output').hidden = false;
  el('download').disabled = false;
  el('filter').value = '';
  renderSections();
}

for (const id of ['before', 'after']) {
  el(id).addEventListener('change', () => {
    const files = el(id).files;
    el(id + '-name').textContent = files.length ? `${folderName(files)} · ${files.length} 个文件` : '尚未选择';
    reset();
  });
}
el('goal').addEventListener('input', reset);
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
    let goal;
    try {
      goal = JSON.parse(el('goal').value.replace(/^\uFEFF/, ''));
    } catch (error) {
      throw new Error('目标 JSON 无法解析。' + error.message);
    }
    const [before, after] = await Promise.all([
      readBrowserProject(beforeFiles, includePcb), readBrowserProject(afterFiles, includePcb)
    ]);
    if (task !== generation) return;
    const report = reviewProjects(before, after, goal, includePcb);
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

el('download').addEventListener('click', () => {
  if (!current) return;
  const blob = new Blob([JSON.stringify(current.report, null, 2) + '\n'], { type: 'application/json' });
  const href = URL.createObjectURL(blob);
  const link = element('a');
  link.href = href;
  link.download = current.filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 2000);
});

// The published divider source uses the same file interface as a local folder.
// Only the index and the single schematic sheet are required for this example.
const dividerFolder = 'MCP-Divider_Revision_Cases-391b7f98';
const dividerFiles = [dividerFolder + '.eprj3', 'sch/Schematic1/P1.esch2'];
function publishedDivider(version) {
  return dividerFiles.map(path => ({
    webkitRelativePath: dividerFolder + '/' + path,
    async text() {
      const response = await fetch(`./examples/divider/${version}/${dividerFolder}/${path}`, { credentials: 'omit' });
      if (!response.ok) throw new Error(`分压电路示例 ${version}/${path} 无法读取（HTTP ${response.status}）。`);
      return response.text();
    }
  }));
}
el('run-demo').addEventListener('click', async () => {
  reset();
  const task = generation;
  el('run-demo').disabled = true;
  el('demo-status').textContent = '正在读取示例原始工程…';
  try {
    const [before, after, goal] = await Promise.all([
      readBrowserProject(publishedDivider('base'), false),
      readBrowserProject(publishedDivider('miswire'), false),
      jsonAt('./goals/r1-22k.json')
    ]);
    if (task !== generation) return;
    const report = reviewProjects(before, after, goal, false);
    const r1Value = project => project.sch.components.find(component => component.designator === 'R1')?.value ?? '未提取';
    showReport(report, '本次读取 · 分压电路示例', '分压电路示例检查报告.json');
    el('demo-status').textContent = `R1 实际读值：${r1Value(before)} → ${r1Value(after)}。`;
  } catch (error) {
    if (task !== generation) return;
    showReport({ verdict: '证据不足', expected: [], missing: [], extra: [], issues: [error.message] },
      '本次读取 · 分压电路示例', '分压电路示例检查报告.json');
    el('demo-status').textContent = '请查看报告中的证据缺口。';
  } finally {
    if (task === generation) el('run-demo').disabled = false;
  }
});

async function jsonAt(url) {
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) throw new Error(`读取实测报告失败（HTTP ${response.status}）。`);
  return response.json();
}

async function loadSamples() {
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
    current.sample = true;
    el('sample-status').textContent = '';
  } catch (error) {
    if (task === generation) el('sample-status').textContent = error.message;
  } finally {
    if (task === generation) el('show-case').disabled = false;
  }
});
loadSamples();
