# 嘉立创 EDA 原理图改版检查器

学生或工程师改完原理图后，给出改前工程、改后工程和一份修改目标，即可检查指定的电阻或电容是否改对，以及其他元件参数或引脚连接是否被意外改动。程序输出中文 Markdown 报告，可选 JSON 供 CI 或其他程序读取。参赛赛道为工具生态赛道。[报名材料](报名材料.md) · [研发目标与验收指标](docs/银奖立项目标.md)

## 运行检查器

安装 Node.js（实测 v24.22.3），在项目根目录运行以下命令。程序使用 Node.js 标准库，可离线读取已保存的工程。每个工程参数可以是 `.eprj3` 索引、完整工程目录或只包装这一工程的一层目录。请保留索引和同目录的 `sch` 等子目录。

```powershell
node check.mjs examples/divider/base examples/divider/value goals/r1-22k.json
node check.mjs examples/divider/base examples/divider/miswire goals/r1-22k.json
node check.mjs examples/divider/base examples/divider/move goals/unchanged.json
node check.mjs examples/capacitor/base examples/capacitor/changed goals/c1-1uf.json
```

报告写到标准输出。在 PowerShell 7 中可在命令末尾加 `> report.md` 保存报告，随后用 `$LASTEXITCODE` 查看状态。退出码 0 为符合，1 为偏离，2 为证据不足或命令参数错误。使用 `node --test` 可运行自动验收和规则测试。

## 目标验收表

[在线观看演示](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/) · [下载 MP4](demo/原理图改版检查演示.mp4) · [仅改阻值报告](evidence/reports/value.md) · [误接线报告](evidence/reports/miswire.md) · [移动元件报告](evidence/reports/move.md) · [电容改值报告](evidence/reports/capacitor.md)

| 案例 | 对照目标 | 应观察到的结果 |
|---|---|---|
| 仅改阻值 | 仅允许 R1 从 10 kΩ 变为 22 kΩ | 符合。报告列出两个实例原始值，连接分组一致 |
| 改值并误接 | 同上 | 偏离。R1 改值成功，测试点 TP1 的 1 脚从 OUT 接到了 GND |
| 只调整图形 | 元件参数、引脚连接保持原样 | 符合。工程有图形变化，电气差异为零 |
| 电容跨单位改值 | 只允许 C1 从 100 nF 变为 1 µF | 符合。两份重开的工程分别读出 `100nF` 和 `1µF` |
| 基准工程与自身比较，仍要求改值 | 必须把 R1 改为 22 kΩ | 偏离。报告列出漏改项 |
| 工程不完整、单位无法识别或位号重复 | 任一合法目标 | 证据不足，报告给出原因 |

目标文件中的 `changes` 是必须发生的变化列表，空列表表示保持电气设计。支持电阻和电容实例的 `Value`，可在一个目标中指定多只器件，按各自物理量换算单位。其他受检属性按原始值比较。网络按连接到一起的“位号.引脚号”集合比较，网名用于展示，坐标和导线绘制顺序不会直接计为改版差异。[电阻目标](goals/r1-22k.json) · [电容目标](goals/c1-1uf.json) · [电容编辑器读回](evidence/capacitor/readback.json)

需要回查图页时，在 `check.mjs` 后加 `--json`。报告内的 `before.components` 和 `after.components` 保留每个元件的位号、值、引脚和实例记录所在的图页行号；`nets` 列出各个电气分组。JSON 和 Markdown 使用同一判定结果及退出码。

## 适用范围与证据

另在嘉立创公开的 Prompt Badge 工程上进行外部样例验证。离线提取的 294 个元件、717 个引脚和 98 个端点分组与独立编辑器参照一致。[大型工程验证、已修复问题与复现步骤](docs/公开工程验证.md)

支持位号唯一的单页文件夹工程。示例中的分压电路包含 R1、R2 和 TP1，基准 OUT 网络由 R1.2、R2.1、TP1.1 构成。每个快照附有保存后从编辑器独立导出的 PROTEL 网表，可与检查器结果逐脚核对。PCB 布局、实物选型和多页层次连接超出首版范围。[基准网表](evidence/divider/base/editor.net)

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
