import UIKit

enum WorkspacePresentation {
    static func typeLabel(for previewType: WorkspacePreviewType) -> String {
        switch previewType {
        case .markdown:
            return "Markdown"
        case .html:
            return "HTML"
        case .image:
            return "图片"
        case .unsupported:
            return "不支持预览"
        }
    }

    static func typeLabel(for entry: WorkspaceEntry) -> String {
        if entry.isDirectory {
            return "文件夹"
        }
        return typeLabel(for: entry.filePreviewType)
    }

    static func iconName(for entry: WorkspaceEntry) -> String {
        if entry.isDirectory {
            return "folder"
        }
        switch entry.filePreviewType {
        case .markdown:
            return "doc.richtext"
        case .html:
            return "globe"
        case .image:
            return "photo"
        case .unsupported:
            return "doc"
        }
    }

    static func isSVGPath(_ path: String) -> Bool {
        let withoutQuery = path
            .split(separator: "?", maxSplits: 1)
            .first
            .map(String.init) ?? path
        return withoutQuery.lowercased().hasSuffix(".svg")
    }

    static func formatFileSize(_ bytes: Int) -> String {
        guard bytes >= 1024 else {
            return "\(bytes) B"
        }
        let units = ["KB", "MB", "GB"]
        var value = Double(bytes) / 1024
        var unitIndex = 0
        while value >= 1024, unitIndex < units.count - 1 {
            value /= 1024
            unitIndex += 1
        }
        let rounded = value >= 10 ? value.rounded() : (value * 10).rounded() / 10
        let text = rounded == rounded.rounded()
            ? String(Int(rounded))
            : String(format: "%.1f", rounded)
        return "\(text) \(units[unitIndex])"
    }
}

enum WorkspaceImagePayload {
    case svg(Data)
    case raster(UIImage)

    static func decode(data: Data, isSVG: Bool) -> WorkspaceImagePayload? {
        if isSVG {
            return data.isEmpty ? nil : .svg(data)
        }
        guard let image = UIImage(data: data) else { return nil }
        return .raster(image)
    }
}
