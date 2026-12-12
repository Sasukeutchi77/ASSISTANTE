package com.openjarvis.android.vision

import android.graphics.Bitmap
import com.openjarvis.android.logging.JarvisLogger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume

/**
 * On-device text extraction engine.
 * Combines Google ML Kit Text Recognition (when included on the classpath via Gradle)
 * with deduplicated text collected by JarvisAccessibilityService.
 * Never fabricates text when neither source yields content.
 */
class ScreenOCRProcessor {

    suspend fun extractText(
        bitmap: Bitmap?,
        accessibilityText: String
    ): OcrExtractionResult = withContext(Dispatchers.Default) {
        val mlKitText = if (bitmap != null) runMlKitReflectionIfAvailable(bitmap) else null
        val mergedLines = LinkedHashSet<String>()

        accessibilityText
            .lineSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .forEach { mergedLines.add(it) }

        mlKitText
            ?.lineSequence()
            ?.map { it.trim() }
            ?.filter { it.isNotEmpty() }
            ?.forEach { mergedLines.add(it) }

        val engine = when {
            mlKitText != null && accessibilityText.isNotBlank() -> "mlkit_on_device+accessibility"
            mlKitText != null -> "mlkit_on_device"
            accessibilityText.isNotBlank() -> "accessibility_text_only"
            else -> "none_available"
        }

        val combined = mergedLines.joinToString("\n").take(6000)
        OcrExtractionResult(
            text = combined,
            ocrEngineUsed = engine,
            linesCount = mergedLines.size
        )
    }

    /**
     * Uses ML Kit Latin TextRecognition when present (com.google.mlkit:text-recognition),
     * avoiding hard crashes if built in a minimal offline flavor without Google Play ML Kit.
     */
    private suspend fun runMlKitReflectionIfAvailable(bitmap: Bitmap): String? {
        return try {
            val inputImageClass = Class.forName("com.google.mlkit.vision.common.InputImage")
            val fromBitmap = inputImageClass.getMethod("fromBitmap", Bitmap::class.java, Int::class.javaPrimitiveType)
            val inputImage = fromBitmap.invoke(null, bitmap, 0) ?: return null

            val optionsClass = Class.forName("com.google.mlkit.vision.text.latin.TextRecognizerOptions")
            val defaultOptions = optionsClass.getField("DEFAULT_OPTIONS").get(null)
            val optionsInterface = Class.forName("com.google.mlkit.vision.text.TextRecognizerOptionsInterface")
            val recognitionClass = Class.forName("com.google.mlkit.vision.text.TextRecognition")
            val getClient = recognitionClass.getMethod("getClient", optionsInterface)
            val client = getClient.invoke(null, defaultOptions) ?: return null

            val processMethod = client.javaClass.getMethod("process", inputImageClass)
            val task = processMethod.invoke(client, inputImage) ?: return null

            val textResult = awaitGmsTask(task)
            try {
                client.javaClass.getMethod("close").invoke(client)
            } catch (_: Exception) {
            }
            textResult?.javaClass?.getMethod("getText")?.invoke(textResult) as? String
        } catch (_: ClassNotFoundException) {
            null
        } catch (e: Exception) {
            JarvisLogger.w("ScreenOCR", "On-device ML Kit OCR fallback to Accessibility: ${e.message}")
            null
        }
    }

    private suspend fun awaitGmsTask(task: Any): Any? = suspendCancellableCoroutine { cont ->
        try {
            val onSuccessInterface = Class.forName("com.google.android.gms.tasks.OnSuccessListener")
            val onFailureInterface = Class.forName("com.google.android.gms.tasks.OnFailureListener")

            val successProxy = java.lang.reflect.Proxy.newProxyInstance(
                onSuccessInterface.classLoader,
                arrayOf(onSuccessInterface)
            ) { _, _, args ->
                if (cont.isActive) cont.resume(args?.firstOrNull())
                null
            }
            val failureProxy = java.lang.reflect.Proxy.newProxyInstance(
                onFailureInterface.classLoader,
                arrayOf(onFailureInterface)
            ) { _, _, _ ->
                if (cont.isActive) cont.resume(null)
                null
            }

            task.javaClass.getMethod("addOnSuccessListener", onSuccessInterface).invoke(task, successProxy)
            task.javaClass.getMethod("addOnFailureListener", onFailureInterface).invoke(task, failureProxy)
        } catch (_: Exception) {
            if (cont.isActive) cont.resume(null)
        }
    }
}
