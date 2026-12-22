# iOS Markdown 解析采用 swift-markdown，渲染保持自研并统一两端渲染子集

Status: accepted

iOS 端原有 Markdown 能力由自研字符级解析器与 SwiftUI 渲染器实现，能覆盖常见基础语法，但与 Web 端（`markdown-it`）相比缺少表格、Setext 标题、缩进代码块、嵌套引用、引用式链接、自动链接与裸 URL、HTML 实体等结构，且难以完整对齐 CommonMark 边界规则。决定在 iOS 端用 Apple 开源的 `swift-markdown`（基于 `cmark-gfm`，Apache-2.0）替换自研解析器，只负责解析为 AST，再经适配层转换为项目自有的 Markdown 块/行内模型；视觉渲染与交互（两套排版预设、代码块头部与复制、表格样式与横向滚动、图片加载与查看、workspace 相对资源与链接路由、用户消息配色、流式更新）继续由项目自研 SwiftUI 组件实现。Web 端继续使用 `markdown-it`，两端共享同一份“渲染子集”定义与行为夹具，并通过测试保持结构识别一致；外观则共享排版层级与间距节奏，遵循各自平台设计语言。

本决定修改 ADR-0001 中 iOS 端“零第三方依赖”的约束：仅 Markdown 解析层允许引入 `swift-markdown` 及其传递依赖 `swift-cmark`，工程其余部分继续保持零第三方依赖。

## Considered Options

- **继续扩展自研解析器**：保持零第三方依赖、完全可控，且现有纯值解析模型便于流式重复解析；但补齐表格、实体、引用式链接、嵌套引用与 CommonMark 边界规则的工作量大，长期仍可能与 Web 漂移。
- **`swift-markdown` 解析 + 自研渲染（选定）**：解析正确性交给成熟的 cmark-gfm，获得 CommonMark/GFM 覆盖度与类型化 AST；视觉、交互和平台样式完全自控。需要额外关闭 smart punctuation、补充裸 URL linkify、把原始 HTML 统一按文本处理，并用差分测试收敛与 markdown-it 的剩余差异。
- **整套引入 SwiftUI Markdown 渲染库（如 LiYanan2004/MarkdownView、Textual、MarkdownUI）**：上手快，但布局由库接管，两套排版预设、Liquid Glass 风格、自定义代码块头部、workspace 图片与链接路由难以完全掌控；部分库依赖较重或维护状态不佳。
- **用 WKWebView 或 JavaScriptCore 运行 Web 的 markdown-it**：解析行为与 Web 完全一致；但 WKWebView 失去原生排版与交互，JavaScriptCore 方案引入运行时和 AST 桥接，复杂度与性能风险最高。

## Consequences

- `packages/ios` 通过 Swift Package Manager 引入 `swift-markdown`，需更新 `project.yml` 并重新生成 Xcode 工程；ADR-0001 的零依赖描述仅对 Markdown 解析层例外。
- iOS 端 `MarkdownParser` 公共入口与自研渲染模型保留（按需扩展表格等结构），渲染层不需要围绕第三方 UI 改造。
- 两端以共享渲染子集与跨端行为夹具约束解析一致性；`markdown-it` 与 cmark-gfm 仍可能存在细微信号差异，由差分测试逐项收敛。
- 原始 HTML 在两端都不执行，脚注、任务列表复选框与语法高亮继续降级为可读文本。
