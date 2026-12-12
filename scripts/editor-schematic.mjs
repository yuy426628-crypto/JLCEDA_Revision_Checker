// Executed inside the editor. Reads a fresh, explicitly path-bound session.
export async function readEditor() {
  const sleep = () => new Promise(resolve => setTimeout(resolve, 250));
  let project, pages;
  for (let i = 0; i < 120; i++) {
    project = await eda.dmt_Project.getCurrentProjectInfo();
    pages = (project?.data || []).flatMap(b => b.schematic?.page || []);
    if (pages.length) break;
    await sleep();
  }
  if (!pages.length) throw new Error('编辑器未读取到原理图页');
  const inventory = [];
  for (const page of pages) {
    await eda.dmt_EditorControl.openDocument(page.uuid);
    let doc;
    for (let i = 0; i < 120; i++) {
      doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
      if (doc?.uuid === page.uuid && doc.parentProjectUuid === project.uuid) break;
      await sleep();
    }
    if (doc?.uuid !== page.uuid || doc.parentProjectUuid !== project.uuid) throw new Error('图页校验失败');
    for (const c of await eda.sch_PrimitiveComponent.getAll()) {
      const id = c.getState_Designator();
      if (!id) continue;
      const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId());
      inventory.push({ designator: id, page: page.name, value: c.getState_OtherProperty()?.Value ?? null,
        pins: pins.map(p => p.getState_PinNumber()) });
    }
  }
  const file = await eda.sch_ManufactureData.getNetlistFile('independent-verification', 'Protel2');
  return { version: eda.sys_Environment.getEditorCurrentVersion(), pages: pages.map(p => ({ name: p.name, uuid: p.uuid })),
    inventory, netlist: await file.text() };
}

export function parseNets(text, endpointMap) {
  if (!text.startsWith('PROTEL NETLIST 2.0')) throw new Error('导出内容不是 PROTEL NETLIST 2.0');
  const nets = [], listed = new Set();
  const lines = text.replaceAll('\r', '').split('\n');
  let inComponent = false;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '[') inComponent = true;
    if (lines[i] === ']') inComponent = false;
    if (inComponent || lines[i] !== '(') continue;
    const name = lines[++i].trim(), pins = [];
    while (++i < lines.length && lines[i] !== ')') {
      const token = lines[i].trim().split(/\s+/, 1)[0];
      const pin = endpointMap.get(token);
      if (!pin || listed.has(pin)) throw new Error('网表中出现未知或重复端点：' + token);
      listed.add(pin);
      pins.push(pin);
    }
    if (i === lines.length || !pins.length) throw new Error('网表网络段不完整');
    nets.push({ name, pins: pins.sort() });
  }
  return { nets, listed };
}

// The editor assigns a numeric prefix to local labels. Its ordinal is not
// the sheet zIndex. Prove a bijection by exact endpoint set, then check the
// complete suffix, the page-to-prefix mapping and its inverse.
export function checkNames(offline, editorGroups) {
  const signature = group => JSON.stringify([...group.pins].sort());
  const names = new Map(editorGroups.map(n => [signature(n), n.name]));
  const byPage = new Map(), byPrefix = new Map(), mismatches = [];
  for (const net of offline) {
    if (!net.name) continue;
    const actual = names.get(signature(net));
    if (!net.page) {
      if (actual !== net.name) mismatches.push({ ...net, actual });
      continue;
    }
    const prefix = actual?.match(/^\$\d+\$/u)?.[0];
    if (!prefix || actual.slice(prefix.length) !== net.localName ||
        (byPage.has(net.page) && byPage.get(net.page) !== prefix) ||
        (byPrefix.has(prefix) && byPrefix.get(prefix) !== net.page)) {
      mismatches.push({ ...net, actual });
      continue;
    }
    byPage.set(net.page, prefix);
    byPrefix.set(prefix, net.page);
  }
  return { mismatches, localPrefixes: Object.fromEntries(byPage) };
}
