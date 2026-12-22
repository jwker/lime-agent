import Observation
import SwiftUI
import UIKit

struct MarkdownFullscreenImage: Identifiable {
    let id = UUID()
    let payload: WorkspaceImagePayload
    let context: MarkdownImageContext
}

@MainActor
@Observable
final class MarkdownImageViewerModel {
    var presentedImage: MarkdownFullscreenImage?

    func open(payload: WorkspaceImagePayload, context: MarkdownImageContext) {
        presentedImage = MarkdownFullscreenImage(payload: payload, context: context)
    }

    func close() {
        presentedImage = nil
    }
}

struct MarkdownImageFullscreenView: View {
    let item: MarkdownFullscreenImage

    @Environment(\.dismiss) private var dismiss
    @State private var resetZoomToken = 0

    var body: some View {
        ZStack {
            Color.black
                .ignoresSafeArea()

            content

            VStack(spacing: 0) {
                header
                Spacer(minLength: 0)
                caption
            }
        }
        .accessibilityAction(.escape) {
            dismiss()
        }
    }

    @ViewBuilder
    private var content: some View {
        switch item.payload {
        case .raster(let image):
            ZoomableImageView(
                image: image,
                resetZoomToken: resetZoomToken,
                accessibilityLabel: MarkdownImageAccessibility.fullscreenLabel(
                    alt: captionText
                )
            )
            .ignoresSafeArea()
        case .svg(let data):
            ZoomableSVGPreview(
                data: data,
                resetZoomToken: resetZoomToken,
                accessibilityLabel: MarkdownImageAccessibility.fullscreenLabel(
                    alt: captionText
                )
            )
            .padding(24)
        }
    }

    private var header: some View {
        HStack {
            Button {
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: 44, height: 44)
                    .background(.ultraThinMaterial, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(MarkdownImageAccessibility.closeLabel)

            Spacer()

            Button {
                resetZoomToken += 1
            } label: {
                Text(MarkdownImageAccessibility.resetZoomLabel)
                    .limeFont(13, weight: .semibold)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
                    .background(.ultraThinMaterial, in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(MarkdownImageAccessibility.resetZoomLabel)
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
    }

    @ViewBuilder
    private var caption: some View {
        if !captionText.isEmpty {
            Text(captionText)
                .font(.footnote)
                .foregroundStyle(.white.opacity(0.88))
                .multilineTextAlignment(.center)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(.black.opacity(0.45), in: Capsule())
                .padding(.horizontal, 24)
                .padding(.bottom, 20)
        }
    }

    private var captionText: String {
        let alt = item.context.alt.trimmingCharacters(in: .whitespacesAndNewlines)
        if !alt.isEmpty {
            return alt
        }
        let title = item.context.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return title
    }
}

private struct ZoomableSVGPreview: View {
    let data: Data
    let resetZoomToken: Int
    let accessibilityLabel: String

    @State private var scale: CGFloat = 1
    @State private var lastScale: CGFloat = 1
    @State private var offset: CGSize = .zero
    @State private var lastOffset: CGSize = .zero

    var body: some View {
        SVGPreviewView(data: data)
            .scaleEffect(scale)
            .offset(offset)
            .accessibilityLabel(accessibilityLabel)
            .gesture(
                MagnifyGesture()
                    .onChanged { value in
                        scale = min(max(lastScale * value.magnification, 1), 5)
                    }
                    .onEnded { _ in
                        lastScale = scale
                        if scale <= 1 {
                            resetPan()
                        }
                    }
            )
            .simultaneousGesture(
                DragGesture()
                    .onChanged { value in
                        guard scale > 1 else { return }
                        offset = CGSize(
                            width: lastOffset.width + value.translation.width,
                            height: lastOffset.height + value.translation.height
                        )
                    }
                    .onEnded { _ in
                        lastOffset = offset
                    }
            )
            .onTapGesture(count: 2) {
                if scale > 1 {
                    resetZoom()
                } else {
                    scale = 2.5
                    lastScale = 2.5
                }
            }
            .onChange(of: resetZoomToken) { _, _ in
                resetZoom()
            }
    }

    private func resetZoom() {
        scale = 1
        lastScale = 1
        resetPan()
    }

    private func resetPan() {
        offset = .zero
        lastOffset = .zero
    }
}

private struct ZoomableImageView: UIViewRepresentable {
    let image: UIImage
    let resetZoomToken: Int
    let accessibilityLabel: String

    func makeCoordinator() -> Coordinator {
        Coordinator(resetZoomToken: resetZoomToken)
    }

    func makeUIView(context: Context) -> ZoomableImageContainerView {
        let view = ZoomableImageContainerView()
        view.configure(image: image, accessibilityLabel: accessibilityLabel)
        return view
    }

    func updateUIView(_ view: ZoomableImageContainerView, context: Context) {
        view.configure(image: image, accessibilityLabel: accessibilityLabel)
        if context.coordinator.resetZoomToken != resetZoomToken {
            context.coordinator.resetZoomToken = resetZoomToken
            view.resetZoom()
        }
    }

    final class Coordinator {
        var resetZoomToken: Int

        init(resetZoomToken: Int) {
            self.resetZoomToken = resetZoomToken
        }
    }
}

private final class ZoomableImageContainerView: UIView, UIScrollViewDelegate {
    private let scrollView = UIScrollView()
    private let imageView = UIImageView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear

        scrollView.delegate = self
        scrollView.minimumZoomScale = 1
        scrollView.maximumZoomScale = 5
        scrollView.showsHorizontalScrollIndicator = false
        scrollView.showsVerticalScrollIndicator = false
        scrollView.bouncesZoom = true
        scrollView.backgroundColor = .clear
        addSubview(scrollView)

        imageView.contentMode = .scaleAspectFit
        scrollView.addSubview(imageView)

        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(handleDoubleTap))
        doubleTap.numberOfTapsRequired = 2
        scrollView.addGestureRecognizer(doubleTap)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func configure(image: UIImage, accessibilityLabel: String) {
        if imageView.image !== image {
            imageView.image = image
            resetZoom()
        }
        imageView.isAccessibilityElement = true
        imageView.accessibilityLabel = accessibilityLabel
        imageView.accessibilityTraits = .image
    }

    func resetZoom() {
        scrollView.setZoomScale(1, animated: false)
        imageView.frame = scrollView.bounds
        scrollView.contentSize = scrollView.bounds.size
        scrollView.contentOffset = .zero
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        scrollView.frame = bounds
        if scrollView.zoomScale <= scrollView.minimumZoomScale + 0.001 {
            imageView.frame = scrollView.bounds
            scrollView.contentSize = scrollView.bounds.size
        }
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? {
        imageView
    }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        let offsetX = max((scrollView.bounds.width - scrollView.contentSize.width) * 0.5, 0)
        let offsetY = max((scrollView.bounds.height - scrollView.contentSize.height) * 0.5, 0)
        imageView.center = CGPoint(
            x: scrollView.contentSize.width * 0.5 + offsetX,
            y: scrollView.contentSize.height * 0.5 + offsetY
        )
    }

    @objc private func handleDoubleTap(_ gesture: UITapGestureRecognizer) {
        if scrollView.zoomScale > scrollView.minimumZoomScale + 0.001 {
            scrollView.setZoomScale(scrollView.minimumZoomScale, animated: true)
            return
        }
        let targetScale: CGFloat = 2.5
        let width = scrollView.bounds.width / targetScale
        let height = scrollView.bounds.height / targetScale
        let location = gesture.location(in: imageView)
        let rect = CGRect(
            x: location.x - width / 2,
            y: location.y - height / 2,
            width: width,
            height: height
        )
        scrollView.zoom(to: rect, animated: true)
    }
}
