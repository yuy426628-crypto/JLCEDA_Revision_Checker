import { readBrowserProject, droppedProjectFiles } from './browser-project.mjs';
import { reviewProjects } from './review-core.mjs';
import { reportData, markdown, keyFinding, fillReportHtml } from './report.mjs';
import { element, renderSections } from './report-view.mjs';
import { publicText, publicLink } from './review-assets.mjs';

const el = id => document.getElementById(id);
const indexUrl = new URL('./evidence/eco/cases.json', document.baseURI);
let current = null, generation = 0;
const samples = new Map();
const verdicts = ['符合', '偏离', '证据不足'];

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
  el('download-html').disabled = true;
  el('export-status').textContent = '';
  el('readback').replaceChildren();
  el('run').disabled = false;
  el('run-demo').disabled = false;
  el('show-case').disabled = !samples.has(el('case-picker').value);
  el('form-status').textContent = '';
  el('demo-status').textContent = '';
  el('sample-status').textContent = '';
  el('filter').value = '';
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
  el('download-html').disabled = false;
  if (report.pcb && report.schematic) {
    el('readback').append(element('strong', '原理图目标 ' + report.schematic.verdict + '　 /　PCB 同步 ' + report.pcb.verdict));
  }
  el('filter').value = '';
  renderSections(report);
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

const projects = { before: [], after: [] };
for (const id of Object.keys(projects)) {
  const field = el(id), picker = field.closest('.picker'), caption = el(id + '-name');
  let version = 0;
  const select = files => {
    projects[id] = files;
    caption.textContent = files.length ? folderName(files) + ' · 已选择' : '尚未选择';
    reset();
  };
  field.addEventListener('change', () => {
    version++;
    select(Array.from(field.files));
  });
  picker.addEventListener('dragover', event => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    picker.classList.add('drag');
  });
  picker.addEventListener('dragleave', () => picker.classList.remove('drag'));
  picker.addEventListener('drop', async event => {
    event.preventDefault();
    picker.classList.remove('drag');
    const task = ++version;
    field.value = '';
    select([]);
    caption.textContent = '正在读取文件目录…';
    try {
      const files = await droppedProjectFiles(event.dataTransfer.items);
      if (task === version) select(files);
    } catch (error) {
      if (task === version) caption.textContent = error.message;
    }
  });
}
for (const id of ['goal', 'ref', 'from', 'to']) el(id).addEventListener('input', reset);
el('goal-mode').addEventListener('change', setGoalMode);
setGoalMode();
el('include-pcb').addEventListener('change', reset);
el('filter').addEventListener('input', () => { if (current) renderSections(current.report); });

el('check-form').addEventListener('submit', async event => {
  event.preventDefault();
  reset();
  const task = generation;
  const beforeFiles = projects.before, afterFiles = projects.after;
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
    showReport({ verdict: '证据不足', expected: [], missing: [], extra: [], issues: [error.message],
      inputs: { before: folderName(beforeFiles), after: folderName(afterFiles), includePcb } },
      label, '工程改版检查报告.json');
    el('form-status').textContent = '请查看报告中的证据缺口。';
  } finally {
    if (task === generation) el('run').disabled = false;
  }
});

async function download(format) {
  if (!current) return;
  const selected = current;
  el('export-status').textContent = '';
  let content;
  try {
    if (format === 'html') {
      el('download-html').disabled = true;
      content = fillReportHtml(await publicText('./report-template.html'), selected.report);
    } else {
      content = format === 'md' ? markdown(selected.report) : JSON.stringify(selected.report, null, 2);
    }
  } catch (error) {
    if (current === selected) el('export-status').textContent = '保存失败。' + error.message;
    return;
  } finally {
    if (current === selected && format === 'html') el('download-html').disabled = false;
  }
  if (current !== selected) return;
  const types = { html: 'text/html;charset=utf-8', md: 'text/markdown;charset=utf-8', json: 'application/json' };
  const blob = new Blob([content + '\n'], { type: types[format] });
  const href = URL.createObjectURL(blob);
  const link = element('a');
  link.href = href;
  link.download = selected.filename.replace(/\.json$/u, '.' + format);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 2000);
}
el('download').addEventListener('click', () => download('json'));
el('download-md').addEventListener('click', () => download('md'));
el('download-html').addEventListener('click', () => download('html'));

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
