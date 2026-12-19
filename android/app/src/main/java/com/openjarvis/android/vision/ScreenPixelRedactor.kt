package com.openjarvis.android.vision

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import kotlin.math.roundToInt

/**
 * Separated Pixel Localization, Pixel Masking, Security Validation, and Transmission Authorization
 * pipeline for Android Real-Time Screen Vision.
 *
 * Guarantees that:
 * 1. Sensitive UI regions & OCR regions (passwords, OTPs, IBANs, secrets, cards, PII) are mapped
 *    into exact bitmap coordinates with confidence checks.
 * 2. Pixels inside localized sensitive regions are irreversibly overwritten with opaque black
 *    rectangles BEFORE preview rendering or JPEG compression.
 * 3. Any unlocalized sensitive element or unknown/unverified active app blocks remote image upload
 *    and unmasked previews (fail-closed).
 */
object ScreenPixelRedactor {

    private val UNKNOWN_PACKAGE_MARKERS = setOf(
        "",
        "unknown",
        "unidentified",
        "display.active",
        "android.window.display",
        "browser.display"
    )

    fun isUnknownPackage(packageName: String): Boolean {
        val norm = packageName.trim().lowercase()
        return norm.isEmpty() || UNKNOWN_PACKAGE_MARKERS.contains(norm)
    }

    /**
     * Maps bounds from screen/display coordinates into captured bitmap pixel coordinates.
     * Returns null when bounds are degenerate or fall outside the image without reliable display dimensions.
     */
    fun scaleBoundsToBitmap(
        bounds: UiBounds?,
        bitmapWidth: Int,
        bitmapHeight: Int,
        displayWidth: Int,
        displayHeight: Int
    ): UiBounds? {
        if (bounds == null) return null
        if (bounds.right <= bounds.left || bounds.bottom <= bounds.top) return null

        // Pure unit-test or pre-scaled mode when bitmap dimensions are unknown
        if (bitmapWidth <= 0 || bitmapHeight <= 0) {
            return bounds
        }

        val (sx, sy) = when {
            displayWidth > 0 && displayHeight > 0 -> {
                bitmapWidth.toFloat() / displayWidth.toFloat() to bitmapHeight.toFloat() / displayHeight.toFloat()
            }
            bounds.right <= bitmapWidth && bounds.bottom <= bitmapHeight -> {
                1f to 1f
            }
            else -> {
                // Coordinates exceed bitmap size and display resolution is unknown -> low confidence
                return null
            }
        }

        val left = (bounds.left * sx).roundToInt().coerceIn(0, bitmapWidth)
        val top = (bounds.top * sy).roundToInt().coerceIn(0, bitmapHeight)
        val right = (bounds.right * sx).roundToInt().coerceIn(0, bitmapWidth)
        val bottom = (bounds.bottom * sy).roundToInt().coerceIn(0, bitmapHeight)

        if (right - left < 4 || bottom - top < 4) return null
        return UiBounds(left = left, top = top, right = right, bottom = bottom)
    }

    /**
     * Computes deterministic pixel coordinates to verify inside a clamped bitmap region:
     * all 4 corners, exact center, plus up to a 5x5 interior grid so partial/corner tampering fails closed.
     */
    fun computeVerificationSamplePoints(
        bounds: UiBounds,
        imageWidth: Int,
        imageHeight: Int
    ): List<Pair<Int, Int>> {
        if (imageWidth <= 0 || imageHeight <= 0) return emptyList()
        val left = bounds.left.coerceIn(0, imageWidth - 1)
        val top = bounds.top.coerceIn(0, imageHeight - 1)
        val rightInclusive = (bounds.right - 1).coerceIn(left, imageWidth - 1)
        val bottomInclusive = (bounds.bottom - 1).coerceIn(top, imageHeight - 1)
        val midX = (left + rightInclusive) / 2
        val midY = (top + bottomInclusive) / 2

        val points = linkedSetOf(
            left to top,
            rightInclusive to top,
            left to bottomInclusive,
            rightInclusive to bottomInclusive,
            midX to midY
        )

        val w = (rightInclusive - left + 1).coerceAtLeast(1)
        val h = (bottomInclusive - top + 1).coerceAtLeast(1)
        val area = w.toLong() * h.toLong()
        val step = if (area <= 16_384L) {
            1
        } else {
            kotlin.math.ceil(kotlin.math.sqrt(area.toDouble() / 16_384.0)).toInt().coerceAtLeast(2)
        }
        var y = top
        while (y <= bottomInclusive) {
            var x = left
            while (x <= rightInclusive) {
                points.add(x to y)
                x += step
            }
            if (x - step < rightInclusive) points.add(rightInclusive to y)
            y += step
        }
        if (y - step < bottomInclusive) {
            var x = left
            while (x <= rightInclusive) {
                points.add(x to bottomInclusive)
                x += step
            }
        }
        return points.toList()
    }

    /**
     * Pure-JVM helper verifying that every sampled point inside every redacted region in an ARGB pixel
     * buffer is solid opaque black (0xFF000000).
     */
    fun verifyArgbBufferRegionsMasked(
        argbPixels: IntArray,
        imageWidth: Int,
        imageHeight: Int,
        regions: List<UiBounds>
    ): Boolean {
        if (imageWidth <= 0 || imageHeight <= 0 || argbPixels.size < imageWidth * imageHeight || regions.isEmpty()) {
            return false
        }
        for (r in regions) {
            if (r.right <= 0 || r.bottom <= 0 || r.left >= imageWidth || r.top >= imageHeight) {
                return false
            }
            if (r.right <= r.left || r.bottom <= r.top) {
                return false
            }
            val samples = computeVerificationSamplePoints(r, imageWidth, imageHeight)
            if (samples.isEmpty()) return false
            for ((sx, sy) in samples) {
                val pixel = argbPixels[sy * imageWidth + sx]
                val alpha = (pixel ushr 24) and 0xFF
                val red = (pixel ushr 16) and 0xFF
                val green = (pixel ushr 8) and 0xFF
                val blue = pixel and 0xFF
                if (alpha != 255 || red != 0 || green != 0 || blue != 0) {
                    return false
                }
            }
        }
        return true
    }

    /**
     * Stage 3: Overwrites all localized sensitive bounding boxes on a fresh mutable Bitmap copy
     * using solid opaque black pixels (irreversible redaction). Never mutates or returns the raw
     * unmasked bitmap if redaction fails.
     */
    fun redactBitmapRegions(
        source: Bitmap,
        matches: List<SensitiveRegionMatch>,
        paddingPx: Int = 10
    ): PixelRedactionResult {
        if (source.isRecycled || source.width <= 0 || source.height <= 0) {
            return PixelRedactionResult(
                sanitizedBitmap = null,
                allSensitivePixelsMasked = false,
                failureReason = "Bitmap source indisponible ou recyclé."
            )
        }

        val unlocalized = matches
            .filter { bMatch ->
                val b = bMatch.bounds
                b == null ||
                    b.right <= b.left ||
                    b.bottom <= b.top ||
                    b.right <= 0 ||
                    b.bottom <= 0 ||
                    b.left >= source.width ||
                    b.top >= source.height
            }
            .map { it.category }
            .distinct()

        val validBounds = matches.mapNotNull { it.bounds }
            .filter {
                it.right > it.left &&
                    it.bottom > it.top &&
                    it.right > 0 &&
                    it.bottom > 0 &&
                    it.left < source.width &&
                    it.top < source.height
            }

        if (unlocalized.isNotEmpty()) {
            return PixelRedactionResult(
                sanitizedBitmap = null,
                maskedCount = 0,
                unlocalizedCategories = unlocalized,
                allSensitivePixelsMasked = false,
                failureReason = "Position exacte d'un élément sensible incertaine (${unlocalized.joinToString { it.wireValue }})."
            )
        }

        if (validBounds.isEmpty()) {
            return PixelRedactionResult(
                sanitizedBitmap = null,
                maskedCount = 0,
                allSensitivePixelsMasked = true
            )
        }

        var workingCopy: Bitmap? = null
        return try {
            workingCopy = source.copy(Bitmap.Config.ARGB_8888, true)
                ?: return PixelRedactionResult(
                    sanitizedBitmap = null,
                    allSensitivePixelsMasked = false,
                    failureReason = "Impossible de copier l'image pour le masquage des pixels."
                )

            val canvas = Canvas(workingCopy)
            val maskPaint = Paint().apply {
                color = Color.BLACK
                style = Paint.Style.FILL
                isAntiAlias = false
            }

            val pad = paddingPx.coerceIn(2, 48)
            val drawnRects = mutableListOf<UiBounds>()

            for (b in validBounds) {
                val left = (b.left - pad).coerceIn(0, workingCopy.width - 1)
                val top = (b.top - pad).coerceIn(0, workingCopy.height - 1)
                val right = (b.right + pad).coerceIn(left + 1, workingCopy.width)
                val bottom = (b.bottom + pad).coerceIn(top + 1, workingCopy.height)
                canvas.drawRect(Rect(left, top, right, bottom), maskPaint)
                drawnRects.add(UiBounds(left, top, right, bottom))
            }

            // Stage 4 pixel verification: verify corners, center, and interior grid of every masked region
            for (r in drawnRects) {
                val samples = computeVerificationSamplePoints(r, workingCopy.width, workingCopy.height)
                if (samples.isEmpty()) {
                    workingCopy.recycle()
                    return PixelRedactionResult(
                        sanitizedBitmap = null,
                        allSensitivePixelsMasked = false,
                        failureReason = "Région de masquage invalide lors de la vérification."
                    )
                }
                for ((sx, sy) in samples) {
                    val pixel = workingCopy.getPixel(sx, sy)
                    if (Color.alpha(pixel) != 255 || Color.red(pixel) != 0 || Color.green(pixel) != 0 || Color.blue(pixel) != 0) {
                        workingCopy.recycle()
                        return PixelRedactionResult(
                            sanitizedBitmap = null,
                            allSensitivePixelsMasked = false,
                            failureReason = "Échec de vérification du masquage des pixels."
                        )
                    }
                }
            }

            PixelRedactionResult(
                sanitizedBitmap = workingCopy,
                maskedCount = drawnRects.size,
                maskedRegions = drawnRects,
                allSensitivePixelsMasked = true
            )
        } catch (e: Exception) {
            try {
                if (workingCopy != null && !workingCopy.isRecycled) workingCopy.recycle()
            } catch (_: Exception) {
            }
            PixelRedactionResult(
                sanitizedBitmap = null,
                allSensitivePixelsMasked = false,
                failureReason = "Erreur lors du masquage des pixels : ${e.javaClass.simpleName}"
            )
        }
    }

    /**
     * Stage 4 & 5: Security validation and transmission authorization gate.
     * Decides independently whether remote image, remote text, local preview, and local OCR analysis
     * are allowed based on active app reliability, privacy audit, and pixel redaction outcome.
     */
    fun authorizeTransmission(
        verdict: ScreenPrivacyVerdict,
        redaction: PixelRedactionResult? = null,
        hasBitmap: Boolean = false,
        ocrEngineUsed: String = "none_available",
        allowRemoteAiRequested: Boolean = false
    ): TransmissionAuthorization {
        if (!verdict.allowed) {
            return TransmissionAuthorization(
                allowedRemoteImage = false,
                allowedRemoteText = false,
                allowedPreview = false,
                allowedLocalAnalysis = false,
                riskLevel = "BLOCKED",
                reason = verdict.reason ?: "Capture bloquée par la politique de confidentialité."
            )
        }

        // Prudent policy when AccessibilityService is disabled or active app cannot be reliably identified
        if (!verdict.activeAppReliable) {
            val hasOnDeviceText = ocrEngineUsed != "none_available"
            return TransmissionAuthorization(
                allowedRemoteImage = false,
                allowedRemoteText = false,
                allowedPreview = false,
                allowedLocalAnalysis = hasOnDeviceText && !verdict.unlocalizedSensitive && verdict.detectedRegions.isEmpty(),
                riskLevel = "HIGH_UNKNOWN_APP",
                reason = "Application active inconnue ou service d'accessibilité désactivé : envoi distant et aperçu bloqués par prudence."
            )
        }

        // Fail closed when local ML Kit OCR failed on a bitmap frame (bitmap content unscanned)
        if (hasBitmap && ocrEngineUsed.startsWith("mlkit_failed")) {
            return TransmissionAuthorization(
                allowedRemoteImage = false,
                allowedRemoteText = false,
                allowedPreview = false,
                allowedLocalAnalysis = ocrEngineUsed.contains("accessibility"),
                riskLevel = "BLOCKED_OCR_FAILED",
                reason = "Échec de l'OCR local sur l'image : aperçu et envoi distant bloqués par sécurité."
            )
        }

        // Block remote image and preview if ANY sensitive element lacks high-confidence pixel localization
        if (verdict.unlocalizedSensitive) {
            return TransmissionAuthorization(
                allowedRemoteImage = false,
                allowedRemoteText = false,
                allowedPreview = false,
                allowedLocalAnalysis = true,
                riskLevel = "HIGH_UNLOCALIZED_SENSITIVE",
                reason = "Données sensibles détectées sans localisation exacte : image originale bloquée avant tout envoi ou aperçu."
            )
        }

        val hasSensitiveVisualRegions = verdict.detectedRegions.isNotEmpty()
        if (hasSensitiveVisualRegions) {
            val properlyRedacted = !hasBitmap || (redaction != null && redaction.allSensitivePixelsMasked && redaction.sanitizedBitmap != null)
            if (!properlyRedacted) {
                return TransmissionAuthorization(
                    allowedRemoteImage = false,
                    allowedRemoteText = false,
                    allowedPreview = false,
                    allowedLocalAnalysis = true,
                    riskLevel = "BLOCKED_REDACTION_FAILED",
                    reason = redaction?.failureReason ?: "Masquage des pixels sensibles non confirmé : image bloquée."
                )
            }
        }

        return TransmissionAuthorization(
            allowedRemoteImage = allowRemoteAiRequested,
            allowedRemoteText = allowRemoteAiRequested,
            allowedPreview = true,
            allowedLocalAnalysis = true,
            riskLevel = if (hasSensitiveVisualRegions || verdict.maskedCategories.isNotEmpty()) "MEDIUM_MASKED" else "LOW",
            reason = null
        )
    }
}
