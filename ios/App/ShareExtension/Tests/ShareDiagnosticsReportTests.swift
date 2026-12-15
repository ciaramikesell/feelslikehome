#if DEBUG && FLH_SHARE_DIAGNOSTICS
import Foundation
import Testing
@testable import ShareExtensionCore

@Test func urlReportKeepsHostOnly() throws {
    let url = try #require(URL(string: "https://www.example-portal.com/homedetails/123-Main-St-Town-ST-00000/999_zpid/?utm=x#photos"))
    let payload = ShareDiagnosticsReport.describeURL(url)
    #expect(payload == .url(scheme: "https", host: "www.example-portal.com", pathSegments: 3, hasQuery: true, hasFragment: true))
    let line = ShareDiagnosticsReport.line(for: payload)
    #expect(!line.contains("Main"))
    #expect(!line.contains("zpid"))
    #expect(!line.contains("utm"))
}

@Test func nonWebURLsShowNoHost() throws {
    let url = try #require(URL(string: "portalapp://listing/123-Main-St"))
    #expect(ShareDiagnosticsReport.describeURL(url) == .url(scheme: "portalapp", host: nil, pathSegments: 0, hasQuery: false, hasFragment: false))
}

@Test func textReportCountsWithoutContent() {
    let text = "Check out 123 Main St!\nhttps://www.example-portal.com/home/1 and portalapp://x"
    let payload = ShareDiagnosticsReport.describeText(text)
    #expect(payload == .text(characters: text.count, lines: 2, urlHosts: ["www.example-portal.com"], otherURLs: 1))
    #expect(!ShareDiagnosticsReport.line(for: payload).contains("Main"))
}

@Test func renderedReportHasNoContent() {
    let items = [ShareDiagnosticsItem(titleCharacters: 12, contentTextCharacters: nil, attachments: [
        ShareDiagnosticsAttachment(typeIdentifiers: ["public.url"], payloads: [
            ShareDiagnosticsReport.describeURL(URL(string: "https://www.example-portal.com/a/123-Main-St")!),
        ]),
        ShareDiagnosticsAttachment(typeIdentifiers: ["public.png", "public.image"], payloads: [
            .image(representation: "file", width: 1179, height: 2556, bytes: 2_000_000),
        ]),
    ])]
    let report = ShareDiagnosticsReport.render(items: items, osVersion: "26.2", deviceModel: "iPhone", date: Date(timeIntervalSince1970: 0))
    #expect(report.contains("attachments: 2"))
    #expect(report.contains("host www.example-portal.com"))
    #expect(report.contains("1179×2556"))
    #expect(!report.contains("Main"))
    #expect(report.hasPrefix("FLH share diagnostics v1 · 1970-01-01 00:00 UTC"))
}
#endif
