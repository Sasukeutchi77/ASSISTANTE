package com.openjarvis.android.core.engine

import com.openjarvis.android.config.ExecutionMode
import com.openjarvis.android.storage.database.entity.DocumentEntity
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ConversationalFallbackEngineTest {

    private class FakeEngine(
        override val providerType: ProviderType,
        override val modelName: String,
        private val available: Boolean = true,
        private val chunksToEmit: List<StreamChunk>
    ) : InferenceEngine {
        var generateCalls = 0
        override suspend fun isAvailable(): Boolean = available
        override fun generateStream(
            messages: List<EngineMessage>,
            contextMemory: List<DocumentEntity>,
            tools: List<String>
        ): Flow<StreamChunk> = flow {
            generateCalls++
            for (c in chunksToEmit) {
                emit(c)
            }
        }
    }

    @Test
    fun testHybridPriorityGrokThenSecondaryCloudThenLan() = runBlocking {
        val grok = FakeEngine(
            ProviderType.CLOUD_GROK,
            "grok-4.7",
            available = false,
            chunksToEmit = emptyList()
        )
        val gemini = FakeEngine(
            ProviderType.CLOUD_GEMINI,
            "gemini-2.5-flash",
            available = true,
            chunksToEmit = listOf(
                StreamChunk.TextDelta("Réponse secondaire Gemini"),
                StreamChunk.Completed(10, 4, 6)
            )
        )
        val lan = FakeEngine(
            ProviderType.LAN_OLLAMA,
            "qwen2.5:7b",
            available = true,
            chunksToEmit = listOf(
                StreamChunk.TextDelta("Réponse LAN"),
                StreamChunk.Completed(5, 2, 3)
            )
        )

        val engine = ConversationalFallbackEngine(grok, listOf(gemini), lan)
        val res = engine.executeWithFallback(
            executionMode = ExecutionMode.HYBRID,
            messages = listOf(EngineMessage("user", "Explique TLS 1.3"))
        )

        assertTrue(res.success)
        assertEquals(ProviderType.CLOUD_GEMINI, res.providerUsed)
        assertEquals("gemini-2.5-flash", res.modelUsed)
        assertEquals("Réponse secondaire Gemini", res.text)
        assertTrue(res.fallbackOccurred)
        assertFalse(res.midStreamFallback)
        assertEquals(0, grok.generateCalls)
        assertEquals(1, gemini.generateCalls)
        assertEquals(0, lan.generateCalls)
    }

    @Test
    fun testMidStreamFailureFallsBackCleanlyWithoutDuplication() = runBlocking {
        val grok = FakeEngine(
            ProviderType.CLOUD_GROK,
            "grok-4.7",
            available = true,
            chunksToEmit = listOf(
                StreamChunk.TextDelta("Début cassé "),
                StreamChunk.Error("Connexion xAI perdue en cours de flux")
            )
        )
        val lan = FakeEngine(
            ProviderType.LAN_OLLAMA,
            "qwen2.5:7b",
            available = true,
            chunksToEmit = listOf(
                StreamChunk.TextDelta("Réponse complète propre via LAN."),
                StreamChunk.Completed(12, 4, 8)
            )
        )

        val uiBuffer = StringBuilder()
        var resetCount = 0

        val engine = ConversationalFallbackEngine(grok, emptyList(), lan)
        val res = engine.executeWithFallback(
            executionMode = ExecutionMode.HYBRID,
            messages = listOf(EngineMessage("user", "Bonjour")),
            onStreamReset = {
                resetCount++
                uiBuffer.clear()
            },
            onStreamDelta = { delta ->
                uiBuffer.append(delta)
            }
        )

        assertTrue(res.success)
        assertTrue(res.fallbackOccurred)
        assertTrue(res.midStreamFallback)
        assertEquals(1, resetCount)
        assertEquals(ProviderType.LAN_OLLAMA, res.providerUsed)
        assertEquals("Réponse complète propre via LAN.", res.text)
        assertEquals("Réponse complète propre via LAN.", uiBuffer.toString())
        assertFalse(uiBuffer.toString().contains("Début cassé"))
    }

    @Test
    fun testCloudOnlyNeverUsesLanAndAllDownReturnsExplicitOfflineNotice() = runBlocking {
        val grok = FakeEngine(
            ProviderType.CLOUD_GROK,
            "grok-4.7",
            available = true,
            chunksToEmit = listOf(StreamChunk.Error("Crédits insuffisants (HTTP 402)"))
        )
        val lan = FakeEngine(
            ProviderType.LAN_OLLAMA,
            "qwen2.5:7b",
            available = true,
            chunksToEmit = listOf(StreamChunk.TextDelta("LAN should not run"))
        )

        val engine = ConversationalFallbackEngine(grok, emptyList(), lan)
        val res = engine.executeWithFallback(
            executionMode = ExecutionMode.CLOUD_ONLY,
            messages = listOf(EngineMessage("user", "Question complexe"))
        )

        assertFalse(res.success)
        assertNull(res.providerUsed)
        assertEquals("NONE", res.providerUsedName)
        assertEquals(0, lan.generateCalls)
        assertTrue(res.text.contains("Aucun moteur cloud", ignoreCase = true))
    }

    @Test
    fun testLanOnlyWithoutLanAndLocalOnlyWithoutEmbeddedLlmAreHonest() = runBlocking {
        val grok = FakeEngine(
            ProviderType.CLOUD_GROK,
            "grok-4.7",
            available = true,
            chunksToEmit = listOf(StreamChunk.TextDelta("Should never run"))
        )
        val lanUnavailable = FakeEngine(
            ProviderType.LAN_OLLAMA,
            "qwen2.5:7b",
            available = false,
            chunksToEmit = emptyList()
        )

        val engine = ConversationalFallbackEngine(grok, emptyList(), lanUnavailable)

        val lanRes = engine.executeWithFallback(
            executionMode = ExecutionMode.LAN_ONLY,
            messages = listOf(EngineMessage("user", "Test LAN"))
        )
        assertFalse(lanRes.success)
        assertEquals(0, grok.generateCalls)
        assertTrue(lanRes.text.contains("réseau local", ignoreCase = true))

        val localRes = engine.executeWithFallback(
            executionMode = ExecutionMode.LOCAL_ONLY,
            messages = listOf(EngineMessage("user", "Explique la physique quantique"))
        )
        assertFalse(localRes.success)
        assertEquals("LOCAL_ONLY", localRes.providerUsedName)
        assertEquals("none", localRes.modelUsed)
        assertEquals(0, grok.generateCalls)
        assertTrue(localRes.text.contains("aucun modèle conversationnel embarqué", ignoreCase = true))
    }
}
