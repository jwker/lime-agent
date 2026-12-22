# 共享 Markdown 行为夹具

`cases.json` 是 Web 与 iOS 共用的 Markdown 结构一致性夹具：每条用例给出 Markdown 输入与规范化后的语义结构期望。Web 测试用 `markdown-it` token 归一化后逐条断言；iOS 测试把 `MarkdownParser` 的解析模型归一化为同一结构后断言。

夹具描述的是**共享渲染子集**的结构识别结果，不包含排版样式。

## 文件位置

- Web：从 `packages/web/test/markdown-parity.test.ts` 通过相对 `import.meta.url` 定位到 `../../../test-fixtures/markdown-parity/cases.json`。
- iOS：可在测试中用 `#filePath` 定位，例如 `URL(fileURLWithPath: #filePath)` 的目录再追加 `../../../test-fixtures/markdown-parity/cases.json`；也可将该目录作为测试资源加入 `project.yml`。

## 顶层 Schema

```json
{
  "version": 1,
  "cases": [
    {
      "id": "kebab-case-id",
      "name": "中文说明",
      "markdown": "Markdown 输入",
      "blocks": []
    }
  ]
}
```

## 块模型（`blocks`）

| type | 字段 | 说明 |
| --- | --- | --- |
| `heading` | `level`（1–6）、`content`（行内数组） | ATX 与 Setext 标题 |
| `paragraph` | `content`（行内数组） | 段落 |
| `list` | `kind`（`"unordered"` 或 `"ordered"`）、`items`；`ordered` 必带 `start`（默认 `1`） | 列表 |
| `blockquote` | `blocks`（块数组） | 引用块，可嵌套 |
| `codeBlock` | `language`（字符串或 `null`）、`code`（字符串） | fenced / 缩进代码块 |
| `thematicBreak` | 无 | 分隔线 |
| `table` | `align`（`"left"` / `"center"` / `"right"` / `null` 的列数组）、`header`（单元格行内数组的数组）、`rows`（行的数组，每行是单元格行内数组的数组） | GFM 表格 |

列表项：

```json
{
  "content": [],
  "children": []
}
```

- 列表项首段行内内容进入 `content`；其余块（第二个段落、嵌套列表等）按原顺序进入 `children`。
- 若列表项首块不是段落，则 `content` 为空数组，所有块进入 `children`。

## 行内模型（`content` / 单元格 / `alt`）

| type | 字段 | 说明 |
| --- | --- | --- |
| `text` | `text` | 普通文本；相邻文本节点合并，空文本丢弃 |
| `softBreak` | 无 | 软换行（Web 因 `breaks: true` 按换行显示） |
| `hardBreak` | 无 | 硬换行（行尾两空格或反斜杠） |
| `code` | `text` | 行内代码 |
| `emphasis` | `content` | 斜体 |
| `strong` | `content` | 加粗 |
| `strikethrough` | `content` | 删除线 |
| `link` | `content`、`destination`、可选 `title`（无标题时省略该字段） | 行内/引用式/自动/裸 URL 链接 |
| `image` | `alt`（行内数组）、`source`、可选 `title`（无标题时省略该字段） | 图片，可嵌套在链接或强调内 |

## 归一化约定

- 行尾统一为 `\n`；空行与首尾空白不产生块；空白输入得到空块数组。
- 代码块 `code` 为归一化行尾后去掉 **一个** 末尾换行；fenced 代码块 `language` 取 info 字符串首个空白分隔词，无 info 时为 `null`；缩进代码块 `language` 为 `null`。
- 表格 `align` 按表头单元格顺序给出列对齐；未指定对齐时为 `null`。
- 原始 HTML 在两端都不执行，HTML 块与行内 HTML 都按字面 `text` 展示。
- 未闭合的 fenced 代码块按代码块渲染到输入结尾。
- 共享子集之外的扩展降级为可读文本：脚注（`[^1]` 与 `[^1]: ...` 均为普通文本）、任务列表复选框（`- [ ]` / `- [x]` 保留为列表项文本）、数学公式与未知指令语法（如 `:::note`）、原始 HTML、语法高亮。
- 深度嵌套用例仍在两端解析深度限制内，应保持嵌套结构而不是回退；超出限制的异常回退由各端解析器单独测试。

## Web 配置约束

Web 固定使用 `markdown-it` 的 `html: false`、`linkify: true`、`breaks: true`，不启用脚注、任务列表、数学公式或语法高亮插件。`[^label]: ...` 定义行在解析前会转义，避免被 `markdown-it` 当成引用式链接定义吞掉。
