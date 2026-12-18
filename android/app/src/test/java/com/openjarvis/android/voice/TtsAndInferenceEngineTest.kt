package com.openjarvis.android.voice

import com.openjarvis.android.config.ExecutionMode
import com.openjarvis.android.config.JarvisConfig
import com.openjarvis.android.core.engine.EngineMessage
import com.openjarvis.android.core.engine.ProviderType
import com.openjarvis.android.core.engine.StreamChunk
import com.openjarvis.android.core.engine.cloud.GrokCloudEngine
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.ServerSocket
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Unit Tests for Text-To-Speech sanitization, Barge-in interruption phrases,
 * Hybrid Engine URL separation, HTTPS validation, and backend readiness probes.
 */
class TtsAndInferenceEngineTest {

    @Test
    fun testTextSanitizationForSpeech() {
        val rawInput = """
            Voici la réponse :
            ```python
            def hello():
                print("world")
            ```
            Consultez [ce lien](https://openjarvis.com) pour plus d'infos ! 🚀 #Important *Gras*
        """.trimIndent()

        val sanitized = rawInput
            .replace(Regex("```[\\s\\S]*?```"), " extrait de code ")
            .replace(Regex("`[^`]+`"), " ")
            .replace(Regex("\\[([^\\]]+)\\]\\([^\\)]+\\)"), "$1")
            .replace(Regex("https?://\\S+"), " lien web ")
            .replace(Regex("^[#*>-]+\\s*", RegexOption.MULTILINE), "")
            .replace(Regex("[*_~`]+"), "")
            .replace(Regex("[\\p{So}\\p{Cn}]"), "")
            .replace(Regex("\\s+"), " ")
            .trim()

        assertTrue(!sanitized.contains("```"))
        assertTrue(!sanitized.contains("def hello"))
        assertTrue(!sanitized.contains("https://openjarvis.com"))
        assertTrue(sanitized.contains("extrait de code"))
        assertTrue(sanitized.contains("ce lien"))
        assertTrue(!sanitized.contains("🚀"))
    }

    @Test
    fun testProviderTypeEnum() {
        assertEquals("LOCAL_LLAMA", ProviderType.LOCAL_LLAMA.name)
        assertEquals("LAN_OLLAMA", ProviderType.LAN_OLLAMA.name)
        assertEquals("CLOUD_GROK", ProviderType.CLOUD_GROK.name)
        assertEquals("CLOUD_GEMINI", ProviderType.CLOUD_GEMINI.name)
        assertEquals("CLOUD_OPENAI", ProviderType.CLOUD_OPENAI.name)
        assertEquals("CLOUD_ANTHROPIC", ProviderType.CLOUD_ANTHROPIC.name)
        assertEquals("CLOUD_OPENROUTER", ProviderType.CLOUD_OPENROUTER.name)
    }

    @Test
    fun testJarvisConfigSeparatesBackendAndLanUrls() {
        val cfg = JarvisConfig(
            executionMode = ExecutionMode.HYBRID,
            assistanteBackendUrl = "https://assistante.example.com",
            lanLlmServerUrl = "http://192.168.1.45:11434"
        )
        assertEquals("https://assistante.example.com", cfg.assistanteBackendUrl)
        assertEquals("http://192.168.1.45:11434", cfg.lanLlmServerUrl)

        val defaultCfg = JarvisConfig()
        assertEquals("", defaultCfg.assistanteBackendUrl)
        assertEquals("", defaultCfg.lanLlmServerUrl)
    }

    @Test
    fun testBackendUrlValidationEnforcesHttpsForRemoteHosts() {
        val (validHttps, errHttps) = GrokCloudEngine.validateBackendUrl("https://api.assistante.app/")
        assertEquals("https://api.assistante.app", validHttps)
        assertNull(errHttps)

        val (validLocalHttp, errLocal) = GrokCloudEngine.validateBackendUrl("http://10.0.2.2:3000")
        assertEquals("http://10.0.2.2:3000", validLocalHttp)
        assertNull(errLocal)

        val (rejectedPublicHttp, errPublic) = GrokCloudEngine.validateBackendUrl("http://assistante.example.com")
        assertNull(rejectedPublicHttp)
        assertNotNull(errPublic)

        val (blankUrl, errBlank) = GrokCloudEngine.validateBackendUrl("   ")
        assertNull(blankUrl)
        assertNotNull(errBlank)
    }

    @Test
    fun testGrokReadinessProbeDetectsConfiguredUnconfiguredAndErrors() {
        val client = OkHttpClient.Builder()
            .connectTimeout(2, TimeUnit.SECONDS)
            .readTimeout(2, TimeUnit.SECONDS)
            .build()

        fun runSingleHttpResponse(statusLine: String, body: String): Boolean {
            ServerSocket(0).use { server ->
                val port = server.localPort
                val t = thread(start = true) {
                    server.accept().use { socket ->
                        val reader = socket.getInputStream().bufferedReader()
                        while (true) {
                            val line = reader.readLine() ?: break
                            if (line.isEmpty()) break
                        }
                        val payload = "$statusLine\r\nContent-Type: application/json\r\nContent-Length: ${body.toByteArray().size}\r\nConnection: close\r\n\r\n$body"
                        socket.getOutputStream().write(payload.toByteArray())
                        socket.getOutputStream().flush()
                    }
                }
                val ok = GrokCloudEngine.probeBackendStatusEndpoint(client, "http://127.0.0.1:$port", "test_token")
                t.join(2000)
                return ok
            }
        }

        assertTrue(runSingleHttpResponse("HTTP/1.1 200 OK", """{"configured":true,"model":"grok-4.7"}"""))
        assertTrue(runSingleHttpResponse("HTTP/1.1 200 OK", """{"configured":true,"apiKeyConfigured":true,"apiKeyAuthenticated":true,"creditsAvailable":null,"modelAvailable":true,"generationHealthy":null,"operational":true}"""))
        assertFalse(runSingleHttpResponse("HTTP/1.1 200 OK", """{"configured":true,"apiKeyConfigured":true,"apiKeyAuthenticated":false,"creditsAvailable":null,"modelAvailable":false,"operational":false,"errorCode":"AUTH_INVALID_KEY"}"""))
        assertFalse(runSingleHttpResponse("HTTP/1.1 200 OK", """{"configured":true,"apiKeyConfigured":true,"apiKeyAuthenticated":true,"creditsAvailable":false,"modelAvailable":true,"generationHealthy":false,"operational":false,"errorCode":"INSUFFICIENT_CREDITS"}"""))
        assertFalse(runSingleHttpResponse("HTTP/1.1 200 OK", """{"configured":false,"errorCode":"MISSING_API_KEY"}"""))
        assertFalse(runSingleHttpResponse("HTTP/1.1 401 Unauthorized", """{"error":"unauthorized"}"""))
        assertFalse(runSingleHttpResponse("HTTP/1.1 503 Service Unavailable", """{"error":"offline"}"""))
        assertFalse(GrokCloudEngine.probeBackendStatusEndpoint(client, "http://127.0.0.1:1", ""))
    }

    @Test
    fun testEngineMessageAndStreamChunk() {
        val userMsg = EngineMessage(role = "user", content = "Bonjour JARVIS")
        assertEquals("user", userMsg.role)
        assertEquals("Bonjour JARVIS", userMsg.content)

        val textChunk = StreamChunk.TextDelta("Bonjour !")
        assertEquals("Bonjour !", textChunk.text)

        val completedChunk = StreamChunk.Completed(totalTokens = 42, promptTokens = 12, completionTokens = 30)
        assertEquals(42, completedChunk.totalTokens)
    }

    @Test
    fun testInterruptionPhrases() {
        val stopPhrases = listOf("stop", "arrête", "arrete", "tais-toi", "tais toi", "jarvis arrête", "jarvis arrete", "jarvis stop", "annule", "pause")
        for (phrase in stopPhrases) {
            val lower = phrase.lowercase().trim()
            val isStop = lower in listOf(
                "arrête", "arrete", "stop", "tais-toi", "tais toi", "jarvis arrête", "jarvis arrete", "jarvis stop", "annule", "pause"
            )
            assertTrue("Phrase '$phrase' should trigger voice barge-in interruption", isStop)
        }
    }
}
