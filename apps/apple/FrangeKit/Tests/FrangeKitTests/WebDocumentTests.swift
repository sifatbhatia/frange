import XCTest
@testable import FrangeKit

final class WebDocumentTests: XCTestCase {

    private func spec(html: String? = "<div>x</div>", functions: [String: String]? = nil, expressions: [String: String]? = nil) -> ActivityContent {
        ActivityContent(status: "ready", html: html, jsFunctions: functions, jsExpressions: expressions)
    }

    func testDocumentCarriesTheExactCsp() {
        let doc = WebDocument.activity(spec())
        XCTAssertTrue(doc.source.contains("<meta http-equiv=\"Content-Security-Policy\" content=\"\(WebDocument.contentSecurityPolicy)\">"))
        XCTAssertTrue(WebDocument.contentSecurityPolicy.contains("default-src 'none'"))
    }

    func testThemeVariablesArePresent() {
        XCTAssertTrue(WebDocument.activity(spec()).source.contains("--frange-accent:#8DB8E8"))
    }

    func testEntriesSortedByKeyFunctionsBeforeExpressions() {
        let doc = WebDocument.activity(spec(
            functions: ["zeta": "function z(){}", "alpha": "function a(){}"],
            expressions: ["zulu": "1+1", "boot": "2+2"]))
        let src = doc.source
        let ia = src.range(of: "window[\"alpha\"] = function a(){};")
        let iz = src.range(of: "window[\"zeta\"] = function z(){};")
        let ib = src.range(of: "window[\"boot\"] = (2+2);")
        let izu = src.range(of: "window[\"zulu\"] = (1+1);")
        XCTAssertNotNil(ia)
        XCTAssertNotNil(iz)
        XCTAssertNotNil(ib)
        XCTAssertNotNil(izu)
        if let ia, let iz, let ib, let izu {
            XCTAssertLessThan(ia.lowerBound, iz.lowerBound)
            XCTAssertLessThan(iz.lowerBound, ib.lowerBound)
            XCTAssertLessThan(ib.lowerBound, izu.lowerBound)
        }
    }

    func testScriptClosingNameIsEscaped() {
        let doc = WebDocument.activity(spec(functions: ["x</script><script>alert(1)</script>": "function a(){}"]))
        XCTAssertFalse(doc.source.contains("window[\"x</script>"))
        // JSONEncoder also escapes "/", so the page holds \u003c\/script>.
        XCTAssertTrue(doc.source.contains("\\u003c\\/script>"))
    }

    func testExpressionsReportErrorsToTheHost() {
        let doc = WebDocument.activity(spec(expressions: ["boot": "boom()"]))
        XCTAssertTrue(doc.source.contains("catch (e) { window.__frangeCardError(e) }"))
    }

    func testPreviewAlsoCarriesTheCsp() {
        XCTAssertTrue(WebDocument.preview("<div>preview</div>").source.contains(WebDocument.contentSecurityPolicy))
    }
}
