import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { findIndex } from './extract.mjs';
import { boardPath, extractPcbText } from './pcb-core.mjs';

export function extractPcb(input) {
  const source = findIndex(input);
  const index = JSON.parse(readFileSync(source, 'utf8').replace(/^\uFEFF/, ''));
  const text = readFileSync(join(dirname(source), boardPath(index)), 'utf8');
  return extractPcbText(index, text, source);
}
