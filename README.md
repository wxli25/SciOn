# SciOn 科研工作台

SciOn 是基于 T3 Code 源码开发的非官方科研工作台。点击左栏课题名可回到该课题固定的主对话，旁边的箭头控制分组展开与收起。主对话保存在本机应用数据目录。课题对话右侧有「论文」「摘记」「记忆」三个可关闭的标签。「论文」可以导入和阅读 PDF，选中原文后右键解释、引用或记下来；「摘记」列出记下的原句和备注，可以点回原文，也可以引用到下一条消息。在 agent 的回答里选中一句话也能记下来，摘记会写明是哪个 agent 说的，并能点回那条消息。「记忆」显示课题说明、课题文件夹和长期记忆，都可以修改。每一轮对话里，agent 会收到课题说明、论文目录、摘记条数和全部长期记忆。让 agent 比较几篇论文时，它把对比表存到课题文件夹的 `outputs/`，每个有结论的格子都带着和 PDF 核对过的原文出处；表里的数值可以让 agent 画成图，显示在对话里。agent 写好的文件在回答里显示成文件标签，点一下就在右侧打开。这些文件和对比表都在课题文件夹的 `outputs/` 里，右侧「文件」标签随时能找到。桌面版右侧的「浏览器」里可以点选网页上的一段内容，连同网页标题和网址交给 agent。

## 开发与验收

环境使用 Node 26.13.1、pnpm 12.14.0 和 Vite+（`vp`）。在仓库根目录安装依赖并构建桌面端。

```powershell
vp install --frozen-lockfile
vp run build:desktop
```

**验收课题与主对话**　在左栏点击「添加课题」，选择「新建课题」或「打开本地文件夹」。也可通过 Ctrl+K 搜索这两个操作。新建一个课题，再打开另一个普通文件夹。在两个课题中各发一句不同的话，点击课题名来回切换、连续点击同一课题，再退出并重开。每次都应显示该课题的原消息。点旁边的箭头时，当前对话应停在原处。有多条历史对话的旧课题首次打开时，选用最早的、由用户创建且仍有效的本地独立对话。

在仓库根目录运行课题入口、重启和中断重试的自动验收。

```powershell
vp run scenarios scenarios/subject-main-thread.e2e.ts scenarios/subject-restart.e2e.ts --target web --video off --retries 0
```

**验收通用对话**　在独立 Windows 测试账户的设置中连接 Codex 和 Claude Code。打开一个课题，用第一家发送一份测试附件，让它读取附件并把一句结论写入课题的 `outputs/`。在同一输入框切换到另一家，追问刚才的结论并让它读回文件。核对旧消息、回复和磁盘文件，测试停止生成、模型与权限选择，再退出重开课题。正式设置和输入框应只显示这两种 agent。源码开发模式额外提供 Replay (dev)，可离线复验界面和对话流程。

**验收右栏**　在课题对话中打开右侧面板，选择「论文」，再用加号打开「摘记」和「记忆」。切换标签、关闭其中一个，再收起整个右栏，输入框里的草稿应当保留。仓库根目录可运行 `vp run scenarios scenarios/research-panel-tabs.e2e.ts --target web --video off --retries 0` 复验中英文交互。

**验收论文与摘记**　在课题的「论文」标签导入一份带文字层的 PDF，选中一句原文，右键选「记下来」。打开「摘记」标签，点这条摘记上的「引用」，摘记连同备注出现在输入框的光标处。补一句问题后发送，再点消息里的摘记卡片，右侧应回到原文并高亮这一句。让 agent 列出本课题的论文和摘记时，回答里的出处链接同样能点回原文。仓库根目录可运行 `vp run scenarios scenarios/research-paper-notes.e2e.ts --target web --video off --retries 0` 复验中英文交互。

**验收课题背景与记忆**　打开课题的「记忆」标签，修改课题说明并保存，核对课题文件夹里的 `subject.md`。在「长期记忆」里添加一条自定的术语，再修改一次。回到对话问这个术语，agent 应不查文件直接答出；让它“记住”一句话，这句话应出现在「记忆」标签里。删除一条记忆，退出重开后核对留下的内容。长期记忆保存在应用数据目录，装不下时会拒绝保存并提示先删减。仓库根目录可运行 `vp run scenarios scenarios/research-memory.e2e.ts --target web --video off --retries 0` 复验中英文交互。

**验收回答里的「记下来」**　让 agent 结合一篇已导入的论文回答一个问题，并给出原文出处。在回答里用鼠标选中一句话，点浮出的「记下来」。打开「摘记」标签，这条摘记应写着“某 agent · 某模型 的回答”，点它回到对话并高亮这句话。如果这句话所在的段落、列表项或表格格子里有论文出处，或者紧跟着的一行只写了出处，摘记下方会列出“回答里引用的原文”，点开是 PDF 里对应的位置；和原文对不上的出处不会保留。这类摘记同样可以引用到下一条消息。仓库根目录可运行 `vp run scenarios scenarios/research-answer-notes.e2e.ts --target web --video off --retries 0` 复验中英文交互。

**验收对比表**　在一个课题里导入两篇论文，让 agent 比较它们的同一项指标并保存成对比表。agent 会逐页读原文，再提交表格；每个有结论的格子必须附页码和原文引句，服务端逐格和 PDF 核对，有一处对不上（引句是编的，或页码不对）整张表都不保存，agent 会收到是哪一格出错。论文没有提到的格子写“原文未说明”。保存后打开右侧「文件」标签，进入 `outputs/`，点开以表名命名的 Markdown 文件，应直接看到排好版的表格，格子里的小数字对应下方的论文名、页码和引句。退出重开后文件仍在。仓库根目录可运行 `vp run scenarios scenarios/research-comparison.e2e.ts --target web --video off --retries 0` 复验中英文流程，其中由回放 agent 按固定参数调用保存工具。

**验收对比图**　课题里已有一张对比表后，在对话里让 agent 把其中一项指标画成图。图直接显示在这一轮回答的上方，不另开窗口。图上的数值应与对比表里的一致，并标出单位和每个数值来自哪篇论文的第几页；点这行出处，右侧打开论文并高亮对比表引用的原句。几篇论文的单位或测量对象不同的时候，agent 应说明不能画在一起，不硬凑。鼠标移到图上，点右上角的按钮可放大到全屏。退出重开后图仍在原来的回答处。仓库根目录可运行 `vp run scenarios scenarios/research-comparison-chart.e2e.ts --target web --video off --retries 0` 复验中英文流程，其中由回放 agent 按保存下来的表画图。

**验收回答里的成品**　让 agent 写一份短的 Markdown 小结，存到课题的 `outputs/`。回答里应出现以文件名显示的文件标签，而不是一串路径。点这个标签，右侧打开这份文件，显示排好版的内容；右上角的按钮可以切到 Markdown 原文，这个选择会记住。退出重开后，原来那条回答里的标签仍能打开同一份文件。文件夹或文件名里带空格时，有的 agent 写出的链接不合 Markdown 规范，SciOn 会把它补成能点的标签。仓库根目录可运行 `vp run scenarios scenarios/research-deliverable.e2e.ts --target web --video off --retries 0` 复验中英文流程，其中由回放 agent 按两种 agent 各自的写法给出文件链接。

**验收文件标签**　课题里已有一张对比表和一份 agent 写的小结后，点右栏的加号，选「文件」。文件树里有 `outputs/`，点开它，再点对比表和小结，两份都直接显示排好版的内容。点对话里那份小结的文件标签，右侧切到的是同一个标签页，不会再开一份。文件树开着的时候让 agent 再存一张表，新文件自己出现在 `outputs/` 下；在资源管理器里手动放进去的文件要点文件树上方的刷新按钮。退出重开后两份文件仍能打开。读这些文件不需要 agent 在线：断开 Codex 和 Claude Code，或换一个还没发过消息的课题，照样能打开。文件树也会显示课题里的其他文件，例如 `subject.md` 和 SciOn 自己的 `.scion/`。仓库根目录可运行 `vp run scenarios scenarios/research-files-tab.e2e.ts --target web --video off --retries 0` 复验中英文流程。

**验收网页标注**　只在桌面版里有。打开一个课题，点右栏的加号选「浏览器」，在地址栏输入一个网址。点地址栏右边的标注按钮，再点网页上的一段文字，写一句问题后按回车，这段内容进入输入框，显示成一个标签。点这个标签，应看到截图、网页标题、网址和你写的那句话。发送后 agent 收到网页标题、网址和这段内容的原文，回答里应能原样引出这句话并给出网址，网址可以直接写出来，也可以做成以网页标题命名的链接。退出重开后，点那条消息里的标签仍能看到这些信息。下面的命令在打包好的预览版上自动走一遍，窗口在一个独立的隐藏桌面里运行，不会弹到眼前，也不改动真实的 SciOn 数据；加 `--show` 可以看着它操作。`--send` 会用输入框当前选中的 agent 发一条短消息，花一轮额度，不加则只验到草稿。这条命令一开头还会确认两件事：全新安装打开后直接是工作台，不经过设置向导；首屏和设置里的「关于」页除了那行来源说明，不再出现 T3 Code 的名字。

```powershell
node scripts/desktop-annotation-check.ts --executable .t3/scion-preview/win-unpacked/SciOn.exe --send
```

Windows 免安装预览使用下列 PowerShell 命令构建。在独立测试账户里直接打开 `win-unpacked/SciOn.exe`。服务数据默认保存在 `%LOCALAPPDATA%\SciOn\service`，窗口配置保存在 `%APPDATA%\SciOn\window`。

```powershell
$env:T3CODE_DESKTOP_UNTRUSTED_BUNDLE = 'true'
vp run dist:desktop:artifact --platform win --arch x64 --target dir --output-dir .t3/scion-preview
Copy-Item scripts/Start-SciOn.cmd .t3/scion-preview/
```

## 产品资料

总需求、交互原型、功能架构和开发计划保存在本地工作区的 `docs/scion/` 目录。

## 源码来源

SciOn 复用 T3 Code 的桌面壳（`apps/desktop`）、工作台界面（`apps/web`）、本地服务（`apps/server`）及其共享包。产品仓库从清理后的工作台建立首个提交。上游代码的来源可按固定提交核对。[T3 Code 基线](https://github.com/pingdotgg/t3code/tree/1e6e7d745a43e162e96dfc960340a09e3af0f569) · [许可证](LICENSE) · [商标说明](TRADEMARK.md) · [第三方声明](third-party-licenses/)
