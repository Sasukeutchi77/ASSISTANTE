package com.openjarvis.android.storage

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.openjarvis.android.logging.JarvisLogger
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Hardware-backed encrypted key-value vault using Android Keystore.
 */
class SecureVault(context: Context) {

    private val sharedPreferences: SharedPreferences

    init {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()

        sharedPreferences = EncryptedSharedPreferences.create(
            context,
            "openjarvis_secure_vault",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
        JarvisLogger.i("SecureVault", "Initialized Android Keystore backed vault.")
    }

    fun putSecret(key: String, value: String) {
        sharedPreferences.edit().putString(key, value).apply()
    }

    fun getSecret(key: String, defaultValue: String = ""): String {
        return sharedPreferences.getString(key, defaultValue) ?: defaultValue
    }

    fun removeSecret(key: String) {
        sharedPreferences.edit().remove(key).apply()
    }

    fun hasSecret(key: String): Boolean {
        return sharedPreferences.contains(key) && !getSecret(key).isBlank()
    }

    fun encrypt(plainText: String): String {
        if (plainText.isEmpty()) return plainText
        return try {
            val secretKey = getOrCreateMemoryAesKey()
            val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, secretKey)
            val iv = cipher.iv
            val encryptedBytes = cipher.doFinal(plainText.toByteArray(StandardCharsets.UTF_8))
            val combined = ByteArray(1 + iv.size + encryptedBytes.size)
            combined[0] = iv.size.toByte()
            System.arraycopy(iv, 0, combined, 1, iv.size)
            System.arraycopy(encryptedBytes, 0, combined, 1 + iv.size, encryptedBytes.size)
            ENC_PREFIX + Base64.encodeToString(combined, Base64.NO_WRAP)
        } catch (e: Exception) {
            JarvisLogger.e("SecureVault", "Failed to encrypt content with AndroidKeyStore", e)
            throw IllegalStateException("Encryption failed", e)
        }
    }

    fun decrypt(cipherText: String): String {
        if (cipherText.isEmpty()) return cipherText
        if (!cipherText.startsWith(ENC_PREFIX)) return cipherText
        val payload = Base64.decode(cipherText.removePrefix(ENC_PREFIX), Base64.NO_WRAP)
        if (payload.size < 2) throw IllegalArgumentException("Invalid encrypted payload")
        val ivLength = payload[0].toInt() and 0xFF
        if (payload.size <= 1 + ivLength) throw IllegalArgumentException("Malformed IV in payload")
        val iv = payload.copyOfRange(1, 1 + ivLength)
        val encryptedBytes = payload.copyOfRange(1 + ivLength, payload.size)
        val secretKey = getOrCreateMemoryAesKey()
        val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(128, iv))
        val plainBytes = cipher.doFinal(encryptedBytes)
        return String(plainBytes, StandardCharsets.UTF_8)
    }

    private fun getOrCreateMemoryAesKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = keyStore.getKey(MEMORY_KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing

        val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            MEMORY_KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        keyGenerator.init(spec)
        return keyGenerator.generateKey()
    }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val MEMORY_KEY_ALIAS = "openjarvis_memory_aes_key"
        private const val AES_GCM_TRANSFORMATION = "AES/GCM/NoPadding"
        private const val ENC_PREFIX = "enc_v1:"

        const val KEY_GROK = "api_key_grok"
        const val KEY_OPENAI = "api_key_openai"
        const val KEY_ANTHROPIC = "api_key_anthropic"
        const val KEY_GEMINI = "api_key_gemini"
        const val KEY_DEEPGRAM = "api_key_deepgram"
        const val KEY_OPENROUTER = "api_key_openrouter"
        const val KEY_CARTESIA = "api_key_cartesia"
        const val KEY_NOTION = "api_key_notion"
        const val KEY_SLACK_BOT = "api_key_slack_bot"
        const val KEY_SLACK_APP = "api_key_slack_app"
        const val KEY_OPENJARVIS_SERVER = "api_key_openjarvis_server"
        const val KEY_OPENWEATHER = "OPENWEATHER_API_KEY"
    }
}
