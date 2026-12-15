export const HELP_TEXT = `lime — 本地多 Agent 平台

用法:
  lime <id> [选项] [任务文本]
  lime <命令> [参数]

命令:
  new <id>             创建 Agent
  copy <源> <新>        复制 Agent
  agents               列出 Agent
  show <id>            查看 Agent 配置
  edit <id>            编辑 Agent 配置
  sync <id>            同步 Agent 到 .pi
  remove <id>          归档 Agent
  serve                启动本地管理 Web 服务

new 选项:
  --name <名称>
  --description <说明>
  --model <provider/modelId>
  --thinking <级别>
  --tools <工具,逗号分隔>
  --prompt <提示词>
  --prompt-file <文件>
  --config <agent.json>

copy 选项:
  --name <名称>         非交互环境必填

serve 选项:
  --host <主机>         监听地址，默认 0.0.0.0
  --port <端口>         监听端口（1-65535），默认 8787
  --token <令牌>        访问令牌；默认读取 LIME_TOKEN 或数据根目录下的 server-token

运行:
  --new                创建新会话
  --list               列出会话
  --json               以 JSON 输出（配合 --list）
  --here               把启动目录作为本次运行的工作目录
  --session <id>       打开指定会话
  -p, --print          一次性运行

其他:
  -h, --help           显示帮助
  -v, --version        显示版本
`;
