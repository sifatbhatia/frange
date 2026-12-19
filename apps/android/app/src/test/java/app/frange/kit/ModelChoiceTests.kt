package app.frange.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelChoiceTests {
    @Test
    fun extendedSiblingFoldsIntoOneRow() {
        val rows = ModelChoice.rows(listOf("gpt-6-luna", "gpt-6-luna-900k", "gpt-6.2-sol"))
        assertEquals(listOf("gpt-6-luna", "gpt-6.2-sol"), rows.map { it.baseId })
        assertEquals("gpt-6-luna-900k", rows[0].extendedId)
        assertTrue(rows[0].hasExtended)
        assertFalse(rows[1].hasExtended)
    }

    @Test
    fun loneVariantStillOffersItsBase() {
        val rows = ModelChoice.rows(listOf("gpt-6-luna-900k"))
        assertEquals(1, rows.size)
        assertEquals("gpt-6-luna", rows[0].baseId)
        assertEquals("gpt-6-luna-900k", rows[0].extendedId)
    }

    @Test
    fun suffixHelpersOnlyStripTheVariant() {
        assertTrue(ModelChoice.isContextVariant("gpt-6-luna-900k"))
        assertFalse(ModelChoice.isContextVariant("gpt-6-luna"))
        assertEquals("gpt-6-luna", ModelChoice.baseId("gpt-6-luna-900k"))
        assertEquals("gpt-6-luna", ModelChoice.baseId("gpt-6-luna"))
    }

    @Test
    fun capabilitiesFallBackFromVariantToBase() {
        val caps = mapOf("gpt-6-luna" to ModelCapabilities(contextWindow = 900_000, reasoning = true))
        val found = ModelChoice.capabilities(caps, "gpt-6-luna-900k")
        assertEquals(900_000, found?.contextWindow)
        assertNull(ModelChoice.capabilities(null, "gpt-6-luna"))
    }

    @Test
    fun contextOptionsOfferExtendedAndOnlyBudgetsBelowTheWindow() {
        val options = ModelChoice.contextOptions(hasExtended = true, window = 1_000_000)
        assertEquals(listOf("Auto", "Extended", "256K cap", "384K cap", "512K cap", "768K cap", "900K cap"), options.map { it.label })
        assertEquals(ModelChoice.ContextPick.Auto(extended = true), options[1].pick)
        assertEquals(ModelChoice.ContextPick.Cap(512_000), options[4].pick)
    }

    @Test
    fun contextOptionsNeverOfferACapAtOrAboveTheWindow() {
        val options = ModelChoice.contextOptions(hasExtended = false, window = 400_000)
        assertEquals(listOf("Standard", "256K cap", "384K cap"), options.map { it.label })
    }

    @Test
    fun capsStopAtTheAccountsRealExtendedBudget() {
        // This account's Codex catalog tops out at 872K: a 900K cap would be a promise it cannot keep.
        val options = ModelChoice.contextOptions(hasExtended = true, window = null, extendedWindow = 872_000)
        assertEquals(listOf("Auto", "Extended", "256K cap", "384K cap", "512K cap", "768K cap"), options.map { it.label })
        assertEquals("872K", options[1].detail)
        assertEquals(ModelChoice.ContextPick.Auto(extended = true), options[1].pick)
    }

    @Test
    fun aStatedExtendedBudgetLabelsTheSwitch() {
        val options = ModelChoice.contextOptions(hasExtended = true, window = 1_000_000, extendedWindow = 900_000)
        assertEquals("900K", options[1].detail)
        assertEquals("1M", options[0].detail)
    }

    @Test
    fun unknownWindowStillListsEveryBudget() {
        val options = ModelChoice.contextOptions(hasExtended = false, window = null)
        assertEquals(1 + ModelChoice.CONTEXT_PRESETS.size, options.size)
        assertEquals("Standard", options.first().label)
    }

    @Test
    fun budgetLabelsReadAsContextSizes() {
        assertEquals("256K", ModelChoice.budgetLabel(256_000))
        assertEquals("900K", ModelChoice.budgetLabel(900_000))
        assertEquals("1M", ModelChoice.budgetLabel(1_000_000))
    }

    @Test
    fun xhighIsExtraHigh() {
        assertEquals("Extra High", ReasoningEffort.label("xhigh"))
        assertEquals("Off", ReasoningEffort.label("none"))
        assertEquals("Default", ReasoningEffort.label(null))
    }

    @Test
    fun declaredLevelsBeatTheLadderAndRespectNoDisable() {
        val declared = ModelCapabilities(reasoning = true, reasoningEfforts = listOf("low", "high", "max"))
        assertEquals(listOf("low", "high", "max"), ReasoningEffort.choices(declared))

        val mandatory = ModelCapabilities(reasoning = true, canDisableReasoning = false)
        assertEquals(ReasoningEffort.LADDER.filter { it != "none" }, ReasoningEffort.choices(mandatory))

        assertEquals(emptyList<String>(), ReasoningEffort.choices(ModelCapabilities(reasoning = false)))
        assertEquals(ReasoningEffort.LADDER, ReasoningEffort.choices(null))
    }

    @Test
    fun offeredLevelsAreCheckedCaseInsensitively() {
        val caps = ModelCapabilities(reasoningEfforts = listOf("low", "high"))
        assertTrue(ReasoningEffort.isOffered("High", caps))
        assertFalse(ReasoningEffort.isOffered("xhigh", caps))
    }
}