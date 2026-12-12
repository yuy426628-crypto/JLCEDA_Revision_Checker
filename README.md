# 嘉立创 EDA 原理图改版检查器

硬件工程师改完原理图，准备把板交给下一位同事时，最容易漏掉哪一步？在本项目的四层板用例中，复位线上要求增加的 10 kΩ 上拉电阻已经出现在原理图，两脚也接对了，PCB 上却根本没有这颗器件。检查器从两个真实嘉立创 EDA 工程和一份改版目标，分别给出原理图结论、PCB 焊盘同步结论，并标出位号、网络和源文件行号。

[运行双页工程](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/review.html?demo=miswire) · [看四层板错网](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/review.html?case=page-wrong) · [观看演示与下载离线版](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/) · [四层板复现方法](docs/跨原理图与PCB验收.md) · [报名材料](报名材料.md)

## 不装软件也能复核

[![跨页断开与四层板错网演示，含中文旁白](demo/pages-poster.png)](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/demo/pages.mp4)

[观看 1 分 40 秒中文解说](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/demo/pages.mp4) · [查看演示数据与生成方法](demo/视频简介.md)

用新版 Edge 或 Chrome 打开[工作台](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/review.html)，或从仓库下载 [offline.html](offline.html) 后双击。离线版把检查程序、示例和实测报告放在同一个文件内，页面禁止联网请求。首次试用可以先点「运行示例」。核对自己的工程时，将两版文件夹分别拖入对应框内，或点击按钮选择目录，再填写位号、原值和目标值。

点击「保存 HTML」得到可独立打开的报告。输入页名、网络名或引脚即可筛选，点击引脚会定位关联证据。打印时报告会展开全部条目，忽略当前筛选。[打开四层板报告样例](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/report-example.html)，试试搜索 `R301.2`。还可以下载 Markdown 留档，或下载含元件和网络快照的本机检查 JSON。报告包含工程信息，分享前请复核。

## Windows 本机检查

[下载完整仓库](https://github.com/yuy426628-crypto/JLCEDA_Revision_Checker/archive/refs/heads/main.zip)并解压后，双击 [check-windows.cmd](check-windows.cmd)。启动器优先使用 PATH 中的 Node.js，也能查找已安装的 Codex 运行环境。没有可用运行环境时，直接双击同目录的 `offline.html`。

1. 把改前、改后工程文件夹依次拖入命令窗口，每次按回车确认。第一步直接回车可试跑双页误接示例。
2. 选择修改单个阻容值、保持不变或提供目标 JSON。两版都包含已放置器件的 PCB 时，可以输入 `y` 核对焊盘。
3. 选择报告存放位置。回车默认在 `%USERPROFILE%\JLCEDA-Reports` 下创建独立目录，保存 `report.html`、`report.md` 和 `report.json`。检查器只读工程文件。

需要批量执行时，可用下面的命令生成同样的三份报告。最后一个参数为尚未创建的报告目录，父目录应已存在。若目标目录已存在，程序会保留原文件并退出。

```powershell
node scripts/local-check.mjs examples/multipage/base examples/multipage/miswire goals/c1-1uf.json "$env:TEMP\JLCEDA-C1-review"
```

**两份工程的图页文件完全相同，连接也会改变。** [试跑关闭跨页标签的案例](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/review.html?demo=local)，查看第二页的滤波电容如何脱离第一页的分压输出。再[对照全局网络标识](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/review.html?demo=global)，同样关掉跨页标签时，连接仍然成立。[五份双页完整工程与编辑器读回](docs/跨页网络验证.md)

## 先看一个漏改案例

在浏览器工作台选择「漏放器件 · 新增复位上拉 R301」并打开实测报告。位号 R301 的两只引脚分别接到 3V3 和 NRST，原理图目标符合，PCB 清单中找不到 R301，总结论为偏离。工作台也可以直接选择自己电脑上的两份工程目录，所有工程解析和对比均在浏览器本机完成。CLI 和网页共用同一套判定代码。[嘉立创编辑器独立读回](evidence/cross-domain/readbacks.json)

## 运行检查器

使用 Node.js 24，在项目根目录运行以下命令。命令行使用 Node.js 标准库，可离线读取已保存的工程。每个工程参数可以是 `.eprj3` 索引、完整工程目录或只包装这一工程的一层目录。请保留索引和同目录的 `sch` 等子目录。

```powershell
node check.mjs examples/divider/base examples/divider/value goals/r1-22k.json
node check.mjs examples/divider/base examples/divider/miswire goals/r1-22k.json
node check.mjs examples/divider/base examples/divider/move goals/unchanged.json
node check.mjs examples/capacitor/base examples/capacitor/changed goals/c1-1uf.json
node check.mjs examples/multipage/base examples/multipage/miswire goals/c1-1uf.json
node check.mjs examples/multipage/base examples/multipage/local goals/unchanged.json
```

报告写到标准输出。在 PowerShell 7 中可在命令末尾加 `> report.md` 保存报告，随后用 `$LASTEXITCODE` 查看状态。退出码 0 为符合，1 为偏离，2 为证据不足或命令参数错误。使用 `node --test` 可运行自动验收和规则测试。

两份工程均有已放置元件的 PCB 时，加 `--pcb` 可同时检查改版是否同步到板。目标除了阻容改值，还支持 `rewires` 指定已有引脚的起止网络、`additions` 指定一颗新电阻或电容的目标值和全部引脚网络。两类拓扑目标使用基准中可唯一识别的具名网络。程序同时比较其余受检引脚，检查有没有连带改错。[改接目标](goals/r7-swap.json) · [新增上拉目标](goals/r301-pullup.json)

## 目标验收表

[在线观看演示](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/) · [下载 MP4](demo/原理图改版检查演示.mp4) · [仅改阻值报告](evidence/reports/value.md) · [误接线报告](evidence/reports/miswire.md) · [移动元件报告](evidence/reports/move.md) · [电容改值报告](evidence/reports/capacitor.md)

| 案例 | 对照目标 | 应观察到的结果 |
|---|---|---|
| 仅改阻值 | 仅允许 R1 从 10 kΩ 变为 22 kΩ | 符合。报告列出两个实例原始值，连接分组一致 |
| 改值并误接 | 同上 | 偏离。R1 改值成功，测试点 TP1 的 1 脚从 OUT 接到了 GND |
| 只调整图形 | 元件参数、引脚连接保持原样 | 符合。工程有图形变化，电气差异为零 |
| P2 的 C1 改为 1 µF 并误接电源 | 只允许改容值 | 偏离。C1.1 从 P1 的 OUT 改接 VIN |
| 只关闭普通标签的跨页连接 | 受检参数与连接保持原样 | 偏离。OUT 与 GND 的端点分组均出现分离 |
| 在 P2 增加上拉电阻，PCB 第 2 脚误接地 | 新增 R301，两脚接 3V3、NRST | 原理图符合，PCB 偏离。R301.2 实际接 GND |
| 电容跨单位改值 | 只允许 C1 从 100 nF 变为 1 µF | 符合。两份重开的工程分别读出 `100nF` 和 `1µF` |
| 基准工程与自身比较，仍要求改值 | 必须把 R1 改为 22 kΩ | 偏离。报告列出漏改项 |
| 工程不完整、单位无法识别或位号重复 | 任一合法目标 | 证据不足，报告给出原因 |

目标文件中的 `changes` 是必须发生的变化列表，空列表表示保持电气设计。支持电阻和电容实例的 `Value`，可在一个目标中指定多只器件，按各自物理量换算单位。其他受检属性按原始值比较。网络按连接到一起的“位号.引脚号”集合比较，网名用于展示，坐标和导线绘制顺序不会直接计为改版差异。[电阻目标](goals/r1-22k.json) · [电容目标](goals/c1-1uf.json) · [电容编辑器读回](evidence/capacitor/readback.json)

需要回查图页时，在 `check.mjs` 后加 `--json`。报告内的 `before.components` 和 `after.components` 保留每个元件的位号、值、引脚和实例记录所在的图页行号；`nets` 列出各个电气分组。JSON 和 Markdown 使用同一判定结果及退出码。

## 适用范围与证据

另在嘉立创公开的 Prompt Badge 工程上进行外部样例验证。离线提取的 294 个元件、717 个引脚和 98 个端点分组与独立编辑器参照一致。[大型工程验证、已修复问题与复现步骤](docs/公开工程验证.md)

支持同一原理图下位号唯一的单页或多张平级图页。双页四层板同步版有 295 个元件、719 个引脚、98 个端点分组，PCB 共核对 721 个物理焊盘。PCB 核对要求单板且编号可对应。层次图块、装配变体、未验证的页内网络到 PCB 页号映射会返回「证据不足」。物理铜箔连通性、DRC 和替代封装的异号映射需另行核验。[分压基准网表](evidence/divider/base/editor.net) · [双页原理图核验](evidence/cross-domain/page-synced-netlist.json) · [全板 721 个物理焊盘核验](evidence/cross-domain/page-synced-pcb.json)

从源代码更新离线版可运行 `node scripts/build-offline.mjs`。持续集成会重建离线版和五份完整双页工程，核对文件内容，再用固定版本的公开板重跑八份 PCB 改版报告。

## 复现 R1 读回试验

实测环境为 Windows、PowerShell 7 和嘉立创 EDA 专业版 4.1.100。启动桌面客户端，确保 PowerShell 能找到 `lceda-pro.exe`。保留 A、B 各自的完整工程目录，图页和配置文件与 `.eprj3` 索引一起使用。

在 PowerShell 中运行以下命令。脚本为每个工程创建独立后台会话，检查实际打开的路径，在 P1 图页按位号定位 R1，读取 `otherProperty.Value`，并关闭本次创建的会话。

```powershell
Set-Location 'D:\Competitions\JLCEDA_Revision_Checker'
foreach ($version in 'A', 'B') {
    $index = Get-ChildItem "examples/R1/$version" -Recurse -Filter '*.eprj3' -File
    $record = & ./evidence/read-r1.ps1 -ProjectPath $index.FullName | ConvertFrom-Json
    [pscustomobject]@{
        Version = $version
        Page = $record.readback.page
        Designator = $record.readback.designator
        Value = $record.readback.rawValue
        PrimitiveId = $record.readback.primitiveId
    }
}
```

| 版本 | 图页 | 位号 | 实测原始值 | 图元 ID |
|---|---|---|---|---|
| A | P1 | R1 | `10kΩ` | `4fedfd35880618f7` |
| B | P1 | R1 | `22kΩ` | `4fedfd35880618f7` |

两个版本保留同一颗器件的身份。B 修改了原理图实例的阻值，器件库描述和采购料号 C25804 仍对应 10 kΩ。这两份单电阻工程用于核对参数读回。上面的分压电路案例用于核对引脚连接。

[客户端与保存记录](evidence/cli-and-save.json) · [重新打开后的读回记录](evidence/reopened-projects.json) · [独立复跑结果](evidence/repeat-read.json) · [快照文件清单和 SHA256](evidence/snapshot-check.json)

参赛话题：#嘉立创EDA AI生态热身赛

[嘉立创 EDA 官方赛事页](https://oshwhub.com/activities/ai-hardware-tool-ecosystem)
