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
            .filter { it.bounds == null || it.bounds.right <= it.bounds.left || it.bounds.bottom <= it.bounds.top }
            .map { it.category }
            .distinct()

        val validBounds = matches.mapNotNull { it.bounds }
            .filter { it.right > it.left && it.bottom > it.top }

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

            // Stage 4 pixel verification: ensure every masked region center pixel is opaque black
            for (r in drawnRects) {
                val cx = ((r.left + r.right) / 2).coerceIn(0, workingCopy.width - 1)
                val cy = ((r.top + r.bottom) / 2).coerceIn(0, workingCopy.height - 1)
                val pixel = workingCopy.getPixel(cx, cy)
                if (Color.alpha(pixel) != 255 || Color.red(pixel) != 0 || Color.green(pixel) != 0 || Color.blue(pixel) != 0) {
                    workingCopy.recycle()
                    return PixelRedactionResult(
                        sanitizedBitmap = null,
                        allSensitivePixelsMasked = false,
                        failureReason = "Échec de vérification du masquage des pixels."
                    )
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
