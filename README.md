# 嘉立创 EDA 原理图改版检查器

项目用于核对两份原理图工程之间的实际变化是否符合改版目标。当前可复现的结果是从已保存的真实工程读回 R1 阻值。[报名材料与验收目标](报名材料.md)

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

两个版本保留同一颗器件的身份。B 修改了原理图实例的阻值，器件库描述和采购料号 C25804 仍对应 10 kΩ。两份试验工程均只放置了一个电阻，后续的网络比较需要使用已连线的工程验收。

[客户端与保存记录](evidence/cli-and-save.json) · [重新打开后的读回记录](evidence/reopened-projects.json) · [独立复跑结果](evidence/repeat-read.json) · [快照文件清单和 SHA256](evidence/snapshot-check.json)
