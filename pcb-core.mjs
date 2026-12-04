const pcbRecords = new Set(['META', 'ATTR', 'PAD_NET', 'COMPONENT', 'NET', 'PAD', 'PANELIZE', 'DELETE_DOC']);
const footprintRecords = new Set(['META', 'PAD', 'DELETE_DOC']);

function documents(text) {
  const docs = [];
  let doc;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const split = line.indexOf('||');
    if (split === -1) throw new Error(`PCB 第 ${i + 1} 行缺少分隔符`);
    const head = JSON.parse(line.slice(0, split));
    const body = line.slice(split + 2, line.endsWith('|') ? -1 : undefined);
    if (head.type === 'DOCHEAD') {
      doc = { ...JSON.parse(body), rows: new Map() };
      docs.push(doc);
      continue;
    }
    if (!doc) throw new Error('PCB 记录缺少 DOCHEAD');
    const otherPadRecord = /^(?:PAD_|COMPONENT_)/u.test(head.type);
    if (doc.docType === 'PCB' ? !pcbRecords.has(head.type) && !otherPadRecord :
        doc.docType === 'FOOTPRINT' ? !footprintRecords.has(head.type) :
        doc.docType !== 'DEVICE' || !['META', 'DELETE_DOC'].includes(head.type)) continue;
    const data = body ? JSON.parse(body) : null;
    // In legacy PAD_NET records the instance id is shared by all its pads.
    // In 4.1 the composite record id already contains these fields.
    const legacyPad = head.type === 'PAD_NET' && !head.id.startsWith('[');
    if (legacyPad && !data) throw new Error(`第 ${i + 1} 行旧格式焊盘删除记录缺少目标`);
    const key = JSON.stringify([head.type, head.id, ...(legacyPad ? [data.padNum, data.padId] : [])]);
    if (!doc.rows.has(key) || doc.rows.get(key).ticket < head.ticket) {
      doc.rows.set(key, { ...head, data, line: i + 1 });
    }
  }
  for (const doc of docs) {
    doc.rows = [...doc.rows.values()].filter(r => r.data);
    doc.meta = doc.rows.find(r => r.type === 'META')?.data;
  }
  return docs.filter(doc => !doc.rows.some(r => r.type === 'DELETE_DOC' && r.data.isDelete));
}

function padMapping(row) {
  let componentId, number, padId;
  if (row.id.startsWith('[')) {
    const id = JSON.parse(row.id);
    if (id[0] !== 'PAD_NET' || id.length !== 4) throw new Error(`第 ${row.line} 行焊盘映射 ID 无法识别`);
    [, componentId, number, padId] = id;
  } else {
    componentId = row.id;
    number = row.data.padNum;
    padId = row.data.padId;
  }
  return { componentId, number, padId, net: row.data.padNet, line: row.line };
}

function boardIndex(index) {
  const pcbs = Object.entries(index.profile?.pcbs ?? {});
  if (pcbs.length !== 1 || Object.keys(index.profile?.boards ?? {}).length !== 1) {
    throw new Error('PCB 逻辑网络核对需要工程索引中只有一个板和一份 PCB');
  }
  const [[uuid, pcb]] = pcbs;
  if (!pcb.title || /[\\/:]/.test(pcb.title) || ['.', '..'].includes(pcb.title)) throw new Error('PCB 索引标题无效');
  if (!Object.hasOwn(index.profile.boards, pcb.board)) throw new Error('PCB 索引缺少所属板');
  return { uuid, pcb };
}

export function boardPath(index) {
  return 'pcb/' + boardIndex(index).pcb.title + '.epcb2';
}

export function extractPcbText(index, text, source) {
  const { uuid, pcb } = boardIndex(index);
  const docs = documents(text);
  const pcbDocs = docs.filter(d => d.docType === 'PCB');
  if (pcbDocs.length !== 1 || pcbDocs[0].uuid !== uuid || pcbDocs[0].meta?.board !== pcb.board) {
    throw new Error('PCB 文档 UUID 或板标识与工程索引不一致');
  }
  const rows = pcbDocs[0].rows;
  const issues = [], excluded = [], components = [];
  const refs = new Map(docs.map(d => [d.uuid, d]));
  const attrMap = Map.groupBy(rows.filter(r => r.type === 'ATTR'), r => r.data.parentId);
  const mapRows = rows.filter(r => r.type === 'PAD_NET').map(padMapping);
  const maps = Map.groupBy(mapRows, m => m.componentId);
  const instances = rows.filter(r => r.type === 'COMPONENT');
  const componentIds = new Set(instances.map(part => part.id));
  const names = new Set(), netPins = new Map(), nets = [];
  const location = line => pcb.title + '.epcb2:' + line;
  if (!instances.length) issues.push('PCB 图页没有已放置的元件');
  for (const type of new Set(rows.map(r => r.type))) {
    if (!pcbRecords.has(type)) issues.push(`PCB 含未支持的焊盘或元件记录 ${type}`);
  }
  if (rows.some(r => r.type === 'PANELIZE' && r.data.on)) issues.push('PCB 已启用拼版');
  if (rows.some(r => r.type === 'PAD')) issues.push('PCB 含独立焊盘，无法对应单个位号');
  for (const m of mapRows) {
    if (!componentIds.has(m.componentId)) issues.push(`第 ${m.line} 行焊盘映射缺少所属元件`);
  }
  for (const part of instances) {
    const attrs = new Map();
    for (const r of attrMap.get(part.id) ?? []) {
      if (attrs.has(r.data.key)) issues.push(`第 ${r.line} 行重复实例属性 ${r.data.key}`);
      attrs.set(r.data.key, r.data.value);
    }
    const designator = attrs.get('Designator');
    if (typeof designator !== 'string' || !designator.trim() || designator.includes('?') || names.has(designator)) {
      issues.push(`位号缺失、重复或未分配：${designator || part.id}`);
      continue;
    }
    names.add(designator);
    const footprintUuid = attrs.get('Footprint'), deviceUuid = attrs.get('Device');
    const footprint = refs.get(footprintUuid), device = refs.get(deviceUuid);
    if (footprint?.docType !== 'FOOTPRINT' || !footprint.meta) {
      issues.push(`${designator} 引用的封装无法解析`);
      continue;
    }
    if (deviceUuid && (device?.docType !== 'DEVICE' || !device.meta)) issues.push(`${designator} 缺少引用的器件定义`);
    if (part.data.pinSwap) issues.push(`${designator} 存在未经支持的引脚交换`);
    const pads = [];
    const masters = footprint.rows.filter(r => r.type === 'PAD');
    const byId = new Map(masters.map(r => [r.id, r]));
    const byNumber = Map.groupBy(masters, r => r.data.num);
    const assigned = new Map();
    for (const m of maps.get(part.id) ?? []) {
      const matches = byNumber.get(m.number) ?? [];
      const master = m.padId ? byId.get(m.padId) : (matches.length === 1 ? matches[0] : undefined);
      if (!master || master.data.num !== m.number || assigned.has(master.id)) {
        issues.push(`${designator} 第 ${m.line} 行焊盘编号、ID 或重复映射无法核对`);
        continue;
      }
      assigned.set(master.id, m);
    }
    const byEndpoint = new Map();
    for (const master of masters) {
      const m = assigned.get(master.id);
      const number = master.data.num;
      // An explicit empty assignment is evidence of an unassigned pad.
      // Missing instance mappings may inherit template state in other exporter versions.
      const mechanical = !number && master.data.plated === false && !!master.data.hole;
      if (mechanical && !m?.net && !master.data.netName) {
        pads.push({ number: '', net: '', padId: master.id, mechanical: true, source: location(master.line) });
        continue;
      }
      if (typeof number !== 'string' || !number || typeof m?.net !== 'string') {
        issues.push(`${designator} 焊盘 ${master.id} 缺少编号或明确的实例网络映射`);
        continue;
      }
      pads.push({ number, net: m.net, padId: master.id, source: location(m.line) });
      if (byEndpoint.has(number) && byEndpoint.get(number) !== m.net) {
        issues.push(`${designator} 的同号焊盘 ${number} 分属不同网络`);
      }
      byEndpoint.set(number, m.net);
    }
    for (const [number, name] of byEndpoint) {
      const pin = designator + '.' + number;
      if (!name) nets.push({ name: '', pins: [pin] });
      else {
        if (!netPins.has(name)) netPins.set(name, []);
        netPins.get(name).push(pin);
      }
    }
    const nonElectrical = masters.length === 0 || (pads.length === masters.length && pads.every(p => p.mechanical));
    if (nonElectrical) excluded.push({ designator, reason: '封装中没有编号电气焊盘', source: location(part.line) });
    components.push({ designator, primitiveId: part.id, deviceUuid, footprintUuid,
      device: device?.meta?.source || device?.meta?.title || null,
      footprint: footprint.meta.source || footprint.meta.title,
      footprintName: footprint.meta.title, pads, nonElectrical, source: location(part.line) });
  }
  for (const [name, pins] of netPins) nets.push({ name, pins: pins.sort() });
  return { source, board: { uuid, name: pcb.title, parentUuid: pcb.board }, components, nets, excluded,
    issues: [...new Set(issues)] };
}
