import { readFileSync } from 'node:fs';
import { extractProject } from './extract.mjs';
import { extractPcb } from './pcb-extract.mjs';
import { reportData } from './report.mjs';
import { reviewProjects } from './review-core.mjs';

function load(input, includePcb) {
  const sch = extractProject(input);
  if (!includePcb) return { sch };
  try {
    return { sch, pcb: extractPcb(sch.source) };
  } catch (error) {
    return { sch, pcb: { components: [], issues: [error.message] } };
  }
}

export function readGoalFile(path) {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/u, ''));
}

export function checkLocal(beforePath, afterPath, goal, includePcb, formatPath) {
  const before = load(beforePath, includePcb);
  const after = load(afterPath, includePcb);
  const result = reviewProjects(before, after, goal, includePcb);
  return reportData(result, before.sch, after.sch, goal, formatPath);
}

export function exitCode(report) {
  return { '符合': 0, '偏离': 1, '证据不足': 2 }[report.verdict] ?? 2;
}
