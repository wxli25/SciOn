# SciOn 开发

产品范围与验收标准见 [SciOn 开发计划](docs/scion/scion-dev-plan.html)，界面交互见 [产品原型](docs/scion/scion-prototype.html)。每个阶段按对应条目开发和验收。

桌面入口在 `apps/desktop`，渲染界面在 `apps/web`，本地服务在 `apps/server`。三者通过 `packages/contracts` 约定消息格式。服务端的 Effect 约定见 [内部说明](docs/internals/02_effect-services.md)。

安装与构建使用仓库锁定的工具版本，命令见 [README](README.md)。涉及科研侧栏时运行中英文场景测试；涉及 Claude 或 Codex 协议时运行对应的回放测试。验收使用独立测试数据目录，保留开发机现有对话和登录数据。
