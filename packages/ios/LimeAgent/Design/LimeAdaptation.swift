import SwiftUI
import UIKit

enum LimeLayout {
    static let contentMaxWidth: CGFloat = 760
    static let formMaxWidth: CGFloat = 640
    static let chatMaxWidth: CGFloat = 860
    static let previewMaxWidth: CGFloat = 1120
}

private struct LimeFontModifier: ViewModifier {
    @ScaledMetric private var scaledSize: CGFloat
    private let weight: Font.Weight
    private let design: Font.Design

    init(size: CGFloat, weight: Font.Weight, design: Font.Design) {
        self.weight = weight
        self.design = design
        let style: Font.TextStyle
        switch size {
        case 20...:
            style = .title2
        case 16..<20:
            style = .headline
        case 14..<16:
            style = .body
        case 12..<14:
            style = .subheadline
        default:
            style = .caption
        }
        _scaledSize = ScaledMetric(wrappedValue: size, relativeTo: style)
    }

    func body(content: Content) -> some View {
        content.font(.system(size: scaledSize, weight: weight, design: design))
    }
}

extension View {
    func limeFont(
        _ size: CGFloat,
        weight: Font.Weight = .regular,
        design: Font.Design = .default
    ) -> some View {
        modifier(LimeFontModifier(size: size, weight: weight, design: design))
    }

    func limeReadableWidth(_ maxWidth: CGFloat = LimeLayout.contentMaxWidth) -> some View {
        frame(maxWidth: maxWidth)
            .frame(maxWidth: .infinity)
    }
}

@MainActor
enum LimeAccessibility {
    static func announce(_ message: String) {
        let trimmed = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        UIAccessibility.post(notification: .announcement, argument: trimmed)
    }
}

@MainActor
enum LimeKeyboard {
    static func dismiss() {
        UIApplication.shared.sendAction(
            #selector(UIResponder.resignFirstResponder),
            to: nil,
            from: nil,
            for: nil
        )
    }
}

/// Keeps the system interactive pop gesture working when a screen hides the default back button.
struct InteractivePopGestureEnabler: UIViewControllerRepresentable {
    var isEnabled = true

    func makeUIViewController(context: Context) -> Controller {
        let controller = Controller()
        controller.isEnabled = isEnabled
        return controller
    }

    func updateUIViewController(_ uiViewController: Controller, context: Context) {
        uiViewController.isEnabled = isEnabled
        uiViewController.enableIfNeeded()
    }

    final class Controller: UIViewController, UIGestureRecognizerDelegate {
        var isEnabled = true

        override func didMove(toParent parent: UIViewController?) {
            super.didMove(toParent: parent)
            enableIfNeeded()
        }

        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            enableIfNeeded()
            DispatchQueue.main.async { [weak self] in
                self?.enableIfNeeded()
            }
        }

        override func viewDidLayoutSubviews() {
            super.viewDidLayoutSubviews()
            enableIfNeeded()
        }

        func enableIfNeeded() {
            guard let navigationController else { return }
            if let edge = navigationController.interactivePopGestureRecognizer {
                edge.delegate = self
                if !edge.isEnabled {
                    edge.isEnabled = true
                }
            }
            if let content = navigationController.interactiveContentPopGestureRecognizer {
                content.delegate = self
                if !content.isEnabled {
                    content.isEnabled = true
                }
            }
        }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard isEnabled else { return false }
            return (navigationController?.viewControllers.count ?? 0) > 1
        }
    }
}
