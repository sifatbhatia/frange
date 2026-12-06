package app.frange.kit

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebDocumentTest {

    private fun spec(
        html: String? = "<div>x</div>",
        css: String? = null,
        functions: Map<String, String>? = null,
        expressions: Map<String, String>? = null,
    ) = ActivityContent(
        status = "ready",
        html = html,
        css = css,
        jsFunctions = functions,
        jsExpressions = expressions,
    )

    @Test
    fun documentCarriesTheExactCsp() {
        val doc = WebDocument.activity(spec())
        assertTrue(doc.source.contains("<meta http-equiv=\"Content-Security-Policy\" content=\"${WebDocument.CONTENT_SECURITY_POLICY}\">"))
        assertTrue(WebDocument.CONTENT_SECURITY_POLICY.contains("default-src 'none'"))
    }

    @Test
    fun themeVariablesArePresent() {
        assertTrue(WebDocument.activity(spec()).source.contains("--frange-accent:#8DB8E8"))
    }

    @Test
    fun entriesSortedByKeyFunctionsBeforeExpressions() {
        val doc = WebDocument.activity(spec(
            functions = mapOf("zeta" to "function z(){}", "alpha" to "function a(){}"),
            expressions = mapOf("zulu" to "1+1", "boot" to "2+2"),
        ))
        val ia = doc.source.indexOf("window[\"alpha\"] = function a(){};")
        val iz = doc.source.indexOf("window[\"zeta\"] = function z(){};")
        val ib = doc.source.indexOf("window[\"boot\"] = (2+2);")
        val izu = doc.source.indexOf("window[\"zulu\"] = (1+1);")
        assertTrue(ia >= 0 && iz > ia)
        assertTrue(ib > iz && izu > ib)
    }

    @Test
    fun scriptClosingNameIsEscaped() {
        val doc = WebDocument.activity(spec(functions = mapOf("x</script><script>alert(1)</script>" to "function a(){}")))
        assertFalse(doc.source.contains("window[\"x</script>"))
        assertTrue(doc.source.contains("\\u003c/script>"))
    }

    @Test
    fun expressionsReportErrorsToTheHost() {
        val doc = WebDocument.activity(spec(expressions = mapOf("boot" to "boom()")))
        assertTrue(doc.source.contains("catch (e) { window.__frangeCardError(e) }"))
    }

    @Test
    fun previewAlsoCarriesTheCsp() {
        assertTrue(WebDocument.preview("<div>preview</div>").source.contains(WebDocument.CONTENT_SECURITY_POLICY))
    }
}
