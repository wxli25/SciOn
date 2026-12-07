# SciOn 科研工作台

SciOn 是基于 T3 Code 源码开发的非官方科研工作台。点击左栏课题名可回到该课题固定的主对话，旁边的箭头控制分组展开与收起。主对话保存在本机应用数据目录。当前骨架为课题对话提供「论文」「摘记」「记忆」三个可关闭的右侧标签。三个标签目前显示空状态。

## 开发与验收

环境使用 Node 26.13.1、pnpm 12.14.0 和 Vite+（`vp`）。在仓库根目录安装依赖并构建桌面端。

```powershell
vp install --frozen-lockfile
vp run build:desktop
```

**验收课题与主对话**　新建一个课题，再从本地打开另一个普通文件夹。在两个课题中各发一句不同的话，点击课题名来回切换、连续点击同一课题，再退出并重开。每次都应显示该课题的原消息。点旁边的箭头时，当前对话应停在原处。有多条历史对话的旧课题首次打开时，选用最早的、由用户创建且仍有效的本地独立对话。

在仓库根目录运行课题入口、重启和中断重试的自动验收。

```powershell
vp run scenarios scenarios/subject-main-thread.e2e.ts scenarios/subject-restart.e2e.ts --target web --video off --retries 0
```

**验收通用对话**　在独立 Windows 测试账户的设置中连接 Codex 和 Claude Code。打开一个课题，用第一家发送一份测试附件，让它读取附件并把一句结论写入课题的 `outputs/`。在同一输入框切换到另一家，追问刚才的结论并让它读回文件。核对旧消息、回复和磁盘文件，测试停止生成、模型与权限选择，再退出重开课题。正式设置和输入框应只显示这两种 agent。源码开发模式额外提供 Replay (dev)，可离线复验界面和对话流程。

**验收右栏**　在课题对话中打开右侧面板，选择「论文」，再用加号打开「摘记」和「记忆」。切换标签、关闭其中一个，再收起整个右栏，输入框里的草稿应当保留。仓库根目录可运行 `vp run scenarios scenarios/research-panel-tabs.e2e.ts --target web --video off --retries 0` 复验中英文交互。

Windows 免安装预览使用下列 PowerShell 命令构建。在独立测试账户里运行输出目录中的 `Start-SciOn.cmd`。启动器将窗口配置和服务数据放在该账户的 `%LOCALAPPDATA%\SciOn-Preview` 下。

```powershell
$env:T3CODE_DESKTOP_UNTRUSTED_BUNDLE = 'true'
vp run dist:desktop:artifact --platform win --arch x64 --target dir --output-dir .t3/scion-preview
Copy-Item scripts/Start-SciOn.cmd .t3/scion-preview/
```

## 产品资料

[总需求](docs/scion/科研助手需求文档.md) · [交互原型](docs/scion/scion-prototype.html) · [功能架构](docs/scion/scion-product-architecture.html) · [开发计划与验收标准](docs/scion/scion-dev-plan.html)

## 源码来源

SciOn 复用 T3 Code 的桌面壳（`apps/desktop`）、工作台界面（`apps/web`）、本地服务（`apps/server`）及其共享包。产品仓库从清理后的工作台建立首个提交。上游代码的来源可按固定提交核对。[T3 Code 基线](https://github.com/pingdotgg/t3code/tree/1e6e7d745a43e162e96dfc960340a09e3af0f569) · [许可证](LICENSE) · [商标说明](TRADEMARK.md) · [第三方声明](third-party-licenses/)
