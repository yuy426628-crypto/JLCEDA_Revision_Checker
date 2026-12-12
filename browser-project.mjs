import { schematicReader } from './schematic-core.mjs';
import { boardPath, extractPcbText } from './pcb-core.mjs';

// A Windows directory drop can arrive in many batches. Keep the same
// one-wrapper limit as the Node reader and never open unrelated file bodies.
async function list(directory) {
  const reader = directory.createReader();
  const result = [];
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return result;
    result.push(...batch);
  }
}

export async function droppedProjectFiles(items) {
  const selected = Array.from(items).filter(item => item.kind === 'file');
  if (selected.length !== 1) throw new Error('每个框只能拖入一个完整工程文件夹。');
  const root = selected[0].webkitGetAsEntry?.();
  if (!root?.isDirectory) throw new Error('请拖入完整文件夹，或单击选择文件夹。');
  const files = [];
  const add = (prefix, entry) => files.push({
    webkitRelativePath: prefix + '/' + entry.name,
    text: async () => (await new Promise((resolve, reject) => entry.file(resolve, reject))).text()
  });
  const indices = entries => entries.filter(entry => entry.isFile && /\.eprj3$/iu.test(entry.name));
  const entries = await list(root);
  const choices = [];
  const find = (prefix, children) => {
    for (const index of indices(children)) choices.push({ prefix, children, index });
  };
  find(root.name, entries);
  if (!choices.length) {
    for (const folder of entries.filter(entry => entry.isDirectory)) {
      find(root.name + '/' + folder.name, await list(folder));
      if (choices.length > 1) break;
    }
  }
  if (choices.length !== 1) throw new Error('拖入的目录中需要唯一的 .eprj3 工程索引。');
  const { prefix, children, index } = choices[0];
  add(prefix, index);
  for (const folder of children.filter(entry => entry.isDirectory && ['sch', 'pcb'].includes(entry.name))) {
    if (folder.name === 'pcb') {
      for (const entry of await list(folder)) {
        if (entry.isFile && /\.epcb2$/iu.test(entry.name)) add(prefix + '/pcb', entry);
      }
    } else {
      for (const dir of (await list(folder)).filter(entry => entry.isDirectory)) {
        for (const entry of await list(dir)) {
          if (entry.isFile && /\.(esch2|evar)$/iu.test(entry.name)) add(prefix + '/sch/' + dir.name, entry);
        }
      }
    }
  }
  return files;
}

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
  const reader = schematicReader(index, source);
  const sheetDir = prefix + reader.directory;
  reader.checkDirectory(entries.filter(([path]) => path.slice(0, path.lastIndexOf('/') + 1) === sheetDir)
    .map(([path]) => path.slice(sheetDir.length)));
  for (const sheet of reader.sheets) reader.append(sheet, await read(sheet.path));
  const sch = reader.finish();
  if (!includePcb) return { sch };
  try {
    return { sch, pcb: extractPcbText(index, await read(boardPath(index)), source) };
  } catch (error) {
    return { sch, pcb: { components: [], issues: [error.message] } };
  }
}
