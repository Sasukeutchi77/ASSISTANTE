package com.openjarvis.android.vision

import android.graphics.Bitmap
import android.graphics.Color
import kotlin.math.abs

/**
 * Lightweight perceptual screen change detector.
 * Downsamples frames to 16x16 luma buckets and compares average normalized delta
 * plus orientation/dimensions and foreground package/text signature to skip redundant frames.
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

    fun reset() {
        lastSignature = null
    }

    /**
     * Checks whether the new screen state changed significantly relative to the previous snapshot.
     * Returns pair(hasChanged, normalizedDiffRatio).
     */
    fun evaluate(
        bitmap: Bitmap?,
        width: Int,
        height: Int,
        orientation: String,
        packageName: String,
        visibleText: String,
        threshold: Float
    ): Pair<Boolean, Float> {
        val grid = bitmap?.let { computeLumaGrid(it) }
        val normalizedTextHash = visibleText.trim().replace(Regex("\\s+"), " ").hashCode()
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
            return true to 1.0f
        }

        if (previous.packageName != current.packageName ||
            previous.orientation != current.orientation ||
            previous.width != current.width ||
            previous.height != current.height
        ) {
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
            lastSignature = current
        }
        return changed to visualDiff
    }

    companion object {
        private const val GRID_SIZE = 16

        fun computeLumaGrid(bitmap: Bitmap): IntArray {
            val scaled = Bitmap.createScaledBitmap(bitmap, GRID_SIZE, GRID_SIZE, false)
            val result = IntArray(GRID_SIZE * GRID_SIZE)
            val pixels = IntArray(GRID_SIZE * GRID_SIZE)
            scaled.getPixels(pixels, 0, GRID_SIZE, 0, 0, GRID_SIZE, GRID_SIZE)
            if (scaled != bitmap) {
                scaled.recycle()
            }
            for (i in pixels.indices) {
                val c = pixels[i]
                result[i] = (Color.red(c) * 299 + Color.green(c) * 587 + Color.blue(c) * 114) / 1000
            }
            return result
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
            var maxLuma = 0
            for (v in grid) {
                if (v > maxLuma) maxLuma = v
                if (maxLuma > 6) return false
            }
            return true
        }
    }
}
