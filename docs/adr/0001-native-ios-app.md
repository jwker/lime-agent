# 原生 SwiftUI iOS App，而非 Web 包装

Status: accepted

lime 已有完整的 Web 界面，但需要 iOS 端。决定在 `packages/ios/` 新建原生 Swift + SwiftUI 工程（最低 iOS 26、零第三方依赖），作为现有 `lime serve` HTTP API 的客户端，不复用 Web 代码，也不用 Capacitor 等 WebView 外壳包装现有 Web 构建产物。原因：iOS 端明确要求使用 iOS 原生组件与 Liquid Glass（按钮、底部 tab bar），Web 包装无法达到该体验；同时继续复用现有认证与 Agent/会话 API，避免重写后端。

## Considered Options

- **Capacitor 包装 `packages/web/dist`**：只需维护 Web 代码，工作量最小；但 WebView 外壳无法使用原生 Liquid Glass 与原生导航/系统控件，且仍需为跨源请求补 CORS 与服务器地址配置，体验达不到原生要求。
- **PWA（添加到主屏幕）**：成本最低，但 iOS 支持受限、不能上架 App Store，用户需手动安装。
- **原生 SwiftUI App（选定）**：需要独立实现界面、Markdown 渲染与网络层，并维护 Xcode 工程；但可获得完整原生体验、无障碍与生命周期支持，直接调用现有 HTTP API。

## Consequences

- iOS 端与 Web 端各自实现界面，Web 端改动不会自动同步到 iOS；API 契约变更需同时更新两端。
- 最低系统版本为 iOS 26，才能直接使用原生 Liquid Glass 与相关 SwiftUI API。
- 需要维护 Xcode 工程与 Apple Developer 签名（本机 Team `35FZY67FQU`）。
- 文件预览以原生实现为主，仅 HTML 预览通过 `WKWebView` 加载既有 preview-ticket 授权地址。
