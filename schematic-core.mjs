export function schematicSheets(project) {
  const sheets = Object.entries(project.profile?.sheets ?? {});
  if (!sheets.length) throw new Error('工程索引中没有原理图页');
  const schematicUuid = sheets[0][1]?.schematic_uuid;
  const schematic = project.profile.schematics?.[schematicUuid];
  if (!schematic || Object.keys(project.profile.schematics).length !== 1 ||
      sheets.some(([, sheet]) => sheet?.schematic_uuid !== schematicUuid)) {
    throw new Error('仅支持同一张原理图下的平级图页，无法合并多原理图或多板工程');
  }
  if (Object.keys(project.profile.blockSymbols ?? {}).length) {
    throw new Error('工程含层次图块，无法确认跨层网络');
  }
  const across = project.config?.settings?.UNIVERSAL?.data?.netLabelCrossPageConnection;
  if (sheets.length > 1 && typeof across !== 'boolean') {
    throw new Error('缺少明确的跨页网络标签设置 netLabelCrossPageConnection');
  }
  const paths = new Set();
  return sheets.sort((a, b) => (a[1].zIndex ?? 0) - (b[1].zIndex ?? 0)).map(([uuid, sheet]) => {
    if (!uuid || sheet.uuid !== uuid || schematic.uuid !== schematicUuid) {
      throw new Error('工程索引的原理图或图页 UUID 不一致');
    }
    for (const name of [schematic.name, sheet.title]) {
      if (typeof name !== 'string' || !name.trim() || /[\\/:\x00-\x1f]|[. ]$/u.test(name)) {
        throw new Error('工程索引中的原理图目录或图页名无效');
      }
    }
    const fileName = sheet.title + '.esch2';
    const path = ['sch', schematic.name, fileName].join('/');
    if (paths.has(path.toLowerCase())) throw new Error('工程索引中有重名图页 ' + fileName);
    paths.add(path.toLowerCase());
    return { uuid, schematicUuid, title: sheet.title, path, fileName, local: across === false };
  });
}

function parseSheet(text, uuid) {
  const docs = [];
  let doc;
  for (const [offset, line] of text.replace(/^\uFEFF/, '').split(/\r?\n/u).entries()) {
    if (!line.trim()) continue;
    const separator = line.indexOf('||');
    if (separator < 0) throw new Error(`图页第 ${offset + 1} 行格式无效`);
    const header = JSON.parse(line.slice(0, separator).trim());
    const body = line.slice(separator + 2, line.endsWith('|') ? -1 : undefined);
    const data = body ? JSON.parse(body) : null;
    if (header.type === 'DOCHEAD') {
      doc = { ...data, current: new Map(), records: [], attrs: new Map() };
      docs.push(doc);
    } else if (!doc) {
      throw new Error('图页记录缺少 DOCHEAD');
    } else if (doc.docType === 'SYMBOL' || doc.docType === 'SCH_PAGE' || header.type === 'META') {
      const key = header.type + ':' + header.id;
      if (!doc.current.has(key) || doc.current.get(key).ticket < header.ticket) {
        doc.current.set(key, { ...header, data, line: offset + 1 });
      }
    }
  }
  for (const doc of docs) {
    doc.records = [...doc.current.values()].filter(record => record.data);
    for (const { type, data, line } of doc.records) {
      if (type === 'ATTR') {
        if (!doc.attrs.has(data.parentId)) doc.attrs.set(data.parentId, new Map());
        const attrs = doc.attrs.get(data.parentId);
        if (attrs.has(data.key) && doc.docType === 'SCH_PAGE') {
          throw new Error(`图页第 ${line} 行存在重复的实例属性 ${data.key}`);
        }
        attrs.set(data.key, data.value);
      }
    }
  }
  const pages = docs.filter(d => d.docType === 'SCH_PAGE');
  if (pages.length !== 1 || pages[0].uuid !== uuid) throw new Error('工程索引与图页 UUID 不一致');
  return { docs, page: pages[0] };
}

// A rotated pin and its saved wire can differ by a few floating-point units
// (e.g. 1455 vs 1454.9999999999998). Recover the nearby decimal coordinate only
// at machine precision. Do not snap an intentional small gap to the EDA grid.
function cleanCoordinate(value) {
  const decimal = Math.round(value * 1e6) / 1e6;
  const tolerance = Math.min(1e-9, 4 * Number.EPSILON * Math.max(1, Math.abs(value)));
  return Math.abs(value - decimal) <= tolerance ? decimal : value;
}

// Pins and orthogonal wire vertices share a coordinate system. A bare crossing of
// two segment interiors does not introduce a vertex or an electrical junction.
class Connections {
  points = new Map();
  parents = new Map();
  segments = [];
  pins = new Map();
  labels = new Map();

  constructor(localPage) {
    this.localPage = localPage;
  }

  point(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('网络中有无效坐标');
    x = cleanCoordinate(x);
    y = cleanCoordinate(y);
    const key = x + ',' + y;
    if (!this.points.has(key)) {
      this.points.set(key, [x, y]);
      this.parents.set(key, key);
    }
    return key;
  }

  root(key) {
    while (this.parents.get(key) !== key) {
      this.parents.set(key, this.parents.get(this.parents.get(key)));
      key = this.parents.get(key);
    }
    return key;
  }

  connect(a, b) {
    this.parents.set(this.root(a), this.root(b));
  }

  label(point, name, global = false) {
    if (typeof name !== 'string' || !name.trim()) return;
    // Scope belongs to each label, not to the spelling of a net anywhere else.
    const page = global ? null : this.localPage;
    const key = JSON.stringify([page, name]);
    if (this.labels.has(key)) this.connect(point, this.labels.get(key).point);
    this.labels.set(key, { point, name, page });
  }

  wire(paths, name) {
    if (!Array.isArray(paths) || !paths.length) throw new Error('导线缺少可读的线段坐标');
    for (const path of paths) {
      if (!Array.isArray(path) || path.length < 4 || path.length % 2) throw new Error('导线坐标不完整');
      let last = this.point(path[0], path[1]);
      this.label(last, name);
      for (let i = 2; i < path.length; i += 2) {
        const next = this.point(path[i], path[i + 1]);
        this.segments.push([last, next]);
        this.connect(last, next);
        last = next;
      }
    }
  }

  groups(issues) {
    for (const [from, to] of this.segments) {
      const [x1, y1] = this.points.get(from);
      const [x2, y2] = this.points.get(to);
      for (const [key, [x, y]] of this.points) {
        if (x < Math.min(x1, x2) || x > Math.max(x1, x2) ||
            y < Math.min(y1, y2) || y > Math.max(y1, y2)) continue;
        if ((x2 - x1) * (y - y1) === (y2 - y1) * (x - x1)) this.connect(from, key);
      }
    }
    const groups = new Map();
    for (const [pin, point] of this.pins) {
      const key = this.root(point);
      if (!groups.has(key)) groups.set(key, { name: '', pins: [] });
      groups.get(key).pins.push(pin);
    }
    for (const { name, point, page } of this.labels.values()) {
      const group = groups.get(this.root(point));
      if (!group) continue;
      const qualified = page ? page + '::' + name : name;
      if (group.name && group.name !== qualified) issues.push(`同一电气连接有多个网络名 ${group.name}、${qualified}`);
      group.name = qualified;
      if (page) Object.assign(group, { localName: name, page });
    }
    return [...groups.values()].map(group => ({ ...group, pins: group.pins.sort() }));
  }
}

const internalAttributes = new Set([
  'Designator', 'Value', 'Symbol', 'Device', 'Footprint', 'Name', 'Unique ID',
  'Reuse Block', 'Group ID', 'Channel ID', 'NET'
]);
const graphicalRecords = new Set([
  'META', 'ATTR', 'CANVAS', 'TEXT', 'RECT', 'POLY', 'POLYGON', 'CIRCLE',
  'ELLIPSE', 'ARC', 'BEZIER', 'IMAGE', 'COMPONENT', 'WIRE', 'LINE', 'ELE_PLACEHOLDER'
]);

function pinPoint(net, instance, pin) {
  if (instance.yAxisDirection !== 'up' || pin.yAxisDirection !== 'up') {
    throw new Error('引脚坐标方向待验证');
  }
  const turn = ((instance.rotation ?? 0) % 360 + 360) % 360;
  let { x, y } = pin;
  if (![instance.x, instance.y, x, y].every(Number.isFinite)) throw new Error('元件或引脚缺少有效坐标');
  if (turn === 90) [x, y] = [-y, x];
  else if (turn === 180) [x, y] = [-x, -y];
  else if (turn === 270) [x, y] = [y, -x];
  else if (turn !== 0) throw new Error('引脚旋转角度超出直角旋转范围');
  return net.point(instance.x + (instance.isMirror ? -x : x), instance.y + y);
}

function readPage({ uuid, fileName, schematicUuid, title, local }, text) {
  const { docs, page } = parseSheet(text, uuid);
  const meta = page.records.find(r => r.type === 'META')?.data;
  if (meta?.schematic !== schematicUuid || meta.title !== title) throw new Error('图页名称或所属原理图与索引不符');
  const symbols = new Map(docs.filter(d => d.docType === 'SYMBOL').map(d => [d.uuid, d]));
  const libraryMeta = new Map(docs.filter(d => ['FOOTPRINT', 'DEVICE'].includes(d.docType))
    .map(d => [d.uuid, d.records.find(r => r.type === 'META')?.data]));
  const issues = [];
  const components = [];
  const seen = new Set();
  const net = new Connections(local ? title : null);
  // 4.1 stores LINE children by WIRE id; older exports use WIRE.dots.
  const wireSegments = new Map(page.records.filter(r => r.type === 'WIRE').map(r => [r.id, []]));
  for (const { type, data, line } of page.records) {
    if (type !== 'LINE' || !data.lineGroup) continue;
    const segments = wireSegments.get(data.lineGroup);
    if (!segments) issues.push(`第 ${line} 行的线段找不到所属导线`);
    else segments.push([data.startX, data.startY, data.endX, data.endY]);
  }
  for (const r of page.records) {
    if (!graphicalRecords.has(r.type)) issues.push(`图页包含未支持的图元 ${r.type}（第 ${r.line} 行）`);
    const attrs = page.attrs.get(r.id) ?? new Map();
    if (r.type === 'WIRE') {
      net.wire(r.data.dots ?? wireSegments.get(r.id), attrs.get('NET'));
      continue;
    }
    if (r.type !== 'COMPONENT') continue;
    const symbol = symbols.get(attrs.get('Symbol'));
    const symbolType = symbol?.records.find(row => row.type === 'META')?.data.docType;
    if ([20, 21].includes(symbolType)) continue; // Sheet frame and non-electrical graphics.
    const designator = attrs.get('Designator');
    if (![2, 18].includes(symbolType)) {
      issues.push(`图元 ${designator || r.id} 缺少可解析的普通器件或网络标识符号`);
      continue;
    }
    if (symbolType === 2 && (typeof designator !== 'string' || !designator.trim() || seen.has(designator) || designator.includes('?'))) {
      issues.push(`位号缺失、未分配或重复：${designator || r.id}`);
      continue;
    }
    const pinRows = symbol.records.filter(row => row.type === 'PIN' && row.data.partId === r.data.partId);
    if (!pinRows.length) issues.push(`无法确定 ${designator || r.id} 的引脚`);
    const pins = [];
    for (const pin of pinRows) {
      if (!pin.data.display) issues.push(`符号 ${designator || r.id} 含可见性未经验证的引脚 ${pin.id}`);
      const point = pinPoint(net, r.data, pin.data);
      if (symbolType === 18) {
        const name = attrs.get('Global Net Name') ?? attrs.get('NET');
        if (!name || pinRows.length !== 1) issues.push(`网络标识 ${r.id} 缺少唯一连接点或网名`);
        net.label(point, name, true);
        continue;
      }
      const override = page.attrs.get(r.id + '-' + pin.id) ?? page.attrs.get(r.id + pin.id);
      const pinNumber = override?.get('Pin Number') ?? override?.get('NUMBER') ?? symbol.attrs.get(pin.id)?.get('Pin Number');
      const endpoint = designator + '.' + pinNumber;
      if (!pinNumber || net.pins.has(endpoint)) {
        issues.push(`${designator} 引脚号缺失或重复（符号引脚 ${pin.id}）`);
        continue;
      }
      net.pins.set(endpoint, point);
      pins.push(endpoint);
    }
    if (symbolType === 2) {
      seen.add(designator);
      const value = attrs.get('Value') ?? null;
      if (/^R\d+$/i.test(designator) && !value) issues.push(`${designator} 缺少实例 Value`);
      const attributes = Object.fromEntries([...attrs].filter(([k]) => !internalAttributes.has(k)));
      // Convert local UUID bindings into portable component/footprint identities.
      const device = libraryMeta.get(attrs.get('Device'));
      if (!device) issues.push(`${designator} 缺少引用的器件定义`);
      else attributes.Device = device.source || device.title;
      const footprintId = attrs.get('Footprint') || device?.attributes?.Footprint;
      if (footprintId) {
        const footprint = libraryMeta.get(footprintId);
        if (!footprint) issues.push(`${designator} 缺少引用的封装定义`);
        else attributes.Footprint = footprint.source || footprint.title;
      }
      components.push({ designator, value, attributes, pins: pins.sort(), source: fileName + ':' + r.line,
        uid: attrs.get('Unique ID') });
    }
  }
  if (docs.some(d => ['INSTANCE', 'VARIANT'].includes(d.docType))) issues.push('工程包含未支持的实例或变体覆盖');
  return { components, nets: net.groups(issues), issues };
}

// Parse and release one page at a time. Never share geometric coordinates or
// implicit (unnamed) networks between pages, even if their drawings overlap.
export function schematicReader(project, source) {
  const sheets = schematicSheets(project);
  const boardUuid = project.profile.schematics[sheets[0].schematicUuid].board;
  const components = [], nets = [], issues = [], pages = [];
  const refs = new Map(), ids = new Map(), named = new Map();
  const directory = sheets[0].path.slice(0, -sheets[0].fileName.length);
  function checkDirectory(files) {
    const expected = new Set(sheets.map(s => s.fileName));
    for (const name of files) {
      if (/\.evar$/iu.test(name)) throw new Error('图页包含尚未支持的装配变体 ' + name);
      if (/\.esch2$/iu.test(name) && !expected.delete(name)) throw new Error('发现未索引或重复的图页 ' + name);
    }
    if (expected.size) throw new Error('工程缺少图页 ' + [...expected].join('、'));
  }
  function append(sheet, text) {
    if (sheets[pages.length] !== sheet) throw new Error('读取的图页与工程索引不符');
    let data;
    try { data = readPage(sheet, text); }
    catch (error) { throw new Error(sheet.fileName + '：' + error.message); }
    const { title: page, fileName } = sheet;
    pages.push({ name: page, fileName, componentCount: data.components.length });
    for (const problem of data.issues) issues.push(fileName + '：' + problem);
    for (const { uid, ...part } of data.components) {
      const key = part.designator.toUpperCase();
      if (refs.has(key)) issues.push(`位号 ${part.designator} 重复出现于 ${refs.get(key)} 和 ${part.source}`);
      refs.set(key, part.source);
      if (uid && ids.has(uid)) issues.push(`元件 Unique ID 重复出现于 ${ids.get(uid)} 和 ${part.source}`);
      if (uid) ids.set(uid, part.source);
      if (sheets.length > 1) part.page = page;
      components.push(part);
    }
    for (const group of data.nets) {
      const found = named.get(group.name);
      if (found && (found.page || group.page)) {
        issues.push('局部网名与其他网络标识冲突 ' + group.name);
      } else if (found) {
        for (const pin of group.pins) found.pins.push(pin);
        continue;
      }
      nets.push(group);
      if (group.name) named.set(group.name, group);
    }
  }
  function finish() {
    if (pages.length !== sheets.length) throw new Error('原理图页未全部读取');
    if (!components.length) issues.push('图页中没有可供比较的元件');
    for (const group of nets) group.pins.sort();
    return { source, boardUuid, components, nets, issues: [...new Set(issues)], pages,
      netLabelCrossPageConnection: !sheets[0].local };
  }
  return { sheets, directory, checkDirectory, append, finish };
}

// Single-text callers must never accidentally accept a partial project.
export function schematicSheet(project) {
  const sheets = schematicSheets(project);
  if (sheets.length !== 1) throw new Error('多页工程需要逐页读取全部图页');
  return sheets[0];
}

export function extractSchematicText(project, text, source) {
  const reader = schematicReader(project, source);
  reader.append(reader.sheets[0], text);
  return reader.finish();
}
