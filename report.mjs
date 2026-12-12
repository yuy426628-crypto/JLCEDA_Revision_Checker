// JSON and Markdown use the same evidence in Node and in the browser.
export function reportData(result, before, after, goal, formatPath = path => path) {
  const snapshot = ({ source, components, nets, pages }) => ({
    project: formatPath(source),
    ...(pages?.length > 1 ? { pages } : {}),
    components: components.map(({ designator, value, source: location, pins, page }) => ({
      designator, value, location, pins, ...(page ? { page } : {})
    })),
    nets
  });
  return { ...result, goal, before: snapshot(before), after: snapshot(after) };
}

export function scopeText(scope) {
  return scope.pages.join('、') + ' · 网络标签跨页连接' + (scope.netLabelCrossPageConnection ? '开启' : '关闭');
}

export function signalState(side) {
  if (side.connected) return '跨页相连';
  if (!side.rows.length) return '无该网络';
  return new Set(side.rows.map(row => row.page)).size > 1 ? '分属不同网络' : '仅在单页';
}

export function keyFinding(result) {
  if (result.issues?.length) return result.issues[0];
  const cross = result.crossPage;
  if (cross && cross.before.netLabelCrossPageConnection !== cross.after.netLabelCrossPageConnection) {
    const splits = cross.signals.filter(s => s.before.connected && !s.after.connected && s.after.rows.length > 1);
    if (splits.length) return '跨页标签设置发生变化，' + splits.map(s => s.name).join('、') + ' 的跨页连接已断开。';
  }
  const problem = result.missing?.[0] ?? result.extra?.[0];
  if (problem) return problem.split('。改前端点')[0].replace(/。?$/u, '。');
  return result.pcb?.matched?.[0] ?? result.expected?.[0] ?? '受检元件参数和引脚分组保持一致。';
}

// Treat all project strings as data, even when a report is opened in a
// Markdown renderer that supports linked resources or raw HTML.
const safe = text => String(text).replace(/[\r\n]+/gu, ' ').replace(/&/gu, '&amp;')
  .replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/([\\`*_\[\]])/gu, '\\$1');

function describe(project) {
  const endpoints = project.components.reduce((count, part) => count + part.pins.length, 0);
  return `${project.components.length} 个元件，${endpoints} 个引脚`;
}

function signalText(side) {
  const rows = side.rows.map(row => `${row.page} / ${row.network}（${row.pins.join('、')}）`);
  return [signalState(side), ...rows].join(' · ');
}

function pointText(point, withPcb) {
  if (!point) return '无该端点';
  const sch = `原理图 ${point.schematicNet || '无名'}（${point.schematicLocation ?? '无位置'}）`;
  if (!withPcb) return sch;
  const pads = point.pads?.map(p => (p.net || '无网络') + '（' + p.location + '）').join('、');
  return sch + '，PCB ' + (pads || '无对应焊盘');
}

export function markdown(result, goalPath) {
  const { before, after, crossPage, pcb, schematic } = result;
  const lines = [pcb ? '# 原理图与 PCB 改版检查报告' : '# 原理图改版检查报告',
    '', '**结论：' + safe(result.verdict) + '**', ''];
  if (before && after) {
    lines.push('- 改前工程：' + safe(before.project), '- 改后工程：' + safe(after.project));
    if (before.components && after.components) {
      lines.push(`- 提取数量：改前 ${describe(before)}，改后 ${describe(after)}`);
    }
  }
  if (goalPath) lines.push('- 改版目标：' + safe(goalPath));
  else if (result.goal) lines.push('- 改版目标：' + safe(JSON.stringify(result.goal)));
  for (const [title, entries] of [
    ['已达到的目标', result.expected], ['未达到的目标', result.missing],
    ['额外改动', result.extra], ['证据缺口', result.issues]
  ]) {
    if (entries?.length) lines.push('', '## ' + title, '', ...entries.map(entry => '- ' + safe(entry)));
  }
  if (crossPage) {
    lines.push('', '## 跨页网络', '', '- 改前：' + safe(scopeText(crossPage.before)),
      '- 改后：' + safe(scopeText(crossPage.after)));
    for (const signal of crossPage.signals) {
      lines.push('', '### ' + safe(signal.name) + (signal.changed ? '（有变化）' : '（保持一致）'), '',
        '- 改前：' + safe(signalText(signal.before)), '- 改后：' + safe(signalText(signal.after)));
    }
  }
  if (pcb) {
    lines.push('', '## PCB 焊盘网络同步', '',
      `原理图目标：${safe(schematic.verdict)}。PCB 增量核对：${safe(pcb.verdict)}。`,
      `逐脚可比端点：改前 ${pcb.coverage.before.comparableEndpoints}，改后 ${pcb.coverage.after.comparableEndpoints}。`);
    for (const [title, group] of [['沿用的历史差异', pcb.baseline], ['本次已修复', pcb.resolved],
      ['映射范围说明', pcb.observations]]) {
      if (group.length) lines.push('', '### ' + title, '', ...group.map(entry => '- ' + safe(entry)));
    }
    lines.push('', 'PCB 结论仅覆盖本次改版的焊盘网络分配。铜箔连通性和布线规则需另行核验。');
  } else if (result.verdict === '符合' && !result.extra.length) {
    lines.push('', '受检元件参数和引脚连接均符合本次改版目标。');
  }
  if (result.endpoints?.length) {
    lines.push('', '## 端点与原始记录位置', '');
    for (const row of result.endpoints) {
      lines.push('- ' + safe(`${row.pin}：改前 ${pointText(row.before, pcb)}，改后 ${pointText(row.after, pcb)}。`));
    }
  }
  return lines.join('\n');
}

// Keep all project text out of the executable parts of the saved page.
// The HTML only needs report findings, not both complete netlists.
export function fillReportHtml(template, report) {
  const marker = '<script id="saved-report" type="application/json"></script>';
  if (!template.includes(marker)) throw new Error('报告模板缺失，请更新离线版或重新加载页面。');
  const { before, after, ...findings } = report;
  const scope = snapshot => snapshot && ({
    project: snapshot.project,
    summary: snapshot.components ? describe(snapshot) : undefined
  });
  const data = JSON.stringify({ ...findings, before: scope(before), after: scope(after) })
    .replaceAll('<', '\\u003c');
  const fallback = markdown(report).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return template.replace('<pre id="fallback"></pre>', () => '<pre id="fallback">' + fallback + '</pre>')
    .replace(marker, () => '<script id="saved-report" type="application/json">' + data + '</script>');
}
