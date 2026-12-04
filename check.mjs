import { readFileSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';
import { extractProject } from './extract.mjs';
import { extractPcb } from './pcb-extract.mjs';
import { reviewProjects } from './review-core.mjs';

const usage = '用法：node check.mjs [--json] [--pcb] <改前工程路径> <改后工程路径> <目标.json>';

function load(input, includePcb) {
  const sch = extractProject(input);
  if (!includePcb) return { sch };
  try {
    return { sch, pcb: extractPcb(sch.source) };
  } catch (error) {
    return { sch, pcb: { components: [], issues: [error.message] } };
  }
}

function describe(project) {
  const endpoints = project.components.reduce((count, part) => count + part.pins.length, 0);
  return `${project.components.length} 个元件，${endpoints} 个引脚`;
}

function sourcePath(source) {
  const path = relative(process.cwd(), source);
  return path.startsWith('..') || isAbsolute(path) ? source : path;
}

function report(before, after, goalPath, result) {
  const lines = [
    result.pcb ? '# 原理图与 PCB 改版检查报告' : '# 原理图改版检查报告', '', `**结论：${result.verdict}**`, '',
    `- 改前工程：${sourcePath(before.source)}`,
    `- 改后工程：${sourcePath(after.source)}`,
    `- 改版目标：${goalPath}`,
    `- 提取数量：改前 ${describe(before)}；改后 ${describe(after)}`
  ];
  for (const [title, entries] of [
    ['已达到的目标', result.expected], ['未达到的目标', result.missing],
    ['额外改动', result.extra], ['证据缺口', result.issues]
  ]) {
    if (entries.length) lines.push('', `## ${title}`, '', ...entries.map(entry => `- ${entry}`));
  }
  if (result.pcb) {
    const { pcb, schematic } = result;
    lines.push('', '## PCB 焊盘网络同步', '',
      `原理图目标：${schematic.verdict}。PCB 增量核对：${pcb.verdict}。`,
      `逐脚可比端点：改前 ${pcb.coverage.before.comparableEndpoints}，改后 ${pcb.coverage.after.comparableEndpoints}。`);
    for (const [title, group] of [['沿用的历史差异', pcb.baseline], ['本次已修复', pcb.resolved],
      ['映射范围说明', pcb.observations]]) {
      if (group.length) lines.push('', '### ' + title, '', ...group.map(entry => '- ' + entry));
    }
    for (const row of result.endpoints) {
      const side = point => point ? `原理图 ${point.schematicNet || '无名'}（${point.schematicLocation ?? '无位置'}），PCB ${point.pads?.map(p => (p.net || '无网络') + '（' + p.location + '）').join('、') || '无对应焊盘'}` : '无该端点';
      lines.push('', `- ${row.pin}：改前 ${side(row.before)}；改后 ${side(row.after)}。`);
    }
    lines.push('', 'PCB 结论针对本次改版的焊盘网络分配。铜箔连通性和布线规则需另行核验。');
  } else if (result.verdict === '符合' && !result.extra.length) {
    lines.push('', '受检元件参数和引脚连接均符合本次改版目标。');
  }
  return lines.join('\n');
}

const raw = process.argv.slice(2);
const json = raw.includes('--json');
const includePcb = raw.includes('--pcb');
const args = raw.filter(arg => arg !== '--json' && arg !== '--pcb');
if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
  console.log(usage);
} else if (args.length !== 3) {
  console.error(usage);
  process.exitCode = 2;
} else {
  const [beforePath, afterPath, goalPath] = args;
  try {
    const goal = JSON.parse(readFileSync(goalPath, 'utf8').replace(/^\uFEFF/, ''));
    const before = load(beforePath, includePcb);
    const after = load(afterPath, includePcb);
    const result = reviewProjects(before, after, goal, includePcb);
    if (json) {
      const snapshot = ({ source, components, nets }) => ({
        project: sourcePath(source),
        components: components.map(({ designator, value, source: location, pins }) => ({
          designator, value, location, pins
        })),
        nets
      });
      console.log(JSON.stringify({
        ...result, goal, before: snapshot(before.sch), after: snapshot(after.sch)
      }, null, 2));
    } else {
      console.log(report(before.sch, after.sch, goalPath, result));
    }
    process.exitCode = { '符合': 0, '偏离': 1, '证据不足': 2 }[result.verdict] ?? 2;
  } catch (error) {
    if (json) {
      console.log(JSON.stringify({ verdict: '证据不足', expected: [], missing: [], extra: [],
        issues: [error.message], inputs: { beforePath, afterPath, goalPath } }, null, 2));
    } else {
      console.log(['# 原理图改版检查报告', '', '**结论：证据不足**', '',
        `- 改前工程：${beforePath}`, `- 改后工程：${afterPath}`,
        `- 改版目标：${goalPath}`, `- 原因：${error.message}`].join('\n'));
    }
    process.exitCode = 2;
  }
}
