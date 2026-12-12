import { readFileSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';
import { extractProject } from './extract.mjs';
import { extractPcb } from './pcb-extract.mjs';
import { reportData, markdown } from './report.mjs';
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

function sourcePath(source) {
  const path = relative(process.cwd(), source);
  return path.startsWith('..') || isAbsolute(path) ? source : path;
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
    const data = reportData(result, before.sch, after.sch, goal, sourcePath);
    console.log(json ? JSON.stringify(data, null, 2) : markdown(data, goalPath));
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
