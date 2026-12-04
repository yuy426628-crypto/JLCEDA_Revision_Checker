import { readFileSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';
import { extractProject } from './extract.mjs';
import { compareProjects } from './compare.mjs';

const usage = '用法：node check.mjs [--json] <改前工程路径> <改后工程路径> <目标.json>';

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
    '# 原理图改版检查报告', '', `**结论：${result.verdict}**`, '',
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
  if (result.verdict === '符合' && !result.extra.length) {
    lines.push('', '受检元件参数和引脚连接均符合本次改版目标。');
  }
  return lines.join('\n');
}

const args = process.argv.slice(2);
const json = args[0] === '--json';
if (json) args.shift();
if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
  console.log(usage);
} else if (args.length !== 3) {
  console.error(usage);
  process.exitCode = 2;
} else {
  const [beforePath, afterPath, goalPath] = args;
  try {
    const goal = JSON.parse(readFileSync(goalPath, 'utf8').replace(/^\uFEFF/, ''));
    const before = extractProject(beforePath);
    const after = extractProject(afterPath);
    const result = compareProjects(before, after, goal);
    if (json) {
      const snapshot = ({ source, components, nets }) => ({
        project: sourcePath(source),
        components: components.map(({ designator, value, source: location, pins }) => ({
          designator, value, location, pins
        })),
        nets
      });
      console.log(JSON.stringify({
        ...result, goal, before: snapshot(before), after: snapshot(after)
      }, null, 2));
    } else {
      console.log(report(before, after, goalPath, result));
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
