import { schematicSheet, extractSchematicText } from './schematic-core.mjs';
import { boardPath, extractPcbText } from './pcb-core.mjs';

// File objects come exclusively from the directory the user selected.
export async function readBrowserProject(fileList, includePcb = false) {
  const files = Array.from(fileList);
  const entries = files.map(file => [file.webkitRelativePath || file.name, file]);
  const indices = entries.filter(([path]) => /\.eprj3$/iu.test(path) && path.split('/').length <= 3);
  const direct = indices.filter(([path]) => path.split('/').length <= 2);
  const candidates = direct.length ? direct : indices;
  if (candidates.length !== 1) throw new Error('选择的目录中需要唯一的 .eprj3 工程索引。');
  const [source, indexFile] = candidates[0];
  const prefix = source.slice(0, source.lastIndexOf('/') + 1);
  const lookup = new Map(entries);
  const read = path => {
    const file = lookup.get(prefix + path);
    if (!file) throw new Error('工程缺少 ' + path);
    return file.text();
  };
  const index = JSON.parse((await indexFile.text()).replace(/^\uFEFF/u, ''));
  const spec = schematicSheet(index);
  const sheetDir = prefix + spec.path.slice(0, spec.path.lastIndexOf('/') + 1);
  if (entries.some(([path]) => path.slice(0, path.lastIndexOf('/') + 1) === sheetDir && /\.evar$/iu.test(path))) {
    throw new Error('图页包含尚未支持的装配变体。');
  }
  const sch = extractSchematicText(index, await read(spec.path), source);
  if (!includePcb) return { sch };
  try {
    return { sch, pcb: extractPcbText(index, await read(boardPath(index)), source) };
  } catch (error) {
    return { sch, pcb: { components: [], issues: [error.message] } };
  }
}
