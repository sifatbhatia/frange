import Foundation
import XCTest
@testable import FrangeKit

final class HighlightTests: XCTestCase {
    /// Spans paired with the text they cover (UTF-16 offsets).
    private func kinds(_ text: String, _ lang: String) -> [(Highlight.Kind, String)] {
        let t = Array(text.utf16)
        return Highlight.spans(text, language: lang).map {
            ($0.kind, String(decoding: t[$0.start ..< $0.end], as: UTF16.self))
        }
    }

    private func has(_ text: String, _ lang: String, _ kind: Highlight.Kind, _ needle: String) -> Bool {
        kinds(text, lang).contains { $0.0 == kind && $0.1 == needle }
    }

    func testKotlinKeywordsStringsComments() {
        let code = "fun main() { // hi\n  val s = \"x\" // done\n}"
        XCTAssertTrue(has(code, "kotlin", .keyword, "fun"))
        XCTAssertTrue(has(code, "kotlin", .keyword, "val"))
        XCTAssertTrue(has(code, "kotlin", .string, "\"x\""))
        XCTAssertTrue(has(code, "kotlin", .comment, "// hi"))
        XCTAssertTrue(has(code, "kotlin", .function, "main"))
    }

    func testPythonDefTypesNumbers() {
        let code = "def total(xs):\n    return sum(xs) + 3.5  # tail\nclass A: pass\n"
        XCTAssertTrue(has(code, "python", .keyword, "def"))
        XCTAssertTrue(has(code, "python", .keyword, "return"))
        XCTAssertTrue(has(code, "python", .number, "3.5"))
        XCTAssertTrue(has(code, "python", .comment, "# tail"))
        XCTAssertTrue(has(code, "python", .type, "A"))
    }

    func testJsonKeysValuesLiterals() {
        let code = "{\"a\": 1, \"b\": \"x\", \"ok\": true}"
        XCTAssertTrue(has(code, "json", .attribute, "\"a\""))
        XCTAssertTrue(has(code, "json", .string, "\"x\""))
        XCTAssertTrue(has(code, "json", .number, "1"))
        XCTAssertTrue(has(code, "json", .number, "true"))
    }

    func testHtmlTagsAttributesAndInlineScript() {
        let code = "<div class=\"x\">hi</div><script>const n = 1 // go</script><style>body { color: red }</style>"
        let spans = kinds(code, "html")
        XCTAssertTrue(spans.contains { $0.0 == .type && $0.1 == "<div" })
        XCTAssertTrue(spans.contains { $0.0 == .attribute && $0.1 == "class" })
        XCTAssertTrue(spans.contains { $0.0 == .string && $0.1 == "\"x\"" })
        XCTAssertTrue(spans.contains { $0.0 == .keyword && $0.1 == "const" })
        XCTAssertTrue(spans.contains { $0.0 == .comment && $0.1 == "// go" })
        XCTAssertTrue(spans.contains { $0.0 == .attribute && $0.1 == "color" })
    }

    func testHtmlCommentIsComment() {
        XCTAssertTrue(has("<p><!-- note --></p>", "html", .comment, "<!-- note -->"))
    }

    func testUnterminatedStringDoesNotHang() {
        let code = "val s = \"abc\nval t = 2"
        let spans = Highlight.spans(code, language: "kotlin")
        // string ends at the newline, rest still tokenizes
        XCTAssertTrue(spans.contains { $0.kind == .keyword })
        XCTAssertTrue(spans.allSatisfy { $0.end <= Array(code.utf16).count })
    }

    func testNestedBlockComments() {
        let code = "/* a /* b */ c */ val x = 1"
        let spans = Highlight.spans(code, language: "rust")
        let valOffset = code.components(separatedBy: "val").first!.utf16.count - 1
        XCTAssertTrue(spans.contains { $0.kind == .comment && $0.start == 0 && $0.end == valOffset })
        XCTAssertTrue(has(code, "rust", .keyword, "val"))
    }

    func testUnknownLanguageIsPlain() {
        XCTAssertEqual(Highlight.spans("anything", language: "brainfuck"), [])
        XCTAssertEqual(Highlight.spans("anything", language: ""), [])
    }

    func testPythonTripleQuotedDocstring() {
        let code = "def f():\n    \"\"\"Lines and Blank\nInline comments\nValues as strings\"\"\"\n    return 1"
        // docstring body must not be tokenized as code
        XCTAssertFalse(has(code, "python", .keyword, "and"))
        XCTAssertFalse(has(code, "python", .type, "Lines"))
        XCTAssertFalse(has(code, "python", .type, "Values"))
        XCTAssertTrue(has(code, "python", .string, "\"\"\"Lines and Blank\nInline comments\nValues as strings\"\"\""))
        XCTAssertTrue(has(code, "python", .keyword, "return"))
    }

    func testPythonPrefixedAndSingleTripleAndUnterminated() {
        XCTAssertTrue(has("s = rb\"\"\"x\\ny\"\"\"", "python", .string, "\"\"\"x\\ny\"\"\""))
        XCTAssertTrue(has("s = '''a\nb'''", "python", .string, "'''a\nb'''"))
        let code = "s = \"\"\"unterminated\nstill string"
        XCTAssertTrue(has(code, "python", .string, "\"\"\"unterminated\nstill string"))
    }

    func testKotlinTripleQuotedRawString() {
        let code = "val s = \"\"\"line one\nline two val\n\"\"\""
        XCTAssertTrue(has(code, "kotlin", .string, "\"\"\"line one\nline two val\n\"\"\""))
        // "val" inside the raw string is not a keyword
        XCTAssertEqual(Highlight.spans(code, language: "kotlin").filter { $0.kind == .keyword }.count, 1)
    }

    func testJsTemplateLiteralSpansWhole() {
        let code = "const s = `hello ${name}\nbye`"
        XCTAssertTrue(has(code, "js", .string, "`hello ${name}\nbye`"))
        XCTAssertTrue(has(code, "js", .keyword, "const"))
    }

    func testGoBacktickRawString() {
        XCTAssertTrue(has("var s = `a\nb`", "go", .string, "`a\nb`"))
    }

    func testRustRawStrings() {
        XCTAssertTrue(has("let s = r\"a b\"", "rust", .string, "r\"a b\""))
        XCTAssertTrue(has("let s = r#\"a \"b\" c\"#", "rust", .string, "r#\"a \"b\" c\"#"))
        XCTAssertTrue(has("let s = br##\"x \"y\"\"##", "rust", .string, "br##\"x \"y\"\"##"))
        XCTAssertTrue(has("let s = r#\"unterminated", "rust", .string, "r#\"unterminated"))
    }

    func testCsharpVerbatimString() {
        XCTAssertTrue(has("var s = @\"a\"\"b\"", "cs", .string, "\"a\"\"b\""))
    }

    func testTomlMultiLineStrings() {
        let code = "k = \"\"\"a\nb\"\"\"\nt = '''c\nd'''"
        XCTAssertTrue(has(code, "toml", .string, "\"\"\"a\nb\"\"\""))
        XCTAssertTrue(has(code, "toml", .string, "'''c\nd'''"))
        XCTAssertFalse(has(code, "toml", .string, "\"\"\"a"))
    }

    func testMarkdownHeadingsAndCode() {
        let md = "# Title\nsome `inline` and **bold**\n```kotlin\nval x = 1\n```"
        XCTAssertTrue(has(md, "markdown", .type, "# Title"))
        XCTAssertTrue(has(md, "markdown", .string, "`inline`"))
        XCTAssertTrue(has(md, "markdown", .attribute, "**bold**"))
    }
}
