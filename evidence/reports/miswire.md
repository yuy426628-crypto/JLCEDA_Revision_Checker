# 原理图改版检查报告

**结论：偏离**

- 改前工程：examples\divider\base\MCP-Divider_Revision_Cases-391b7f98\MCP-Divider_Revision_Cases-391b7f98.eprj3
- 改后工程：examples\divider\miswire\MCP-Divider_Revision_Cases-391b7f98\MCP-Divider_Revision_Cases-391b7f98.eprj3
- 改版目标：goals/r1-22k.json
- 提取数量：改前 3 个元件，5 个引脚；改后 3 个元件，5 个引脚

## 已达到的目标

- R1 的 Value："10kΩ" → "22kΩ"。

## 额外改动

- 引脚 TP1.1 的连接变化：OUT → GND。改前端点 [R1.2、R2.1、TP1.1]，改后端点 [R2.2、TP1.1]。
- 引脚 R1.2、R2.1 所在的 OUT 网络成员发生变化。改前端点 [R1.2、R2.1、TP1.1]，改后端点 [R1.2、R2.1]。
- 引脚 R2.2 所在的 GND 网络成员发生变化。改前端点 [R2.2]，改后端点 [R2.2、TP1.1]。
