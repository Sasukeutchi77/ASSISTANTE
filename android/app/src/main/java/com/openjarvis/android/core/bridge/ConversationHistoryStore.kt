package com.openjarvis.android.core.bridge

import com.openjarvis.android.core.engine.EngineMessage
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.regex.Pattern

data class PersistedConversationRecord(
    val id: Long = 0,
    val sessionId: String,
    val role: String,
    val content: String,
    val providerUsed: String? = null,
    val modelUsed: String? = null,
    val isEncrypted: Boolean = false,
    val createdAt: Long = System.currentTimeMillis()
)

interface ConversationBackend {
    suspend fun getRecentAscending(sessionId: String, limit: Int): List<PersistedConversationRecord>
    suspend fun insertAll(records: List<PersistedConversationRecord>)
    suspend fun trimOld(sessionId: String, keepCount: Int)
    suspend fun clearSession(sessionId: String)
}

interface ConversationCipher {
    fun encrypt(plainText: String): String
    fun decrypt(cipherText: String): String
}

/**
 * Thread-safe persistent conversation history store shared across voice and chat sessions.
 * - Hydrates automatically from persistent storage on startup and on first query.
 * - Enforces strict role allowlist ("user", "assistant", "tool"; blocks stored "system" injection).
 * - Redacts secrets and banking PII prior to storage.
 * - Supports hardware-backed encryption at rest while remaining resilient to corrupt/undecryptable rows.
 * - Deduplicates identical consecutive turn pairs and bounds total stored rows.
 */
class ConversationHistoryStore(
    private val backend: ConversationBackend,
    private val cipher: ConversationCipher? = null,
    private val sessionId: String = DEFAULT_SESSION_ID,
    private val maxPersistedMessages: Int = DEFAULT_MAX_PERSISTED_MESSAGES,
    private val onWarning: ((String, Throwable?) -> Unit)? = null
) {
    private val mutex = Mutex()
    private val inMemoryHistory = mutableListOf<EngineMessage>()
    private val _historyFlow = MutableStateFlow<List<EngineMessage>>(emptyList())
    val historyFlow: StateFlow<List<EngineMessage>> = _historyFlow.asStateFlow()

    private var hydrated = false
    private var lastCreatedAt = 0L

    suspend fun ensureHydrated(): List<EngineMessage> = mutex.withLock {
        hydrateLocked()
        inMemoryHistory.toList()
    }

    suspend fun getPromptMessages(
        nextUserPrompt: String? = null,
        maxMessages: Int = DEFAULT_PROMPT_WINDOW
    ): List<EngineMessage> = mutex.withLock {
        hydrateLocked()
        val combined = if (!nextUserPrompt.isNullOrBlank()) {
            val cleanPrompt = sanitizeContent(nextUserPrompt)
            if (cleanPrompt.isNotEmpty()) {
                inMemoryHistory + EngineMessage(role = "user", content = cleanPrompt)
            } else {
                inMemoryHistory.toList()
            }
        } else {
            inMemoryHistory.toList()
        }
        val window = maxMessages.coerceAtLeast(1)
        combined.takeLast(window)
    }

    suspend fun appendTurnPair(
        userPrompt: String,
        assistantResponse: String,
        providerUsed: String? = null,
        modelUsed: String? = null
    ): Boolean = mutex.withLock {
        hydrateLocked()

        val cleanUser = sanitizeContent(userPrompt)
        val cleanAssistant = sanitizeContent(assistantResponse)
        if (cleanUser.isEmpty() || cleanAssistant.isEmpty()) {
            return@withLock false
        }

        // Deduplicate exact repeated consecutive (user, assistant) pair on retries or replay
        if (inMemoryHistory.size >= 2) {
            val prevUser = inMemoryHistory[inMemoryHistory.size - 2]
            val prevAssistant = inMemoryHistory[inMemoryHistory.size - 1]
            if (
                prevUser.role == "user" &&
                prevAssistant.role == "assistant" &&
                prevUser.content == cleanUser &&
                prevAssistant.content == cleanAssistant
            ) {
                return@withLock false
            }
        }

        val now = System.currentTimeMillis()
        val userTs = maxOf(now, lastCreatedAt + 1L)
        val assistantTs = userTs + 1L
        lastCreatedAt = assistantTs

        val userStored = encodeForStorage(cleanUser)
        val assistantStored = encodeForStorage(cleanAssistant)

        val records = listOf(
            PersistedConversationRecord(
                sessionId = sessionId,
                role = "user",
                content = userStored.first,
                providerUsed = providerUsed,
                modelUsed = modelUsed,
                isEncrypted = userStored.second,
                createdAt = userTs
            ),
            PersistedConversationRecord(
                sessionId = sessionId,
                role = "assistant",
                content = assistantStored.first,
                providerUsed = providerUsed,
                modelUsed = modelUsed,
                isEncrypted = assistantStored.second,
                createdAt = assistantTs
            )
        )

        backend.insertAll(records)
        backend.trimOld(sessionId, maxPersistedMessages.coerceAtLeast(2))

        inMemoryHistory.add(EngineMessage(role = "user", content = cleanUser))
        inMemoryHistory.add(EngineMessage(role = "assistant", content = cleanAssistant))
        trimInMemoryLocked()
        _historyFlow.value = inMemoryHistory.toList()
        true
    }

    suspend fun clear() = mutex.withLock {
        backend.clearSession(sessionId)
        inMemoryHistory.clear()
        lastCreatedAt = 0L
        hydrated = true
        _historyFlow.value = emptyList()
    }

    private suspend fun hydrateLocked() {
        if (hydrated) return
        val rows = backend.getRecentAscending(sessionId, maxPersistedMessages.coerceAtLeast(1))
        inMemoryHistory.clear()
        for (row in rows) {
            val safeRole = normalizeAllowedRole(row.role) ?: continue
            val plain = decodeFromStorage(row) ?: continue
            val sanitized = sanitizeContent(plain)
            if (sanitized.isEmpty()) continue
            inMemoryHistory.add(EngineMessage(role = safeRole, content = sanitized))
            if (row.createdAt > lastCreatedAt) {
                lastCreatedAt = row.createdAt
            }
        }
        trimInMemoryLocked()
        hydrated = true
        _historyFlow.value = inMemoryHistory.toList()
    }

    private fun trimInMemoryLocked() {
        val cap = maxPersistedMessages.coerceAtLeast(2)
        while (inMemoryHistory.size > cap) {
            inMemoryHistory.removeAt(0)
        }
    }

    private fun encodeForStorage(plainText: String): Pair<String, Boolean> {
        if (cipher == null) return plainText to false
        return try {
            cipher.encrypt(plainText) to true
        } catch (e: Exception) {
            onWarning?.invoke("Encryption failed for conversation message; refusing unencrypted bypass", e)
            throw e
        }
    }

    private fun decodeFromStorage(record: PersistedConversationRecord): String? {
        if (!record.isEncrypted) return record.content
        if (cipher == null) {
            onWarning?.invoke("Encrypted conversation record found without active cipher; skipping row ${record.id}", null)
            return null
        }
        return try {
            cipher.decrypt(record.content)
        } catch (e: Exception) {
            onWarning?.invoke("Undecryptable conversation record skipped (id=${record.id})", e)
            null
        }
    }

    companion object {
        const val DEFAULT_SESSION_ID = "default_conversation"
        const val DEFAULT_MAX_PERSISTED_MESSAGES = 100
        const val DEFAULT_PROMPT_WINDOW = 10

        private val ALLOWED_ROLES = setOf("user", "assistant", "tool")

        private val TOKEN_PATTERN = Pattern.compile(
            "\\b(sk-[A-Za-z0-9_-]{20,}|xai-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z\\-_]{35}|gsk_[A-Za-z0-9]{20,}|sk_live_[0-9A-Za-z]{16,}|rk_live_[0-9A-Za-z]{16,})\\b"
        )
        private val BEARER_JWT_PATTERN = Pattern.compile(
            "(?i)(Bearer\\s+[A-Za-z0-9\\-._~+/]+=*|\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\b)"
        )
        private val LABELED_KEY_PATTERN = Pattern.compile(
            "(?iu)\\b((?:OPENROUTER|GEMINI|GROQ|GROK|DEEPGRAM|TAVILY|OPENWEATHER|GITHUB|SPOTIFY|CLAUDE|OPENAI|ANTHROPIC|AWS|FIREBASE|API|CLIENT|ACCESS|JWT|OPENJARVIS)[_\\-\\s]*(?:API[_\\-\\s]*KEY|KEY|TOKEN|SECRET))\\b\\s*[:=]\\s*\\S+"
        )
        private val PASSWORD_PATTERN = Pattern.compile(
            "(?iu)\\b(mot\\s+de\\s+passe|password|passcode|code\\s+pin|secret\\s+code|code\\s+secret)\\b\\s*[:=]?\\s*\\S+"
        )
        private val OTP_PATTERN = Pattern.compile(
            "(?iu)\\b(otp|code\\s+(?:de\\s+)?v[eé]rification|2fa)\\b\\s*[:=]?\\s*\\d{4,8}\\b"
        )
        private val IBAN_PATTERN = Pattern.compile(
            "(?i)\\b[A-Z]{2}[0-9]{2}(?:[\\s-]?[A-Z0-9]{4}){2,7}(?:[\\s-]?[A-Z0-9]{1,4})?\\b"
        )
        private val CREDIT_CARD_PATTERN = Pattern.compile(
            "\\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|(?:4[0-9]{3}|5[1-5][0-9]{2}|3[47][0-9]{2})(?:[\\s-]?[0-9]{4}){3})\\b"
        )

        fun normalizeAllowedRole(rawRole: String?): String? {
            val normalized = rawRole?.trim()?.lowercase() ?: return null
            return if (normalized in ALLOWED_ROLES) normalized else null
        }

        fun sanitizeContent(raw: String): String {
            var out = raw.trim()
            if (out.isEmpty()) return ""
            out = TOKEN_PATTERN.matcher(out).replaceAll("[REDACTED_TOKEN]")
            out = BEARER_JWT_PATTERN.matcher(out).replaceAll("[REDACTED_TOKEN]")
            out = LABELED_KEY_PATTERN.matcher(out).replaceAll("$1=[REDACTED_KEY]")
            out = PASSWORD_PATTERN.matcher(out).replaceAll("$1 [REDACTED_SECRET]")
            out = OTP_PATTERN.matcher(out).replaceAll("$1 [REDACTED_OTP]")
            out = IBAN_PATTERN.matcher(out).replaceAll("[REDACTED_IBAN]")
            out = CREDIT_CARD_PATTERN.matcher(out).replaceAll("[REDACTED_CARD]")
            return out.trim()
        }
    }
}
