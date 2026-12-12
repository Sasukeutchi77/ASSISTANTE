package com.openjarvis.android.services

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import com.openjarvis.android.logging.JarvisLogger
import com.openjarvis.android.vision.AccessibilitySnapshot
import com.openjarvis.android.vision.UiBounds
import com.openjarvis.android.vision.UiElementSnapshot
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Authorized AccessibilityService providing structured UI tree snapshots and safe user-approved actions.
 * - Immediately redacts password node values (never exposes credentials in text snapshots).
 * - Bounds tree depth and element count to prevent CPU spikes or memory bloat.
 * - Never attempts to bypass Android security barriers or FLAG_SECURE restrictions.
 */
class JarvisAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        JarvisLogger.i(TAG, "JarvisAccessibilityService connected.")
        refreshSnapshot()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString().orEmpty()
        if (pkg.isNotEmpty() && pkg != packageName) {
            lastExternalPackage = pkg
        }

        val now = System.currentTimeMillis()
        val isWindowTransition = event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
        if (!isWindowTransition && now - lastEventProcessedAtMs < EVENT_DEBOUNCE_MS) {
            return
        }
        lastEventProcessedAtMs = now
        refreshSnapshot(event.packageName?.toString())
    }

    override fun onInterrupt() {
        JarvisLogger.w(TAG, "JarvisAccessibilityService interrupted.")
    }

    override fun onDestroy() {
        super.onDestroy()
        if (instance === this) {
            instance = null
        }
        _latestSnapshot.value = AccessibilitySnapshot()
        JarvisLogger.i(TAG, "JarvisAccessibilityService destroyed and cleared.")
    }

    /**
     * Captures a fresh structured snapshot of the currently active accessibility window.
     */
    fun refreshSnapshot(eventPackage: String? = null): AccessibilitySnapshot {
        val root = try {
            rootInActiveWindow
        } catch (e: Exception) {
            JarvisLogger.w(TAG, "Unable to read rootInActiveWindow: ${e.message}")
            null
        } ?: return _latestSnapshot.value

        val elements = mutableListOf<UiElementSnapshot>()
        val textParts = LinkedHashSet<String>()
        var hasPasswordField = false
        val pkg = root.packageName?.toString()
            ?: eventPackage
            ?: lastExternalPackage
            ?: ""

        var appTitle = resolveAppLabel(pkg)

        try {
            traverseNode(
                node = root,
                depth = 0,
                elements = elements,
                textParts = textParts,
                onPasswordSeen = { hasPasswordField = true }
            )
            if (appTitle.isBlank()) {
                appTitle = textParts.firstOrNull()?.take(60) ?: pkg.substringAfterLast('.')
            }
        } finally {
            safeRecycle(root)
        }

        val snapshot = AccessibilitySnapshot(
            packageName = pkg,
            appTitle = appTitle,
            combinedText = textParts.joinToString("\n").take(5000),
            elements = elements,
            containsPasswordField = hasPasswordField,
            isFlagSecureSuspected = false,
            timestampMs = System.currentTimeMillis()
        )
        _latestSnapshot.value = snapshot
        latestScreenText = snapshot.combinedText
        return snapshot
    }

    private fun traverseNode(
        node: AccessibilityNodeInfo,
        depth: Int,
        elements: MutableList<UiElementSnapshot>,
        textParts: LinkedHashSet<String>,
        onPasswordSeen: () -> Unit
    ) {
        if (depth > MAX_TREE_DEPTH || elements.size >= MAX_ELEMENTS) return
        if (!node.isVisibleToUser) return

        val isPassword = node.isPassword
        if (isPassword) {
            onPasswordSeen()
        }

        val rawText = if (isPassword) "[MASQUÉ]" else node.text?.toString()?.trim()
        val rawDesc = if (isPassword) "[CHAMP MOT DE PASSE]" else node.contentDescription?.toString()?.trim()

        if (!rawText.isNullOrEmpty() && !isPassword) {
            textParts.add(rawText.take(300))
        } else if (!rawDesc.isNullOrEmpty() && !isPassword) {
            textParts.add(rawDesc.take(200))
        }

        val interesting = !rawText.isNullOrEmpty() ||
            !rawDesc.isNullOrEmpty() ||
            node.isClickable ||
            node.isEditable ||
            node.isScrollable ||
            node.isCheckable

        if (interesting) {
            val rect = Rect()
            node.getBoundsInScreen(rect)
            elements.add(
                UiElementSnapshot(
                    id = "node_${elements.size}",
                    className = node.className?.toString().orEmpty(),
                    resourceId = node.viewIdResourceName,
                    text = rawText?.take(200),
                    contentDescription = rawDesc?.take(200),
                    isClickable = node.isClickable,
                    isEditable = node.isEditable,
                    isScrollable = node.isScrollable,
                    isCheckable = node.isCheckable,
                    isChecked = node.isChecked,
                    isPassword = isPassword,
                    bounds = UiBounds(rect.left, rect.top, rect.right, rect.bottom)
                )
            )
        }

        val childCount = node.childCount
        for (i in 0 until childCount) {
            if (elements.size >= MAX_ELEMENTS) break
            val child = try {
                node.getChild(i)
            } catch (_: Exception) {
                null
            } ?: continue
            try {
                traverseNode(child, depth + 1, elements, textParts, onPasswordSeen)
            } finally {
                safeRecycle(child)
            }
        }
    }

    private fun resolveAppLabel(pkg: String): String {
        if (pkg.isBlank()) return ""
        return try {
            val appInfo = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(appInfo).toString()
        } catch (_: Exception) {
            pkg.substringAfterLast('.')
        }
    }

    /**
     * Backward-compatible global system action helper (used by NavigationController).
     */
    fun performGlobalSystemAction(action: Int): Boolean {
        return try {
            performGlobalAction(action)
        } catch (e: Exception) {
            JarvisLogger.e(TAG, "Global action $action failed", e)
            false
        }
    }

    fun performBack(): Boolean = performGlobalSystemAction(GLOBAL_ACTION_BACK)
    fun performHome(): Boolean = performGlobalSystemAction(GLOBAL_ACTION_HOME)
    fun performRecents(): Boolean = performGlobalSystemAction(GLOBAL_ACTION_RECENTS)

    /**
     * Backward-compatible coordinate tap gesture.
     */
    fun performTapGesture(x: Float, y: Float, durationMs: Long = 80L): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
        return try {
            val path = Path().apply { moveTo(x, y) }
            val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs.coerceIn(40L, 400L))
            val gesture = GestureDescription.Builder().addStroke(stroke).build()
            dispatchGesture(gesture, null, null)
        } catch (e: Exception) {
            JarvisLogger.e(TAG, "Tap gesture at ($x, $y) failed", e)
            false
        }
    }

    /**
     * Clicks the first visible node matching resourceId, text, or contentDescription (climbing to clickable parent if needed).
     */
    fun clickNodeByIdOrText(query: String): Boolean {
        val target = query.trim()
        if (target.isEmpty()) return false
        val root = rootInActiveWindow ?: return false
        return try {
            val match = findNodeMatching(root, target) ?: return false
            try {
                var clickable: AccessibilityNodeInfo? = match
                while (clickable != null && !clickable.isClickable) {
                    val parent = clickable.parent
                    if (clickable !== match) safeRecycle(clickable)
                    clickable = parent
                }
                val clicked = clickable?.performAction(AccessibilityNodeInfo.ACTION_CLICK) ?: false
                if (clickable != null && clickable !== match) {
                    safeRecycle(clickable)
                }
                if (!clicked) {
                    val rect = Rect()
                    match.getBoundsInScreen(rect)
                    if (rect.width() > 0 && rect.height() > 0) {
                        return performTapGesture(rect.centerX().toFloat(), rect.centerY().toFloat())
                    }
                }
                clicked
            } finally {
                safeRecycle(match)
            }
        } finally {
            safeRecycle(root)
        }
    }

    fun selectOptionByText(optionText: String): Boolean = clickNodeByIdOrText(optionText)

    /**
     * Scrolls the first scrollable container (or performs a safe swipe gesture as fallback).
     */
    fun scrollNodeOrScreen(direction: String): Boolean {
        val normalized = direction.lowercase().trim()
        val forward = normalized in listOf("down", "bas", "right", "droite", "forward")
        val action = if (forward) {
            AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
        } else {
            AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
        }

        val root = rootInActiveWindow
        if (root != null) {
            try {
                val scrollable = findFirstScrollable(root, 0)
                if (scrollable != null) {
                    return try {
                        scrollable.performAction(action)
                    } finally {
                        safeRecycle(scrollable)
                    }
                }
            } finally {
                safeRecycle(root)
            }
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
        val dm = resources.displayMetrics
        val cx = dm.widthPixels * 0.5f
        val startY = if (forward) dm.heightPixels * 0.72f else dm.heightPixels * 0.28f
        val endY = if (forward) dm.heightPixels * 0.28f else dm.heightPixels * 0.72f
        val path = Path().apply {
            moveTo(cx, startY)
            lineTo(cx, endY)
        }
        val stroke = GestureDescription.StrokeDescription(path, 0L, 260L)
        return dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
    }

    /**
     * Inserts text into an editable non-password field. Refuses password fields for security.
     */
    fun setNodeText(targetQuery: String?, value: String): Pair<Boolean, String> {
        val root = rootInActiveWindow ?: return false to "Aucune fenêtre active accessible."
        return try {
            val targetNode = if (!targetQuery.isNullOrBlank()) {
                findNodeMatching(root, targetQuery.trim())
            } else {
                root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: findFirstEditable(root, 0)
            } ?: return false to "Champ de saisie introuvable sur l'écran actuel."

            try {
                if (targetNode.isPassword) {
                    return false to "Saisie automatique refusée sur un champ mot de passe."
                }
                if (!targetNode.isEditable) {
                    return false to "L'élément ciblé n'est pas modifiable."
                }
                val args = Bundle().apply {
                    putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value)
                }
                targetNode.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
                val ok = targetNode.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
                ok to if (ok) "Texte saisi dans le champ ciblé." else "Android a refusé la modification du champ."
            } finally {
                safeRecycle(targetNode)
            }
        } finally {
            safeRecycle(root)
        }
    }

    private fun findNodeMatching(node: AccessibilityNodeInfo, query: String, depth: Int = 0): AccessibilityNodeInfo? {
        if (depth > MAX_TREE_DEPTH || !node.isVisibleToUser) return null
        val lower = query.lowercase()
        val id = node.viewIdResourceName?.lowercase().orEmpty()
        val text = if (node.isPassword) "" else node.text?.toString()?.lowercase().orEmpty()
        val desc = if (node.isPassword) "" else node.contentDescription?.toString()?.lowercase().orEmpty()

        if (id == lower || id.endsWith("/$lower") || text == lower || desc == lower ||
            (lower.length >= 2 && (text.contains(lower) || desc.contains(lower)))
        ) {
            return AccessibilityNodeInfo.obtain(node)
        }

        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            val found = try {
                findNodeMatching(child, query, depth + 1)
            } finally {
                safeRecycle(child)
            }
            if (found != null) return found
        }
        return null
    }

    private fun findFirstScrollable(node: AccessibilityNodeInfo, depth: Int): AccessibilityNodeInfo? {
        if (depth > MAX_TREE_DEPTH || !node.isVisibleToUser) return null
        if (node.isScrollable) return AccessibilityNodeInfo.obtain(node)
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            val found = try {
                findFirstScrollable(child, depth + 1)
            } finally {
                safeRecycle(child)
            }
            if (found != null) return found
        }
        return null
    }

    private fun findFirstEditable(node: AccessibilityNodeInfo, depth: Int): AccessibilityNodeInfo? {
        if (depth > MAX_TREE_DEPTH || !node.isVisibleToUser) return null
        if (node.isEditable && !node.isPassword) return AccessibilityNodeInfo.obtain(node)
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            val found = try {
                findFirstEditable(child, depth + 1)
            } finally {
                safeRecycle(child)
            }
            if (found != null) return found
        }
        return null
    }

    @Suppress("DEPRECATION")
    private fun safeRecycle(node: AccessibilityNodeInfo) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            try {
                node.recycle()
            } catch (_: Exception) {
            }
        }
    }

    companion object {
        private const val TAG = "JarvisAccessibility"
        private const val MAX_TREE_DEPTH = 14
        private const val MAX_ELEMENTS = 90
        private const val EVENT_DEBOUNCE_MS = 220L

        @Volatile
        var instance: JarvisAccessibilityService? = null

        @Volatile
        var latestScreenText: String = ""

        @Volatile
        var lastExternalPackage: String = ""

        @Volatile
        private var lastEventProcessedAtMs: Long = 0L

        private val _latestSnapshot = MutableStateFlow(AccessibilitySnapshot())
        val latestSnapshot: StateFlow<AccessibilitySnapshot> = _latestSnapshot.asStateFlow()
    }
}
