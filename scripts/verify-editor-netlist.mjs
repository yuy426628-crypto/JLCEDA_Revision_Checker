import { readEditor, parseNets, checkNames } from './editor-schematic.mjs';
import { readEditorSession } from './editor-session.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { extractProject } from '../extract.mjs';
import { schematicSheets } from '../schematic-core.mjs';

// Run against a local .eprj3 with the JLCEDA Pro desktop client already open.
// The third-party source and the editor's export remain outside the report.
const [indexPath, revision, capture] = process.argv.slice(2);
if (!indexPath) throw new Error('用法：node scripts/verify-editor-netlist.mjs <工程.eprj3> [来源版本号]');
const index = resolve(indexPath);
const hash = data => createHash('sha256').update(data).digest('hex');
const digest = data => hash(JSON.stringify(data));

const offline = extractProject(index);
if (offline.issues.length) throw new Error(offline.issues.join('\n'));
const metadata = JSON.parse(readFileSync(index, 'utf8').replace(/^\uFEFF/, ''));
const specs = schematicSheets(metadata);
const hashes = () => [index, ...specs.map(s => join(dirname(index), s.path))].map(f => hash(readFileSync(f)));
const [indexSHA256, ...pageHashes] = hashes();
if (capture && (basename(index) !== 'DividerFilter.eprj3' || offline.components.length !== 4)) {
  throw new Error('仅允许保存自建分压滤波示例的原始编辑器网表');
}
const editor = readEditorSession(index, readEditor);
if (digest(hashes()) !== digest([indexSHA256, ...pageHashes])) throw new Error('重开前后工程内容不一致，请用独立副本复核');
const endpointMap = new Map();
for (const part of editor.inventory) {
  for (const number of part.pins) {
    const key = part.designator + '-' + number;
    if (!number || endpointMap.has(key)) throw new Error('缺失或重复的编辑器引脚号：' + key);
    endpointMap.set(key, part.designator + '.' + number);
  }
}
const { nets: exported, listed } = parseNets(editor.netlist, endpointMap);
const isolated = [...endpointMap.values()].filter(pin => !listed.has(pin));
// PROTEL omits disconnected pins. They still participate in the inventory and
// must appear as singletons in the offline partition.
const editorGroups = [...exported, ...isolated.map(pin => ({ name: '', pins: [pin] }))];
const signatures = nets => nets.map(n => JSON.stringify([...n.pins].sort())).sort();
const editorSignatures = signatures(editorGroups), offlineSignatures = signatures(offline.nets);
const edParts = editor.inventory.map(c => c.designator).sort();
const offParts = offline.components.map(c => c.designator).sort();
const edPins = [...endpointMap.values()].sort(), offPins = offline.components.flatMap(c => c.pins).sort();
const { mismatches: namedMismatches, localPrefixes } = checkNames(offline.nets, editorGroups);
const pages = specs.map((s, i) => ({ name: s.title, uuid: s.uuid, sha256: pageHashes[i] }));
const pageKeys = data => data.map(p => JSON.stringify([p.uuid, p.name])).sort();
const pageParts = parts => parts.map(c => JSON.stringify([c.page ?? specs[0].title, c.designator])).sort();
const samePages = digest(pageKeys(editor.pages)) === digest(pageKeys(pages)) &&
  digest(pageParts(editor.inventory)) === digest(pageParts(offline.components));
const values = parts => parts.map(c => JSON.stringify([c.designator, c.value])).sort();
const sameValues = digest(values(editor.inventory)) === digest(values(offline.components));
const differences = {};
for (const [key, a, b] of [['components', edParts, offParts], ['pins', edPins, offPins],
  ['endpointGroups', editorSignatures, offlineSignatures]]) {
  const left = new Set(a), right = new Set(b);
  differences[key] = { editorOnly: a.filter(x => !right.has(x)), offlineOnly: b.filter(x => !left.has(x)) };
}
const same = samePages && (!capture || sameValues) && !namedMismatches.length &&
  Object.values(differences).every(v => !v.editorOnly.length && !v.offlineOnly.length);
const report = {
  indexFilename: basename(index), indexSHA256, revision: revision || null,
  clientVersion: editor.version, completeMatch: same,
  ...(pages.length > 1 ? { pages, samePages, localPrefixes } : { page: pages[0].name, sheetSHA256: pageHashes[0] }),
  ...(capture ? { inventory: editor.inventory, sameValues } : {}),
  method: 'Editor component/pin API and Protel2 export vs offline .esch2 extraction. Pin numbers absent from Protel2 are included as singleton groups.',
  rawNetlistSHA256: hash(editor.netlist), exportedGroups: exported.length, exportedPins: listed.size,
  pinsAbsentFromExport: isolated.length, explicitNamesChecked: offline.nets.filter(n => n.name).length,
  explicitNameDifferences: namedMismatches.length,
  checks: Object.fromEntries([['components', edParts, offParts], ['pins', edPins, offPins],
    ['endpointGroups', editorSignatures, offlineSignatures]].map(([key, a, b]) => [key, {
      editorCount: a.length, offlineCount: b.length, editorSHA256: digest(a), offlineSHA256: digest(b),
      editorOnly: differences[key].editorOnly.length, offlineOnly: differences[key].offlineOnly.length
    }]))
};
if (capture && same) {
  mkdirSync(capture);
  writeFileSync(join(capture, 'editor.net'), editor.netlist);
  writeFileSync(join(capture, 'readback.json'), JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify(report, null, 2));
if (!same) {
  console.error(JSON.stringify({ differences, namedMismatches }, null, 2));
  process.exitCode = 1;
}
