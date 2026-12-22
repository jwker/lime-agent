import Foundation

enum MarkdownURLNormalizer {
    private static let hexDigits = Array("0123456789ABCDEF".utf8)
    private static let allowedASCII = Set(
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789;/?:@&=+$,-_.!~*'()#".utf8
    )

    /// Matches markdown-it's URL normalization: keep existing percent escapes,
    /// encode spaces/non-ASCII and reserved-delimiter bytes as uppercase UTF-8 escapes.
    static func normalizeDestination(_ destination: String) -> String {
        let bytes = Array(destination.utf8)
        var output: [UInt8] = []
        output.reserveCapacity(bytes.count)
        var index = 0
        while index < bytes.count {
            let byte = bytes[index]
            if byte == 0x25,
               index + 2 < bytes.count,
               isHex(bytes[index + 1]),
               isHex(bytes[index + 2]) {
                output.append(contentsOf: bytes[index...index + 2])
                index += 3
                continue
            }
            if allowedASCII.contains(byte) {
                output.append(byte)
            } else {
                output.append(0x25)
                output.append(hexDigits[Int(byte >> 4)])
                output.append(hexDigits[Int(byte & 0x0F)])
            }
            index += 1
        }
        return String(decoding: output, as: UTF8.self)
    }

    /// Matches markdown-it's `normalizeLinkText`: percent-decode bare URL text
    /// to a readable label while keeping reserved URL delimiters escaped.
    static func displayText(_ destination: String) -> String {
        let bytes = Array(destination.utf8)
        var output: [UInt8] = []
        output.reserveCapacity(bytes.count)
        var index = 0
        while index < bytes.count {
            guard bytes[index] == 0x25,
                  index + 2 < bytes.count,
                  isHex(bytes[index + 1]),
                  isHex(bytes[index + 2]) else {
                output.append(bytes[index])
                index += 1
                continue
            }
            var run: [UInt8] = []
            while index + 2 < bytes.count,
                  bytes[index] == 0x25,
                  isHex(bytes[index + 1]),
                  isHex(bytes[index + 2]) {
                run.append(
                    (hexValue(bytes[index + 1]) << 4) | hexValue(bytes[index + 2])
                )
                index += 3
            }
            appendDecoded(run, to: &output)
        }
        return String(decoding: output, as: UTF8.self)
    }

    private static let displayReserved = Set(";/?:@&=+$,#%".utf8)
    private static let replacementScalar = Array("\u{FFFD}".utf8)

    private static func appendDecoded(_ bytes: [UInt8], to output: inout [UInt8]) {
        var index = 0
        while index < bytes.count {
            let first = bytes[index]
            if first < 0x80 {
                if displayReserved.contains(first) {
                    output.append(0x25)
                    output.append(hexDigits[Int(first >> 4)])
                    output.append(hexDigits[Int(first & 0x0F)])
                } else {
                    output.append(first)
                }
                index += 1
                continue
            }
            if first & 0xE0 == 0xC0, index + 1 < bytes.count {
                let second = bytes[index + 1]
                if second & 0xC0 == 0x80 {
                    let scalar = (Int(first & 0x1F) << 6) | Int(second & 0x3F)
                    if scalar < 0x80 {
                        appendReplacement(count: 2, to: &output)
                    } else {
                        appendScalar(scalar, to: &output)
                    }
                    index += 2
                    continue
                }
            }
            if first & 0xF0 == 0xE0, index + 2 < bytes.count {
                let second = bytes[index + 1]
                let third = bytes[index + 2]
                if second & 0xC0 == 0x80, third & 0xC0 == 0x80 {
                    let scalar = (Int(first & 0x0F) << 12)
                        | (Int(second & 0x3F) << 6)
                        | Int(third & 0x3F)
                    if scalar < 0x800 || (0xD800...0xDFFF).contains(scalar) {
                        appendReplacement(count: 3, to: &output)
                    } else {
                        appendScalar(scalar, to: &output)
                    }
                    index += 3
                    continue
                }
            }
            if first & 0xF8 == 0xF0, index + 3 < bytes.count {
                let second = bytes[index + 1]
                let third = bytes[index + 2]
                let fourth = bytes[index + 3]
                if second & 0xC0 == 0x80,
                   third & 0xC0 == 0x80,
                   fourth & 0xC0 == 0x80 {
                    let scalar = (Int(first & 0x07) << 18)
                        | (Int(second & 0x3F) << 12)
                        | (Int(third & 0x3F) << 6)
                        | Int(fourth & 0x3F)
                    if scalar < 0x10000 || scalar > 0x10FFFF {
                        appendReplacement(count: 4, to: &output)
                    } else {
                        appendScalar(scalar, to: &output)
                    }
                    index += 4
                    continue
                }
            }
            appendReplacement(count: 1, to: &output)
            index += 1
        }
    }

    private static func appendScalar(_ scalar: Int, to output: inout [UInt8]) {
        output.append(contentsOf: String(UnicodeScalar(scalar)!).utf8)
    }

    private static func appendReplacement(count: Int, to output: inout [UInt8]) {
        for _ in 0..<count {
            output.append(contentsOf: replacementScalar)
        }
    }

    private static func hexValue(_ byte: UInt8) -> UInt8 {
        if (0x30...0x39).contains(byte) {
            return byte - 0x30
        }
        if (0x41...0x46).contains(byte) {
            return byte - 0x41 + 10
        }
        return byte - 0x61 + 10
    }

    private static func isHex(_ byte: UInt8) -> Bool {
        (0x30...0x39).contains(byte)
            || (0x41...0x46).contains(byte)
            || (0x61...0x66).contains(byte)
    }
}
