import Foundation
import XCTest
@testable import FrangeKit

final class MediaRefTests: XCTestCase {
    private let url = "frange-media:abcDEF123_-xyz7890qrst?n=chart.png&t=image%2Fpng&s=2056"

    func testParsesIdNameMimeSize() {
        let ref = MediaRef.parse(url)
        XCTAssertNotNil(ref)
        XCTAssertEqual("abcDEF123_-xyz7890qrst", ref?.id)
        XCTAssertEqual("chart.png", ref?.name)
        XCTAssertEqual("image/png", ref?.mime)
        XCTAssertEqual(2056, ref?.size)
        XCTAssertTrue(ref?.isImage ?? false)
        XCTAssertFalse(ref?.isAudio ?? true)
    }

    func testDecodesPercentInParams() {
        let ref = MediaRef.parse("frange-media:id42?n=my%20report.pdf&t=application%2Fpdf&s=69")
        XCTAssertEqual("my report.pdf", ref?.name)
        XCTAssertEqual("application/pdf", ref?.mime)
        XCTAssertFalse(ref?.isImage ?? true)
    }

    func testRejectsOtherSchemesAndEmptyId() {
        XCTAssertNil(MediaRef.parse("https://x/y.png"))
        XCTAssertNil(MediaRef.parse("frange-media:?n=x"))
        XCTAssertNil(MediaRef.parse("frange-media:"))
    }

    func testMissingParamsDefault() {
        let ref = MediaRef.parse("frange-media:onlyid")
        XCTAssertEqual("onlyid", ref?.name)
        XCTAssertEqual("application/octet-stream", ref?.mime)
        XCTAssertEqual(-1, ref?.size)
    }

    func testTagMatchesEmbedAndLink() throws {
        let embed = try XCTUnwrap(MediaRef.tag("![chart.png](\(url))"))
        XCTAssertEqual("chart.png", embed.name)
        XCTAssertEqual("abcDEF123_-xyz7890qrst", embed.ref.id)
        XCTAssertTrue(embed.embed)

        let link = try XCTUnwrap(MediaRef.tag("[report.pdf](frange-media:x1?t=application%2Fpdf)"))
        XCTAssertFalse(link.embed)
    }

    func testTagRejectsMixedText() {
        XCTAssertNil(MediaRef.tag("see ![x](\(url)) here"))
        XCTAssertNil(MediaRef.tag("plain text"))
        XCTAssertNil(MediaRef.tag("[x](https://example.com)"))
    }

    func testMarkdownEmitsMediaBlockForTagLines() {
        let blocks = Markdown.parse("intro\n\n![chart.png](\(url))\n\n[report.pdf](frange-media:y9?t=application%2Fpdf)\n\noutro")
        let media = blocks.compactMap { block -> (name: String, ref: MediaRef, embed: Bool)? in
            guard case let .media(name, ref, embed) = block else { return nil }
            return (name, ref, embed)
        }
        XCTAssertEqual(2, media.count)
        XCTAssertTrue(media[0].embed)
        XCTAssertFalse(media[1].embed)
        XCTAssertTrue(blocks.contains { guard case let .paragraph(text) = $0 else { return false }; return text.contains("intro") })
    }

    func testFormatBytesLabels() {
        XCTAssertEqual("69 B", MediaRef.formatBytes(69))
        XCTAssertEqual("2.0 KB", MediaRef.formatBytes(2056))
        XCTAssertEqual("1.5 MB", MediaRef.formatBytes(1536 * 1024))
        XCTAssertEqual("", MediaRef.formatBytes(-1))
    }
}
