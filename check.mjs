import { isAbsolute, relative } from 'node:path';
import { markdown } from './report.mjs';
import { checkLocal, exitCode, readGoalFile } from './local-project.mjs';

const usage = '用法：node check.mjs [--json] [--pcb] <改前工程路径> <改后工程路径> <目标.json>';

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
    const data = checkLocal(beforePath, afterPath, readGoalFile(goalPath), includePcb, sourcePath);
    console.log(json ? JSON.stringify(data, null, 2) : markdown(data, goalPath));
    process.exitCode = exitCode(data);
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
