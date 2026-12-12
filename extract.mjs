import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';

import { schematicReader } from './schematic-core.mjs';

export function findIndex(input) {
  const path = resolve(input);
  if (statSync(path).isFile()) {
    if (extname(path).toLowerCase() !== '.eprj3') throw new Error('需要 .eprj3 工程索引');
    return path;
  }
  const entries = readdirSync(path, { withFileTypes: true });
  const indices = (dir, list) => list
    .filter(f => f.isFile() && extname(f.name).toLowerCase() === '.eprj3')
    .map(f => join(dir, f.name));
  let candidates = indices(path, entries);
  if (!candidates.length) {
    candidates = entries.filter(f => f.isDirectory()).flatMap(f => {
      const child = join(path, f.name);
      return indices(child, readdirSync(child, { withFileTypes: true }));
    });
  }
  if (candidates.length !== 1) throw new Error('目录中需要唯一的 .eprj3 工程索引');
  return candidates[0];
}

export function extractProject(input) {
  const source = findIndex(input);
  const project = JSON.parse(readFileSync(source, 'utf8').replace(/^\uFEFF/, ''));
  const reader = schematicReader(project, source);
  reader.checkDirectory(readdirSync(join(dirname(source), reader.directory)));
  for (const sheet of reader.sheets) {
    reader.append(sheet, readFileSync(join(dirname(source), sheet.path), 'utf8'));
  }
  return reader.finish();
}
