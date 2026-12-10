# SciOn 开发

产品文档在仓库的上一级文件夹，只留本地：做什么和先后顺序见 [SciOn 开发计划](../SciOn开发计划.md)，产品范围见 [需求文档](../科研助手需求文档.md)，界面交互见 [产品原型](../scion-prototype.html)。现在先做 [瘦身计划](../SciOn瘦身计划.md)，把写代码相关的功能从程序里拆掉；瘦身期间不开发新功能。

桌面入口在 `apps/desktop`，渲染界面在 `apps/web`，本地服务在 `apps/server`。三者通过 `packages/contracts` 约定消息格式。服务端的 Effect 约定见 [内部说明](docs/internals/02_effect-services.md)。

安装与构建使用仓库锁定的工具版本，命令见 [README](README.md)。涉及科研侧栏时运行中英文场景测试；涉及 Claude 或 Codex 协议时运行对应的回放测试。验收使用独立测试数据目录，保留开发机现有对话和登录数据。
