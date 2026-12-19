import SwiftUI
import UIKit
import WebKit

struct WorkspaceHTMLPreviewView: View {
    let metadata: WorkspaceFileMetadata
    let model: WorkspaceFileModel
    let home: HomeModel

    var body: some View {
        switch model.htmlState {
        case .failed(let failure):
            failedView(failure)
        case .idle, .loading, .loaded:
            if let request = model.htmlLoadRequest {
                webView(request)
            } else {
                loadingCard
            }
        }
    }

    private func webView(_ request: WorkspaceHTMLLoadRequest) -> some View {
        ZStack {
            WorkspaceHTMLWebView(
                request: request,
                callbacks: .init(
                    onFinished: { requestID, url in
                        model.handleHTMLLoadFinished(requestID: requestID, url: url)
                    },
                    onFailure: { requestID, failure, url in
                        home.launch {
                            await model.handleHTMLLoadFailure(
                                requestID: requestID,
                                failure: failure,
                                failedURL: url
                            )
                        }
                    },
                    onOpenExternal: { url in
                        UIApplication.shared.open(url, options: [:], completionHandler: nil)
                    }
                )
            )
            if model.htmlState == .loading || model.htmlState == .idle {
                loadingOverlay
            }
        }
        .frame(maxWidth: .infinity)
        .frame(height: 460)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(LimeTheme.fieldBackground)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(LimeTheme.line, lineWidth: 1)
        )
        .accessibilityLabel(metadata.name)
    }

    private var loadingOverlay: some View {
        ProgressView("正在加载页面…")
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .glassEffect(.regular, in: RoundedRectangle(cornerRadius: LimeRadius.field, style: .continuous))
            .accessibilityLabel("正在加载页面")
    }

    private var loadingCard: some View {
        ProgressView("正在加载页面…")
            .padding(.vertical, 40)
            .frame(maxWidth: .infinity)
            .accessibilityLabel("正在加载页面")
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ContentUnavailableView {
            Label("无法加载页面", systemImage: "exclamationmark.triangle")
        } description: {
            Text(
                [failure.message, failure.hint]
                    .compactMap { $0 }
                    .filter { !$0.isEmpty }
                    .joined(separator: "\n")
            )
        } actions: {
            Button("重试") {
                home.launch { await model.retryHTML() }
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .accessibilityLabel("重试加载页面")
        }
        .frame(maxWidth: .infinity)
    }
}

struct WorkspaceHTMLWebView: UIViewRepresentable {
    struct Callbacks {
        var onFinished: @MainActor (Int, URL?) -> Void = { _, _ in }
        var onFailure: @MainActor (Int, WorkspaceHTMLLoadFailure, URL?) -> Void = { _, _, _ in }
        var onOpenExternal: @MainActor (URL) -> Void = { _ in }
    }

    let request: WorkspaceHTMLLoadRequest
    let callbacks: Callbacks

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.allowsBackForwardNavigationGestures = false
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        context.coordinator.callbacks = callbacks
        context.coordinator.load(request, in: webView)
    }

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        uiView.stopLoading()
        uiView.navigationDelegate = nil
        uiView.uiDelegate = nil
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        var callbacks = Callbacks()

        private var loadedRequestID: Int?
        private var activeRequestID: Int?
        private var activeNavigationURL: URL?
        private var navigationPolicy: WorkspaceHTMLNavigationPolicy?
        private var failureReportedForNavigation = false

        func load(_ request: WorkspaceHTMLLoadRequest, in webView: WKWebView) {
            guard loadedRequestID != request.id else { return }
            loadedRequestID = request.id
            activeRequestID = request.id
            activeNavigationURL = request.url
            navigationPolicy = WorkspaceHTMLNavigationPolicy(previewURL: request.url)
            failureReportedForNavigation = false
            let urlRequest = URLRequest(
                url: request.url,
                cachePolicy: .reloadIgnoringLocalCacheData,
                timeoutInterval: 60
            )
            webView.load(urlRequest)
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction
        ) async -> WKNavigationActionPolicy {
            guard let url = navigationAction.request.url else {
                return .cancel
            }
            let decision = navigationPolicy?.decision(for: url) ?? .cancel
            switch decision {
            case .allow:
                if navigationAction.targetFrame == nil
                    || navigationAction.targetFrame?.isMainFrame == true {
                    activeNavigationURL = url
                }
                return .allow
            case .openExternal(let external):
                if navigationAction.targetFrame == nil
                    || navigationAction.targetFrame?.isMainFrame == true {
                    callbacks.onOpenExternal(external)
                }
                return .cancel
            case .cancel:
                return .cancel
            }
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationResponse: WKNavigationResponse
        ) async -> WKNavigationResponsePolicy {
            guard navigationResponse.isForMainFrame,
                  let response = navigationResponse.response as? HTTPURLResponse,
                  let failure = WorkspaceHTMLLoadFailure.httpStatus(response.statusCode) else {
                return .allow
            }
            reportFailure(failure, url: response.url ?? activeNavigationURL)
            return .cancel
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            guard let url = navigationAction.request.url else {
                return nil
            }
            switch navigationPolicy?.decision(for: url) ?? .cancel {
            case .allow:
                activeNavigationURL = url
                webView.load(navigationAction.request)
            case .openExternal(let external):
                callbacks.onOpenExternal(external)
            case .cancel:
                break
            }
            return nil
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            failureReportedForNavigation = false
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            if let requestID = activeRequestID {
                callbacks.onFinished(requestID, webView.url ?? activeNavigationURL)
            }
        }

        func webView(
            _ webView: WKWebView,
            didFailProvisionalNavigation navigation: WKNavigation!,
            withError error: any Error
        ) {
            reportNavigationError(error)
        }

        func webView(
            _ webView: WKWebView,
            didFail navigation: WKNavigation!,
            withError error: any Error
        ) {
            reportNavigationError(error)
        }

        private func reportNavigationError(_ error: any Error) {
            guard let failure = WorkspaceHTMLLoadFailure.navigationError(error) else {
                return
            }
            reportFailure(failure)
        }

        private func reportFailure(_ failure: WorkspaceHTMLLoadFailure, url: URL? = nil) {
            guard !failureReportedForNavigation, let requestID = activeRequestID else {
                return
            }
            failureReportedForNavigation = true
            callbacks.onFailure(requestID, failure, url ?? activeNavigationURL)
        }
    }
}
