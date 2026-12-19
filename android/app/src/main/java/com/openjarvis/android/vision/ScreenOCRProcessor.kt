package com.openjarvis.android.vision

import android.graphics.Bitmap
import android.graphics.Rect
import com.openjarvis.android.logging.JarvisLogger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.lang.reflect.Method
import kotlin.coroutines.resume

/**
 * On-device text & bounding-box extraction engine.
 * Combines Google ML Kit Text Recognition (when included on the classpath via Gradle)
 * with deduplicated text collected by JarvisAccessibilityService.
 *
 * Performance optimizations:
 * - Caches reflection metadata and reuses a single ML Kit TextRecognizer client across frames
 *   instead of creating/closing a native client on every snapshot.
 * - Immediately caches absence of ML Kit when not present on the classpath.
 * - Preserves bounding boxes in bitmap pixel coordinates for sensitive-region pixel masking.
 * Never logs raw extracted OCR text.
 */
class ScreenOCRProcessor {

    private enum class MlKitStatus {
        SUCCESS,
        UNAVAILABLE,
        FAILED
    }

    private data class MlKitExtraction(
        val status: MlKitStatus,
        val text: String = "",
        val regions: List<OcrTextRegion> = emptyList()
    )

    private data class CachedMlKitBridge(
        val fromBitmapMethod: Method,
        val processMethod: Method,
        val closeMethod: Method?,
        val getTextMethod: Method,
        val getTextBlocksMethod: Method,
        val onSuccessInterface: Class<*>,
        val onFailureInterface: Class<*>,
        val addOnSuccessMethod: Method,
        val addOnFailureMethod: Method,
        val client: Any
    )

    private val clientLock = Any()

    @Volatile
    private var bridge: CachedMlKitBridge? = null

    @Volatile
    private var mlKitUnavailable: Boolean = false

    suspend fun extractText(
        bitmap: Bitmap?,
        accessibilityText: String
    ): OcrExtractionResult = withContext(Dispatchers.Default) {
        val mlKitResult = if (bitmap != null && !bitmap.isRecycled && !mlKitUnavailable) {
            runMlKitCachedIfAvailable(bitmap)
        } else if (bitmap != null && !bitmap.isRecycled && mlKitUnavailable) {
            MlKitExtraction(status = MlKitStatus.UNAVAILABLE)
        } else null
        val mlKitText = if (mlKitResult?.status == MlKitStatus.SUCCESS) mlKitResult.text else null
        val mlKitFailed = mlKitResult?.status == MlKitStatus.FAILED
        val mergedLines = LinkedHashSet<String>()
        val seenNormalized = HashSet<String>()

        fun appendCleanLine(raw: String) {
            val cleaned = cleanOcrLine(raw)
            if (cleaned.isEmpty()) return
            val key = cleaned.lowercase()
            if (seenNormalized.add(key)) {
                mergedLines.add(cleaned)
            }
        }

        if (accessibilityText.isNotEmpty()) {
            accessibilityText.lineSequence().forEach { appendCleanLine(it) }
        }

        if (!mlKitText.isNullOrEmpty()) {
            mlKitText.lineSequence().forEach { appendCleanLine(it) }
        }

        val engine = when {
            mlKitFailed && accessibilityText.isNotBlank() -> "mlkit_failed+accessibility"
            mlKitFailed -> "mlkit_failed"
            mlKitText != null && accessibilityText.isNotBlank() -> "mlkit_on_device+accessibility"
            mlKitText != null -> "mlkit_on_device"
            accessibilityText.isNotBlank() -> "accessibility_text_only"
            else -> "none_available"
        }

        val combined = mergedLines.joinToString("\n").take(6000)
        OcrExtractionResult(
            text = combined,
            ocrEngineUsed = engine,
            linesCount = mergedLines.size,
            regions = mlKitResult?.regions ?: emptyList()
        )
    }

    private fun cleanOcrLine(raw: String): String {
        val stripped = raw
            .replace("\u200B", "")
            .replace("\uFEFF", "")
            .trim()
        if (stripped.isEmpty()) return ""
        return stripped.replace(Regex("[\\t ]+"), " ")
    }

    fun release() {
        val toClose: CachedMlKitBridge?
        synchronized(clientLock) {
            toClose = bridge
            bridge = null
        }
        if (toClose != null) {
            try {
                toClose.closeMethod?.invoke(toClose.client)
            } catch (_: Exception) {
            }
        }
    }

    private fun getOrInitBridge(): CachedMlKitBridge? {
        if (mlKitUnavailable) return null
        bridge?.let { return it }
        return synchronized(clientLock) {
            bridge?.let { return@synchronized it }
            if (mlKitUnavailable) return@synchronized null
            try {
                val inputImageClass = Class.forName("com.google.mlkit.vision.common.InputImage")
                val fromBitmap = inputImageClass.getMethod("fromBitmap", Bitmap::class.java, Int::class.javaPrimitiveType)
                val optionsClass = Class.forName("com.google.mlkit.vision.text.latin.TextRecognizerOptions")
                val defaultOptions = optionsClass.getField("DEFAULT_OPTIONS").get(null)
                val optionsInterface = Class.forName("com.google.mlkit.vision.text.TextRecognizerOptionsInterface")
                val recognitionClass = Class.forName("com.google.mlkit.vision.text.TextRecognition")
                val getClient = recognitionClass.getMethod("getClient", optionsInterface)
                val client = getClient.invoke(null, defaultOptions) ?: return@synchronized null

                val processMethod = client.javaClass.getMethod("process", inputImageClass)
                val closeMethod = try {
                    client.javaClass.getMethod("close")
                } catch (_: Exception) {
                    null
                }
                val textClass = Class.forName("com.google.mlkit.vision.text.Text")
                val getTextMethod = textClass.getMethod("getText")
                val getTextBlocksMethod = textClass.getMethod("getTextBlocks")

                val onSuccessInterface = Class.forName("com.google.android.gms.tasks.OnSuccessListener")
                val onFailureInterface = Class.forName("com.google.android.gms.tasks.OnFailureListener")
                val taskClass = Class.forName("com.google.android.gms.tasks.Task")
                val addOnSuccessMethod = taskClass.getMethod("addOnSuccessListener", onSuccessInterface)
                val addOnFailureMethod = taskClass.getMethod("addOnFailureListener", onFailureInterface)

                CachedMlKitBridge(
                    fromBitmapMethod = fromBitmap,
                    processMethod = processMethod,
                    closeMethod = closeMethod,
                    getTextMethod = getTextMethod,
                    getTextBlocksMethod = getTextBlocksMethod,
                    onSuccessInterface = onSuccessInterface,
                    onFailureInterface = onFailureInterface,
                    addOnSuccessMethod = addOnSuccessMethod,
                    addOnFailureMethod = addOnFailureMethod,
                    client = client
                ).also { bridge = it }
            } catch (_: ClassNotFoundException) {
                mlKitUnavailable = true
                null
            } catch (e: Exception) {
                JarvisLogger.w("ScreenOCR", "On-device ML Kit OCR unavailable: ${e.javaClass.simpleName}")
                null
            }
        }
    }

    private suspend fun runMlKitCachedIfAvailable(bitmap: Bitmap): MlKitExtraction {
        if (mlKitUnavailable) return MlKitExtraction(status = MlKitStatus.UNAVAILABLE)
        val b = getOrInitBridge()
            ?: return MlKitExtraction(
                status = if (mlKitUnavailable) MlKitStatus.UNAVAILABLE else MlKitStatus.FAILED
            )
        return try {
            val inputImage = b.fromBitmapMethod.invoke(null, bitmap, 0)
                ?: return MlKitExtraction(status = MlKitStatus.FAILED)
            val task = b.processMethod.invoke(b.client, inputImage)
                ?: return MlKitExtraction(status = MlKitStatus.FAILED)
            val textResult = awaitGmsTask(task, b)
                ?: return MlKitExtraction(status = MlKitStatus.FAILED)
            val fullText = (b.getTextMethod.invoke(textResult) as? String).orEmpty()
            val regions = extractMlKitRegions(textResult, b.getTextBlocksMethod)
            MlKitExtraction(status = MlKitStatus.SUCCESS, text = fullText, regions = regions)
        } catch (e: Exception) {
            JarvisLogger.w("ScreenOCR", "On-device ML Kit OCR frame error: ${e.javaClass.simpleName}")
            MlKitExtraction(status = MlKitStatus.FAILED)
        }
    }

    private fun extractMlKitRegions(textResult: Any, getTextBlocksMethod: Method): List<OcrTextRegion> {
        val regions = mutableListOf<OcrTextRegion>()
        try {
            val blocks = getTextBlocksMethod.invoke(textResult) as? List<*> ?: return emptyList()
            for (block in blocks) {
                if (block == null) continue
                val lines = try {
                    block.javaClass.getMethod("getLines").invoke(block) as? List<*>
                } catch (_: Exception) {
                    null
                }
                if (lines.isNullOrEmpty()) {
                    val blockText = (block.javaClass.getMethod("getText").invoke(block) as? String)?.trim().orEmpty()
                    val rect = block.javaClass.getMethod("getBoundingBox").invoke(block) as? Rect
                    if (blockText.isNotEmpty()) {
                        regions.add(
                            OcrTextRegion(
                                text = blockText,
                                bounds = rect?.toUiBounds(),
                                source = "mlkit_block"
                            )
                        )
                    }
                    continue
                }

                for (line in lines) {
                    if (line == null) continue
                    val lineText = (line.javaClass.getMethod("getText").invoke(line) as? String)?.trim().orEmpty()
                    val lineRect = line.javaClass.getMethod("getBoundingBox").invoke(line) as? Rect
                    if (lineText.isNotEmpty()) {
                        regions.add(
                            OcrTextRegion(
                                text = lineText,
                                bounds = lineRect?.toUiBounds(),
                                source = "mlkit_line"
                            )
                        )
                    }

                    val elements = try {
                        line.javaClass.getMethod("getElements").invoke(line) as? List<*>
                    } catch (_: Exception) {
                        null
                    }
                    if (!elements.isNullOrEmpty()) {
                        for (element in elements) {
                            if (element == null) continue
                            val elText = (element.javaClass.getMethod("getText").invoke(element) as? String)?.trim().orEmpty()
                            val elRect = element.javaClass.getMethod("getBoundingBox").invoke(element) as? Rect
                            if (elText.isNotEmpty() && elRect != null) {
                                regions.add(
                                    OcrTextRegion(
                                        text = elText,
                                        bounds = elRect.toUiBounds(),
                                        source = "mlkit_element"
                                    )
                                )
                            }
                        }
                    }
                }
            }
        } catch (_: Exception) {
        }
        return regions
    }

    private fun Rect.toUiBounds(): UiBounds? {
        if (right <= left || bottom <= top) return null
        return UiBounds(left = left, top = top, right = right, bottom = bottom)
    }

    private suspend fun awaitGmsTask(task: Any, b: CachedMlKitBridge): Any? = suspendCancellableCoroutine { cont ->
        try {
            val successProxy = java.lang.reflect.Proxy.newProxyInstance(
                b.onSuccessInterface.classLoader,
                arrayOf(b.onSuccessInterface)
            ) { _, _, args ->
                if (cont.isActive) cont.resume(args?.firstOrNull())
                null
            }
            val failureProxy = java.lang.reflect.Proxy.newProxyInstance(
                b.onFailureInterface.classLoader,
                arrayOf(b.onFailureInterface)
            ) { _, _, _ ->
                if (cont.isActive) cont.resume(null)
                null
            }

            b.addOnSuccessMethod.invoke(task, successProxy)
            b.addOnFailureMethod.invoke(task, failureProxy)
        } catch (_: Exception) {
            if (cont.isActive) cont.resume(null)
        }
    }
}
