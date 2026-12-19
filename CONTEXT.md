# lime

lime 是一个在本地管理并运行 Agent 的工具，包含 CLI、HTTP API 和 Web 界面。

## Language

**workspace 目录**:
每个 Agent 自带的目录 `<agent>/workspace/`，是 Agent 数据的组成部分，也是未指定其他目录时的默认工作目录。
_Avoid_: 工作区

**工作目录**:
平台启动 pi 子进程时传给它的当前目录（`cwd`），决定工具解析相对路径的基准；默认是 Agent 的 workspace 目录。
_Avoid_: 当前目录、workspace 目录

**文件预览页**:
在新标签页中打开的只读页面，用于浏览某个 Agent 的 workspace 目录并预览文件。
_Avoid_: 文件管理器、工作区页面

**Agent 图标**:
标识某个 Agent 的单个 Emoji；可在创建或编辑 Agent 时选择，未设置时按 Agent id 回退到默认 Emoji。
_Avoid_: 头像、avatar

**会话**:
某个 Agent 在某个工作目录下的一段连续对话。界面中统一称“会话”，不用“对话”指代它。
_Avoid_: 对话、对话记录
