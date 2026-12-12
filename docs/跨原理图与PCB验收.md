# 工程改版如何验收到 PCB 焊盘

**立项目标**　让复核人拿到改前工程、改后工程和改版目标，就能回答三个问题：要求的修改是否落实到原理图，PCB 的器件和焊盘是否同步，本次又引入了哪些意外变化。浏览器支持本机目录检查和位号筛选，命令行输出中文报告或可自动判断退出码的 JSON。[浏览器工作台](https://yuy426628-crypto.github.io/JLCEDA_Revision_Checker/review.html)

项目沿用已报名的工具生态赛道，以赛事最高奖（特等奖）为研发目标。现阶段可以复核公开板上的改版检出能力。下一项验收是由独立工程师用其有权提供的另一块板预先封存改动真值，记录正确检出、误报、漏报和人工复核耗时。执行时分别记录工具耗时与工程师用时。[独立使用验收方法](银奖立项目标.md)

## 四层板上的两个工程任务

数据来自嘉立创公开的 Prompt Badge 四层板，固定在提交 `84560a02a06ae3804fc7fb548f816f890463e947`。案例是在完整副本中人为设置的受控改动。原板并没有以下故障。[上游工程](https://github.com/easyeda/using-easyeda-cli-to-design-pcb-with-ai/tree/84560a02a06ae3804fc7fb548f816f890463e947/board/rev3-4layer)

1. 在复位线上新增一颗 10 kΩ 上拉 R301，两脚分别接电源 3V3 和复位信号 NRST。检查器需要确认阻值、两脚连接、PCB 器件是否存在以及其余引脚连接是否保持。
2. 在各副本旋转已有 R7，互换两个编号端点对应的网。普通无极性电阻对调两脚的电路功能通常相同，这里特意使用明确的逐脚改版目标，检验工具能否区分旧分配、已同步分配和完全错误的第三个网。

| 改后副本 | 原理图 | PCB 的实际状态 | 联合结论 |
|---|---|---|---|
| missing-part | R301 为 10 kΩ，两脚分别接 3V3、NRST | PCB 查到 0 个 R301 | 偏离 |
| added-synced | 与 missing-part 的原理图逐字节相同 | 板上有 R301，两焊盘均接对，可比端点从 717 增至 719 | 符合 |
| synced | R7.1 接 NRST，R7.2 接 3V3 | 两只焊盘均分配到目标网 | 符合 |
| stale | 同上 | R7.1 仍接 3V3，R7.2 仍接 NRST | 偏离 |
| wrong | 同上 | R7.1 正确，R7.2 错接 GND | 偏离 |
| page-missing | 原始 P1 不变，在新图页 P2 增加 R301 | 缺少 R301 | 偏离 |
| page-wrong | P2 上 R301.2 接 NRST | R301.2 错接 GND | 偏离 |
| page-synced | 与上两例的两张图页逐字节相同 | R301.1 接 3V3，R301.2 接 NRST | 符合 |

每份工程单独用嘉立创 EDA 专业版 4.1.100 重新打开。原理图由编辑器导出 Protel2 网表，PCB 使用编辑器的器件和物理焊盘查询接口。基准有 294 个原理图元件、717 个可比编号端点；PCB 另有一个无电气焊盘的图形实例。295 个 PCB 实例、719 个物理焊盘的身份和网络已经逐一与独立接口匹配。一个编号可对应多个物理焊盘。[各副本原始读回与文件指纹](../evidence/cross-domain/readbacks.json) · [基准全板核验](../evidence/public-board/verify-pcb.json)

## 在自己的机器上复现

需要 Git、Node.js 24 和本项目仓库。以下 PowerShell 命令在本项目根目录执行，将使用一次性生成的新目录。固定版本的上游板文件在本机下载。仓库内保留改动脚本和读回证据。

```powershell
$trial = Join-Path ([System.IO.Path]::GetTempPath()) ('jlceda-eco-' + [guid]::NewGuid())
$upstream = Join-Path $trial 'upstream'
$cases = Join-Path $trial 'cases'
New-Item -Type Directory -Path $trial | Out-Null
git clone https://github.com/easyeda/using-easyeda-cli-to-design-pcb-with-ai.git $upstream
git -C $upstream checkout --detach 84560a02a06ae3804fc7fb548f816f890463e947
node scripts/create-cross-cases.mjs (Join-Path $upstream 'board/rev3-4layer') $cases
node check.mjs --pcb "$cases/base/rev3-4layer" "$cases/missing-part/rev3-4layer" goals/r301-pullup.json
node check.mjs --pcb --json "$cases/base/rev3-4layer" "$cases/wrong/rev3-4layer" goals/r7-swap.json
node check.mjs --pcb "$cases/base" "$cases/page-wrong" goals/r301-pullup.json
node scripts/report-eco.mjs $cases (Join-Path $trial 'reports')
```

最后一条命令把正常 CLI 输出逐项与已保存的独立编辑器读数对照。需要重新取得编辑器读数时，在 Windows 启动专业版并让 PowerShell 能调用 `lceda-pro.exe`，运行 `node scripts/verify-cross-cases.mjs $cases`。要检查基准全板，运行 `node scripts/verify-editor-pcb.mjs "$cases/base/rev3-4layer/prompt-badge-4layer.eprj3"`。

## 怎么读结论

报告分别记录本次新增偏差、沿用的历史差异、已修复差异和无法验证的映射。比如漏放上拉时仍能核对旧的 717 个端点，但新电阻的两个引脚在板上都没有对应焊盘。报告保留改后原理图的实例行号，可直接回查。空 PCB、装配变体、位号或编号映射不明确等情况返回「证据不足」。[漏放器件报告](../evidence/eco/missing-part.json) · [单焊盘错网报告](../evidence/eco/wrong.json)

双页版本可用 `node scripts/verify-cross-cases.mjs $cases --pages` 对三个独立副本重新读回。编辑器报告 P2 的 R301.2 接到 NRST，错网版 PCB 对应焊盘却接 GND。原理图与 PCB 的源行号分别是 `P2.esch2:69` 和 `PCB1.epcb2:28632`。[跨页验证](跨页网络验证.md) · [三份独立读回](../evidence/cross-domain/multi-readbacks.json) · [错网报告](../evidence/eco/page-wrong.json)

支持同一原理图下的平级图页和一块可映射的 PCB，检测对象为器件属性、引脚连接和逻辑焊盘归网。铜箔是否布通、实际焊接状态和电路性能需由相应的 DRC、测量或仿真确认。当前的真实板案例均为有预设答案的受控试验，尚无独立工程师盲测和工时对照数据。
