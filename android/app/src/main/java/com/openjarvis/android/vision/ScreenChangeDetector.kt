package com.openjarvis.android.vision

import android.graphics.Bitmap
import android.graphics.Color
import kotlin.math.abs

/**
 * Lightweight perceptual screen change detector.
 * Downsamples frames to 16x16 luma buckets and compares average normalized delta
 * plus orientation/dimensions and foreground package/text signature to skip redundant frames.
 * Accepts a precomputed luma grid from JarvisScreenCaptureService to avoid duplicate bitmap scaling.
 */
class ScreenChangeDetector {

    data class FrameSignature(
        val lumaGrid: IntArray? = null,
        val width: Int = 0,
        val height: Int = 0,
        val orientation: String = "portrait",
        val packageName: String = "",
        val textHash: Int = 0
    )

    private var lastSignature: FrameSignature? = null
    private var lastReason: String = "initial"

    @Synchronized
    fun reset() {
        lastSignature = null
        lastReason = "initial"
    }

    @Synchronized
    fun lastChangeReason(): String = lastReason

    /**
     * Checks whether the new screen state changed significantly relative to the previous snapshot.
     * Returns pair(hasChanged, normalizedDiffRatio).
     */
    @Synchronized
    fun evaluate(
        bitmap: Bitmap?,
        width: Int,
        height: Int,
        orientation: String,
        packageName: String,
        visibleText: String,
        threshold: Float,
        precomputedLumaGrid: IntArray? = null
    ): Pair<Boolean, Float> {
        val grid = precomputedLumaGrid ?: bitmap?.let { computeLumaGrid(it) }
        val normalizedTextHash = computeNormalizedTextHash(visibleText)
        val current = FrameSignature(
            lumaGrid = grid,
            width = width,
            height = height,
            orientation = orientation,
            packageName = packageName,
            textHash = normalizedTextHash
        )

        val previous = lastSignature
        if (previous == null) {
            lastSignature = current
            lastReason = "initial_frame"
            return true to 1.0f
        }

        if (previous.packageName != current.packageName ||
            previous.orientation != current.orientation ||
            previous.width != current.width ||
            previous.height != current.height
        ) {
            lastReason = when {
                previous.packageName != current.packageName -> "app_changed"
                previous.orientation != current.orientation -> "orientation_changed"
                else -> "resolution_changed"
            }
            lastSignature = current
            return true to 1.0f
        }

        val visualDiff = if (previous.lumaGrid != null && current.lumaGrid != null) {
            computeLumaDiff(previous.lumaGrid, current.lumaGrid)
        } else {
            if (previous.textHash != current.textHash) 1.0f else 0.0f
        }

        val textChanged = previous.textHash != current.textHash && visibleText.isNotBlank()
        val changed = visualDiff >= threshold || textChanged
        if (changed) {
            lastReason = if (visualDiff >= threshold) "visual_delta" else "text_changed"
            lastSignature = current
        } else {
            lastReason = "unchanged"
        }
        return changed to visualDiff
    }

    private fun computeNormalizedTextHash(text: String): Int {
        if (text.isBlank()) return 0
        var hash = 17
        var prevSpace = true
        for (i in 0 until text.length) {
            val ch = text[i]
            val isSpace = ch.isWhitespace()
            if (isSpace) {
                if (!prevSpace) {
                    hash = 31 * hash + ' '.code
                    prevSpace = true
                }
            } else {
                hash = 31 * hash + ch.code
                prevSpace = false
            }
        }
        return hash
    }

    companion object {
        private const val GRID_SIZE = 16
        private const val GRID_CELLS = GRID_SIZE * GRID_SIZE

        private val pixelScratchLocal = object : ThreadLocal<IntArray>() {
            override fun initialValue(): IntArray = IntArray(GRID_CELLS)
        }

        fun computeLumaGrid(bitmap: Bitmap): IntArray {
            if (bitmap.isRecycled || bitmap.width <= 0 || bitmap.height <= 0) {
                return IntArray(GRID_CELLS)
            }
            val scaled = Bitmap.createScaledBitmap(bitmap, GRID_SIZE, GRID_SIZE, false)
            val result = IntArray(GRID_CELLS)
            val pixels = pixelScratchLocal.get() ?: IntArray(GRID_CELLS)
            scaled.getPixels(pixels, 0, GRID_SIZE, 0, 0, GRID_SIZE, GRID_SIZE)
            if (scaled !== bitmap && !scaled.isRecycled) {
                scaled.recycle()
            }
            for (i in 0 until GRID_CELLS) {
                val c = pixels[i]
                result[i] = (Color.red(c) * 299 + Color.green(c) * 587 + Color.blue(c) * 114) / 1000
            }
            return result
        }

        fun computeLumaGridAndBlackCheck(bitmap: Bitmap): Pair<IntArray, Boolean> {
            val grid = computeLumaGrid(bitmap)
            return grid to isGridUniformlyBlack(grid)
        }

        fun isGridUniformlyBlack(grid: IntArray): Boolean {
            if (grid.isEmpty()) return false
            for (v in grid) {
                if (v > 6) return false
            }
            return true
        }

        fun computeLumaDiff(a: IntArray, b: IntArray): Float {
            if (a.size != b.size || a.isEmpty()) return 1.0f
            var total = 0L
            for (i in a.indices) {
                total += abs(a[i] - b[i])
            }
            return (total.toFloat() / (a.size * 255f)).coerceIn(0f, 1f)
        }

        /**
         * Heuristic check for a uniformly black capture buffer, typical when Android suppresses
         * pixels on a FLAG_SECURE surface via VirtualDisplay.
         */
        fun isUniformlyBlack(bitmap: Bitmap): Boolean {
            val grid = computeLumaGrid(bitmap)
            return isGridUniformlyBlack(grid)
        }
    }
}
