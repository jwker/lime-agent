# 共享过程项分组行为夹具

`cases.json` 是 Web 与 iOS 共用的过程组派生行为夹具：每条用例给出最小化 `DisplayItem` 列表与会话运行状态，以及规范化后的过程组期望。Web 与 iOS 测试分别用各自的纯派生逻辑计算并归一化后逐条断言，保证两端分组边界、统计、耗时、失败标记与活跃项语义一致。

夹具描述的是**派生语义**，不包含样式、文案排版或视图状态（展开/折叠）。摘要条文案由各端按同一语义字段生成（例如 `过程`、`思考 ×N`、`工具 ×M`、耗时、`N 项失败`、活跃项）。

## 文件位置

- Web：从 `packages/web/test/process-groups.test.ts` 通过相对 `import.meta.url` 定位到 `../../../test-fixtures/process-item-grouping/cases.json`。
- iOS：可在测试中用 `#filePath` 定位，例如 `URL(fileURLWithPath: #filePath)` 的目录再追加 `../../../test-fixtures/process-item-grouping/cases.json`；也可将该目录作为测试资源加入 `project.yml`。

## 顶层 Schema

```json
{
  "version": 1,
  "cases": [
    {
      "id": "kebab-case-id",
      "name": "中文说明",
      "running": false,
      "items": [],
      "groups": []
    }
  ]
}
```

`items` 为按当前已加载顺序排列的最小化 `DisplayItem` 列表；只需包含各类型必需字段与用例关心的字段（如 `tool_call` 的 `startedAt`、`endedAt`、`input`、`status`）。`running` 表示当前会话是否处于运行中。

## 规范化过程组（`groups`）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `itemIds` | `string[]` | 组内过程项 id，保持原始顺序（即组范围） |
| `thinkingCount` | `number` | 组内 `thinking` 条目数 |
| `toolCount` | `number` | 组内 `tool_call` 条目数 |
| `duration` | `string \| null` | 可用总耗时文本（如 `"3.4s"`，保留一位小数）；无法计算时为 `null` |
| `hasFailure` | `boolean` | 组内是否存在 `status === "failed"` 的工具调用 |
| `activeItemId` | `string \| null` | 运行中会话的当前活跃过程项 id；无活跃项时为 `null` |

## 派生规则

### 分组边界

- 按 `items` 顺序扫描；连续的 `thinking` 与 `tool_call` 归入同一过程组（思考与工具调用不分别分组）。
- 遇到 `user_message`、`assistant_message`、`error` 结束当前组；这些非过程项不进入任何过程组。
- 单个过程项也形成只有一个条目的过程组。
- 组与组之间可相邻（被非过程项隔开），组内顺序与 `items` 顺序一致。
- 跨分页加载更早历史后，对完整已加载列表重新派生；若新加载的尾部过程项与原有首组相邻连续，自然合并为同一组并重新计算统计。

### 总耗时

- 仅 `tool_call` 参与耗时计算；`thinking` 不提供时间戳。
- 若组内没有 `tool_call`，或任一工具调用处于 `status === "running"`，或任一工具调用缺少 `startedAt`/`endedAt` 或时间戳非法（无法解析、`endedAt < startedAt`），则 `duration` 为 `null`。
- 否则取组内所有 `tool_call` 中最早 `startedAt` 到最晚 `endedAt` 的跨度，格式化为保留一位小数的秒数文本（例如 `3.4s`）；小数位按毫秒四舍五入（半位进位，例如 `250ms` 为 `0.3s`、`450ms` 为 `0.5s`），两端需使用相同规则。条目记录顺序与时间戳顺序可以不一致。

### 失败

- 组内任一 `tool_call` 的 `status === "failed"` 时 `hasFailure` 为 `true`；失败计数由该状态计算（摘要条显示 `N 项失败`）。

### 活跃项

- 仅当 `running === true` 时可能产生活跃项；否则 `activeItemId` 为 `null`。
- 优先取组内末尾的最新条目：
  - 若最新条目是 `status === "running"` 的 `tool_call`，`activeItemId` 为其 id（摘要显示 `工具名 · 参数摘要 运行中`）。
  - 若该组位于整个 `items` 末尾且最新条目是 `thinking`，`activeItemId` 为该思考条目 id（摘要显示 `正在思考…`）。
- 若末尾条目不能确定活跃项，但组内存在 `status === "running"` 的 `tool_call`，取最靠后的运行中工具 id。
- 无上述活跃项时为 `null`；摘要条不显示 spinner。

## 用例覆盖

- `interleaved-thinking-and-tools`：思考与工具交替合并为单组及跨度耗时。
- `boundaries-break-groups`：被用户消息、助手消息、错误项打断。
- `single-process-item-group`：单个思考/工具项各自成组。
- `consecutive-groups`：相邻多个过程组保持独立与顺序。
- `running-tool-active`：运行中工具作为活跃项，耗时因运行中省略。
- `running-thinking-active`：运行中末尾思考作为活跃项，同时保留已完成工具的耗时。
- `not-running-no-active`：非运行中会话不产生活跃项。
- `failed-tool`：失败标记与失败计数来源，耗时跨多个工具。
- `timestamps-missing-and-out-of-order`：时间戳缺失、倒序与条目记录乱序。
- `pagination-boundary-merge`：跨分页边界相邻过程项合并与统计更新。
- `duration-rounding-half-tenths`：耗时为半位毫秒时按半位进位一致舍入（`150ms → 0.2s`、`250ms → 0.3s`、`450ms → 0.5s`）。
