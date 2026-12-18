import Foundation

enum WorkspacePreviewType: String, Decodable, Equatable, Sendable {
    case html
    case markdown
    case image
    case unsupported

    init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = WorkspacePreviewType(rawValue: raw) ?? .unsupported
    }
}

enum WorkspaceFileStatus: String, Decodable, Equatable, Sendable {
    case ready
    case unsupported
    case tooLarge = "too_large"

    init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = WorkspaceFileStatus(rawValue: raw) ?? .unsupported
    }
}

enum WorkspaceEntryKind: String, Decodable, Equatable, Sendable {
    case directory
    case file

    init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = WorkspaceEntryKind(rawValue: raw) ?? .file
    }
}

struct WorkspaceEntry: Decodable, Equatable, Identifiable, Sendable {
    let name: String
    let path: String
    let type: WorkspaceEntryKind
    let size: Int?
    let previewType: WorkspacePreviewType?

    var id: String { path }
    var isDirectory: Bool { type == .directory }
    var fileSize: Int { size ?? 0 }
    var filePreviewType: WorkspacePreviewType { previewType ?? .unsupported }
}

struct WorkspaceTreeResponse: Decodable, Equatable, Sendable {
    let path: String
    let entries: [WorkspaceEntry]
}

struct WorkspaceFileMetadata: Decodable, Equatable, Sendable {
    let path: String
    let name: String
    let size: Int
    let previewType: WorkspacePreviewType
    let status: WorkspaceFileStatus
    let previewUrl: String?
    let limitBytes: Int?
    let content: String?

    var isUnsupported: Bool {
        status == .unsupported || previewType == .unsupported
    }

    var isTooLarge: Bool {
        status == .tooLarge
    }

    var isReadyImage: Bool {
        status == .ready && previewType == .image
    }

    var isReadyMarkdown: Bool {
        status == .ready && previewType == .markdown
    }

    var isReadyHTML: Bool {
        status == .ready && previewType == .html
    }
}

struct PreviewTicketResponse: Decodable, Equatable, Sendable {
    let expiresAt: String
}
