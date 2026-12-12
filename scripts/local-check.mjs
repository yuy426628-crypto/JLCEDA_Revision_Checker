import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { checkLocal, exitCode, readGoalFile } from '../local-project.mjs';
import { fillReportHtml, keyFinding, markdown } from '../report.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const usage = '用法：node scripts/local-check.mjs [--pcb] <改前工程> <改后工程> <目标.json> <新报告目录>';
const clean = value => value.trim().replace(/^(["'])(.*)\1$/u, '$2');

function projectLabel(selected, source) {
  const folder = resolve(selected) === source ? dirname(source) : resolve(selected);
  return [basename(folder), ...relative(folder, source).split(sep)].filter(Boolean).join('/');
}

async function interactive() {
  const reader = createInterface({ input: process.stdin, output: process.stdout, crlfDelay: Infinity });
  const lines = reader[Symbol.asyncIterator]();
  const ask = async (question, optional = false) => {
    process.stdout.write(question);
    const { value, done } = await lines.next();
    if (done) throw new Error('已取消输入。');
    const answer = clean(value);
    if (!optional && !answer) throw new Error('缺少输入。');
    return answer;
  };
  try {
    console.log('嘉立创 EDA 改版检查器  ·  本机离线检查\n');
    console.log('可将文件夹或 .eprj3 索引逐个拖入窗口，再按回车。直接回车可试跑双页误接示例。');
    const before = await ask('改前工程 > ', true);
    let config;
    if (!before) {
      config = { before: join(root, 'examples/multipage/base'), after: join(root, 'examples/multipage/miswire'),
        goalPath: join(root, 'goals/c1-1uf.json'), includePcb: false };
    } else {
      const after = await ask('改后工程 > ');
      const mode = await ask('目标  1 改电阻或电容数值  2 保持不变  3 读取目标 JSON  [1] > ', true) || '1';
      config = { before, after };
      if (mode === '1') {
        const designator = await ask('位号（例如 R1）> ');
        const from = await ask('原值（例如 10 kΩ）> ');
        const to = await ask('目标值（例如 22 kΩ）> ');
        config.goal = { changes: [{ designator, field: 'Value', from, to }] };
      } else if (mode === '2') config.goal = { changes: [] };
      else if (mode === '3') config.goalPath = await ask('目标 JSON 文件 > ');
      else throw new Error('请选择 1、2 或 3。');
      const pcb = await ask('同时核对 PCB 焊盘网络？[y/N] > ', true);
      if (!/^(?:y|yes|是|n|no|否)?$/iu.test(pcb)) throw new Error('请使用 y 或 n 指定是否核对 PCB。');
      config.includePcb = /^(?:y|yes|是)$/iu.test(pcb);
    }
    const parent = await ask('报告保存位置（回车使用个人目录下的 JLCEDA-Reports）> ', true);
    config.parent = resolve(parent || join(homedir(), 'JLCEDA-Reports'));
    return config;
  } finally {
    reader.close();
  }
}

function argumentsFor(args) {
  const includePcb = args[0] === '--pcb';
  const input = args.slice(includePcb ? 1 : 0);
  if (input.length !== 4 || input.some(s => !s.trim())) throw new Error(usage);
  const [before, after, goalPath, target] = input;
  return { before, after, goalPath, includePcb, target: resolve(target) };
}

function run(config) {
  const { before, after, includePcb, goalPath, parent, target } = config;
  let report, goal;
  try {
    goal = goalPath ? readGoalFile(goalPath) : config.goal;
    report = checkLocal(before, after, goal, includePcb);
    report.before.project = projectLabel(before, report.before.project);
    report.after.project = projectLabel(after, report.after.project);
  } catch (error) {
    const reason = error.path ? '无法读取 ' + basename(error.path) + '（' + error.code + '），请检查输入路径与权限。' : error.message;
    report = { verdict: '证据不足', expected: [], missing: [], extra: [], issues: [reason], goal,
      inputs: { before: basename(before), after: basename(after), includePcb } };
  }
  console.log('\n结论：' + report.verdict);
  if (report.pcb) console.log('原理图目标 ' + report.schematic.verdict + '  /  PCB 同步 ' + report.pcb.verdict);
  console.log(keyFinding(report));
  const html = fillReportHtml(readFileSync(join(root, 'report-template.html'), 'utf8'), report);
  const files = { 'report.html': html, 'report.md': markdown(report), 'report.json': JSON.stringify(report, null, 2) };
  let dir = target;
  if (target) {
    // No replacement, even when a prior run failed part-way through.
    mkdirSync(target, { mode: 0o700 });
  } else {
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    dir = mkdtempSync(join(parent, new Date().toISOString().replace(/\D/gu, '').slice(0, 14) + '-'));
  }
  for (const [name, contents] of Object.entries(files)) {
    writeFileSync(join(dir, name), contents + '\n', { flag: 'wx', mode: 0o600 });
  }
  console.log('双击查看报告：' + join(dir, 'report.html'));
  console.log('同一目录已保存 Markdown 和 JSON。分享前请核对工程信息。');
  return exitCode(report);
}

const args = process.argv.slice(2);
try {
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) console.log(usage);
  else process.exitCode = run(args.length ? argumentsFor(args) : await interactive());
} catch (error) {
  console.error(error.code === 'EEXIST' ? '报告目录已存在，请指定全新目录。已有文件保留原样。' : error.message);
  process.exitCode = 2;
}
