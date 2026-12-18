import Testing
@testable import LimeAgent

@Suite("ServerAddress")
struct ServerAddressTests {
    @Test func trimsWhitespaceAndTrailingSlash() {
        #expect(ServerAddress.normalize("  http://192.168.1.20:8787/  ") == "http://192.168.1.20:8787")
    }

    @Test func prependsHTTPWhenSchemeIsMissing() {
        #expect(ServerAddress.normalize("192.168.1.20:8787") == "http://192.168.1.20:8787")
    }

    @Test func preservesHTTPSAndPathPrefix() {
        #expect(ServerAddress.normalize("https://example.com/lime/") == "https://example.com/lime")
    }

    @Test func removesRepeatedTrailingSlashes() {
        #expect(ServerAddress.normalize("http://localhost:8787///") == "http://localhost:8787")
    }

    @Test func rejectsEmptyAddress() {
        #expect(ServerAddress.normalize("   \n ") == nil)
    }

    @Test func rejectsMissingHost() {
        #expect(ServerAddress.normalize("http://") == nil)
        #expect(ServerAddress.normalize("https:///") == nil)
    }

    @Test func rejectsUnsupportedSchemes() {
        #expect(ServerAddress.normalize("ftp://example.com") == nil)
    }
}
