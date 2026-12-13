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
        latestScreenText = ""
        lastExternalPackage = ""
        _latestSnapshot.value = AccessibilitySnapshot(isAccessibilityReliable = false)
        JarvisLogger.i(TAG, "JarvisAccessibilityService destroyed and cleared.")
    }

    /**
     * Captures a fresh structured snapshot of the currently active accessibility window.
     * Never returns a stale previous snapshot if rootInActiveWindow becomes unavailable.
     */
    fun refreshSnapshot(eventPackage: String? = null): AccessibilitySnapshot {
        val dm = resources.displayMetrics
        val displayW = dm?.widthPixels ?: 0
        val displayH = dm?.heightPixels ?: 0

        val root = try {
            rootInActiveWindow
        } catch (e: Exception) {
            JarvisLogger.w(TAG, "Unable to read rootInActiveWindow: ${e.javaClass.simpleName}")
            null
        }
        if (root == null) {
            latestScreenText = ""
            val unavailable = AccessibilitySnapshot(
                isAccessibilityReliable = false,
                displayWidth = displayW,
                displayHeight = displayH,
                timestampMs = System.currentTimeMillis()
            )
            _latestSnapshot.value = unavailable
            return unavailable
        }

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

        val rawCombined = textParts.joinToString("\n").take(5000)
        val liveSnapshot = AccessibilitySnapshot(
            packageName = pkg,
            appTitle = appTitle,
            combinedText = rawCombined,
            elements = elements,
            containsPasswordField = hasPasswordField,
            isFlagSecureSuspected = false,
            isAccessibilityReliable = pkg.isNotBlank(),
            displayWidth = displayW,
            displayHeight = displayH,
            timestampMs = System.currentTimeMillis()
        )

        // Never store raw OTP/IBAN/credit-card/secrets in shared companion caches
        val (sanitizedText, _) = com.openjarvis.android.vision.ScreenPrivacyFilter.sanitizeText(rawCombined)
        val sanitizedElements = elements.map { el ->
            if (el.isPassword) el else el.copy(
                text = el.text?.let { com.openjarvis.android.vision.ScreenPrivacyFilter.sanitizeText(it).first },
                contentDescription = el.contentDescription?.let { com.openjarvis.android.vision.ScreenPrivacyFilter.sanitizeText(it).first }
            )
        }
        latestScreenText = sanitizedText
        _latestSnapshot.value = liveSnapshot.copy(
            combinedText = sanitizedText,
            elements = sanitizedElements
        )
        return liveSnapshot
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

        val resIdLower = node.viewIdResourceName?.lowercase().orEmpty()
        val clsLower = node.className?.toString()?.lowercase().orEmpty()
        val isPassword = node.isPassword ||
            clsLower.contains("password") ||
            resIdLower.contains("password") ||
            resIdLower.contains("passwd") ||
            resIdLower.contains("pin_input") ||
            resIdLower.contains("otp_input") ||
            resIdLower.contains("passcode") ||
            resIdLower.contains("code_secret")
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
     * Awaits real Android Accessibility GestureDescription completion or cancellation with bounded timeout.
     */
    suspend fun performTapGestureAsync(
        x: Float,
        y: Float,
        durationMs: Long = 80L,
        timeoutMs: Long = 3_000L
    ): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
        return try {
            val path = Path().apply { moveTo(x, y) }
            val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs.coerceIn(40L, 400L))
            val gesture = GestureDescription.Builder().addStroke(stroke).build()
            val completion = kotlinx.coroutines.CompletableDeferred<Boolean>()
            val dispatched = dispatchGesture(
                gesture,
                object : GestureResultCallback() {
                    override fun onCompleted(gestureDescription: GestureDescription?) {
                        completion.complete(true)
                    }

                    override fun onCancelled(gestureDescription: GestureDescription?) {
                        completion.complete(false)
                    }
                },
                null
            )
            if (!dispatched) return false
            kotlinx.coroutines.withTimeoutOrNull(timeoutMs.coerceIn(500L, 10_000L)) {
                completion.await()
            } ?: false
        } catch (e: Exception) {
            JarvisLogger.e(TAG, "Tap gesture at ($x, $y) failed", e)
            false
        }
    }

    /**
     * Backward-compatible synchronous tap gesture dispatcher.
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
     * Never clicks unjustified coordinates; awaits fallback gesture completion strictly inside verified bounds.
     */
    suspend fun clickNodeByIdOrTextAsync(query: String, timeoutMs: Long = 3_500L): Pair<Boolean, String> {
        val target = query.trim()
        if (target.isEmpty()) return false to "Libellé ou identifiant de cible vide."
        val root = rootInActiveWindow ?: return false to "Fenêtre active inaccessible."
        return try {
            val match = findNodeMatching(root, target)
                ?: return false to "Élément « $target » introuvable dans l'interface."
            try {
                if (match.isPassword) {
                    return false to "Action bloquée sur un champ mot de passe."
                }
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
                if (clicked) {
                    return true to "Clic accessibilité exécuté sur « $target »."
                }
                val rect = Rect()
                match.getBoundsInScreen(rect)
                if (rect.width() > 0 && rect.height() > 0 && clickable != null) {
                    val tapped = performTapGestureAsync(
                        x = rect.centerX().toFloat(),
                        y = rect.centerY().toFloat(),
                        timeoutMs = timeoutMs
                    )
                    return if (tapped) {
                        true to "Geste tactile confirmé dans les bornes de « $target »."
                    } else {
                        false to "Le geste tactile sur « $target » a été annulé ou a expiré."
                    }
                }
                false to "L'élément « $target » n'est pas cliquable."
            } finally {
                safeRecycle(match)
            }
        } finally {
            safeRecycle(root)
        }
    }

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
                if (!clicked && clickable != null) {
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

    suspend fun selectOptionByTextAsync(optionText: String, timeoutMs: Long = 3_500L): Pair<Boolean, String> =
        clickNodeByIdOrTextAsync(optionText, timeoutMs)

    /**
     * Scrolls the first scrollable container (or performs an awaited swipe gesture with bounded timeout).
     */
    suspend fun scrollNodeOrScreenAsync(direction: String, timeoutMs: Long = 3_500L): Pair<Boolean, String> {
        val normalized = direction.lowercase().trim()
        val forward = normalized in listOf("down", "bas", "right", "droite", "forward")
        val horizontal = normalized in listOf("left", "gauche", "right", "droite")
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
                    val ok = try {
                        scrollable.performAction(action)
                    } finally {
                        safeRecycle(scrollable)
                    }
                    if (ok) return true to "Défilement ($normalized) effectué sur le conteneur."
                }
            } finally {
                safeRecycle(root)
            }
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            return false to "Aucune zone défilable détectée."
        }
        val dm = resources.displayMetrics
        val path = Path().apply {
            if (horizontal) {
                val cy = dm.heightPixels * 0.5f
                val startX = if (forward) dm.widthPixels * 0.78f else dm.widthPixels * 0.22f
                val endX = if (forward) dm.widthPixels * 0.22f else dm.widthPixels * 0.78f
                moveTo(startX, cy)
                lineTo(endX, cy)
            } else {
                val cx = dm.widthPixels * 0.5f
                val startY = if (forward) dm.heightPixels * 0.72f else dm.heightPixels * 0.28f
                val endY = if (forward) dm.heightPixels * 0.28f else dm.heightPixels * 0.72f
                moveTo(cx, startY)
                lineTo(cx, endY)
            }
        }
        val stroke = GestureDescription.StrokeDescription(path, 0L, 260L)
        val completion = kotlinx.coroutines.CompletableDeferred<Boolean>()
        val dispatched = dispatchGesture(
            GestureDescription.Builder().addStroke(stroke).build(),
            object : GestureResultCallback() {
                override fun onCompleted(gestureDescription: GestureDescription?) {
                    completion.complete(true)
                }

                override fun onCancelled(gestureDescription: GestureDescription?) {
                    completion.complete(false)
                }
            },
            null
        )
        if (!dispatched) return false to "Impossible de déclencher le geste de défilement."
        val completed = kotlinx.coroutines.withTimeoutOrNull(timeoutMs.coerceIn(500L, 10_000L)) {
            completion.await()
        } ?: false
        return if (completed) {
            true to "Défilement ($normalized) confirmé par Android."
        } else {
            false to "Le geste de défilement ($normalized) a été annulé ou a expiré."
        }
    }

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
     * Inserts text into an editable non-password field. Refuses password fields for security
     * and refreshes the node to confirm text acceptance.
     */
    fun setNodeText(targetQuery: String?, value: String): Pair<Boolean, String> {
        if (value.isBlank()) return false to "Le texte à saisir est vide."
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
                if (!ok) {
                    return false to "Android a refusé la modification du champ."
                }
                val refreshed = try {
                    targetNode.refresh()
                } catch (_: Exception) {
                    false
                }
                val verifiedText = if (refreshed) targetNode.text?.toString().orEmpty() else value
                if (refreshed && verifiedText.isEmpty() && value.isNotEmpty()) {
                    false to "Le champ n'a pas conservé le texte saisi."
                } else {
                    true to "Texte saisi dans le champ ciblé."
                }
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
