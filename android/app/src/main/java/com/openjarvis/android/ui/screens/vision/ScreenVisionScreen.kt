package com.openjarvis.android.ui.screens.vision

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Security
import androidx.compose.material.icons.filled.Send
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.MainActivity
import com.openjarvis.android.ui.components.jarvisHudBackdrop
import com.openjarvis.android.ui.theme.OpenJarvisThemeColors
import com.openjarvis.android.vision.AnalysisSource
import com.openjarvis.android.vision.ScreenVisionMode
import com.openjarvis.android.vision.ScreenVisionStatus

@Composable
fun ScreenVisionScreen() {
    val context = LocalContext.current
    val activity = context as? MainActivity
    val palette = OpenJarvisThemeColors.current
    val manager = JarvisApplication.instance.screenVisionManager
    val state by manager.uiState.collectAsState()
    var query by remember { mutableStateOf("") }
    var actionFeedback by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        manager.refreshPermissions()
    }

    val isRunning = state.status in listOf(
        ScreenVisionStatus.ACTIVE,
        ScreenVisionStatus.ANALYZING,
        ScreenVisionStatus.BLOCKED_PRIVACY
    )
    val isPaused = state.status == ScreenVisionStatus.PAUSED
    val isOpen = isRunning || isPaused

    val switchColors = SwitchDefaults.colors(
        checkedThumbColor = Color.White,
        checkedTrackColor = palette.accent,
        uncheckedThumbColor = palette.textSecondary,
        uncheckedTrackColor = palette.bgTertiary,
        uncheckedBorderColor = palette.border
    )

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop(palette.bgPrimary)
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        // Header matching Web ScreenVisionPage.tsx
        item {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (isRunning && state.status != ScreenVisionStatus.BLOCKED_PRIVACY) {
                        Box(
                            modifier = Modifier
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(palette.accent)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                    }
                    Text(
                        text = "Analyse d'écran",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 20.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
                Text(
                    text = "${statusLabel(state.status)} · ${state.config.mode.label} · ${if (state.config.allowRemoteAi) "Analyse en ligne autorisée" else "Mode local uniquement"}",
                    color = palette.textSecondary,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 12.sp
                )
            }
        }

        // Offline notice
        if (!state.isOnline) {
            item {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .border(1.dp, palette.warning.copy(alpha = 0.4f), RoundedCornerShape(10.dp))
                        .background(palette.warning.copy(alpha = 0.12f))
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Default.WifiOff,
                        contentDescription = null,
                        tint = palette.warning,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = "Hors ligne : la lecture locale de l'écran reste active ; l'analyse en ligne est indisponible.",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 12.sp
                    )
                }
            }
        }

        // Error or Privacy block banner
        val alertText = state.lastPrivacyBlockReason ?: state.lastError ?: state.permissions.lastDenialMessage
        if (!alertText.isNullOrBlank()) {
            item {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .border(1.dp, palette.error.copy(alpha = 0.45f), RoundedCornerShape(10.dp))
                        .background(palette.error.copy(alpha = 0.12f))
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Default.Security,
                        contentDescription = null,
                        tint = palette.error,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = alertText,
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 12.sp
                    )
                }
            }
        }

        // 3 Operating Modes Selector matching Web ScreenVisionPage.tsx
        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                    .background(palette.surface)
                    .padding(4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                ScreenVisionMode.entries.forEach { mode ->
                    val selected = state.config.mode == mode
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (selected) palette.accentSubtle else Color.Transparent)
                            .then(
                                if (selected) Modifier.border(1.dp, palette.accent, RoundedCornerShape(8.dp))
                                else Modifier
                            )
                            .clickable { manager.setMode(mode) }
                            .padding(vertical = 8.dp, horizontal = 6.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = when (mode) {
                                ScreenVisionMode.MANUAL -> "Manuel"
                                ScreenVisionMode.CONTINUOUS -> "Continu"
                                ScreenVisionMode.SMART -> "Intelligent"
                            },
                            color = if (selected) palette.accent else palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
        }

        // Primary Start / Capture / Pause / Stop Controls
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (!isOpen) {
                    Button(
                        onClick = {
                            if (activity != null) {
                                activity.requestScreenCapturePermission(state.config.mode)
                            } else {
                                manager.startAccessibilityOnlySession(state.config.mode)
                            }
                        },
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = palette.accent,
                            contentColor = palette.onAccent
                        ),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Icon(Icons.Default.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = "Démarrer la capture",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                            fontFamily = FontFamily.SansSerif
                        )
                    }
                } else {
                    Button(
                        onClick = { manager.analyzeCurrentScreen() },
                        enabled = !isPaused,
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = palette.accent,
                            contentColor = palette.onAccent
                        ),
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 9.dp)
                    ) {
                        Icon(Icons.Default.CameraAlt, contentDescription = null, modifier = Modifier.size(15.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Capturer", fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    OutlinedButton(
                        onClick = { if (isPaused) manager.resumeSession() else manager.pauseSession() },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, palette.border),
                        colors = ButtonDefaults.outlinedButtonColors(
                            containerColor = palette.surface,
                            contentColor = palette.text
                        ),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 9.dp)
                    ) {
                        Icon(
                            if (isPaused) Icons.Default.PlayArrow else Icons.Default.Pause,
                            contentDescription = null,
                            modifier = Modifier.size(15.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(
                            if (isPaused) "Reprendre" else "Pause",
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    OutlinedButton(
                        onClick = { manager.stopSession() },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, palette.error.copy(alpha = 0.45f)),
                        colors = ButtonDefaults.outlinedButtonColors(
                            containerColor = palette.error.copy(alpha = 0.1f),
                            contentColor = palette.error
                        ),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 9.dp)
                    ) {
                        Icon(Icons.Default.Stop, contentDescription = null, modifier = Modifier.size(15.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Arrêter", fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }

        // Live In-Memory Capture Preview
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .border(1.dp, palette.border, RoundedCornerShape(14.dp))
                    .background(palette.surface)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .padding(end = 8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Default.Visibility,
                            contentDescription = null,
                            tint = palette.accent,
                            modifier = Modifier.size(15.dp)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = state.activeAppTitle.ifBlank { state.activePackage.ifBlank { "Aucune surface observée" } },
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    val meta = state.frameMetadata
                    Text(
                        text = if (meta.width > 0) "${meta.width}×${meta.height} · ${meta.orientation}" else "—",
                        color = palette.textSecondary,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp
                    )
                }

                HorizontalDivider(color = palette.border)

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 10f)
                        .background(palette.bgSecondary),
                    contentAlignment = Alignment.Center
                ) {
                    val bmp = state.previewBitmap
                    if (bmp != null && !bmp.isRecycled && state.config.showPreview) {
                        Image(
                            bitmap = bmp.asImageBitmap(),
                            contentDescription = "Aperçu temps réel autorisé",
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.fillMaxSize()
                        )
                    } else {
                        Text(
                            text = when {
                                state.status == ScreenVisionStatus.BLOCKED_PRIVACY -> "Aperçu masqué : écran protégé"
                                isPaused -> "Capture suspendue"
                                isOpen && !state.config.showPreview -> "Aperçu désactivé (session active)"
                                else -> "Aucun aperçu actif. Démarrez la capture pour analyser l'écran."
                            },
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp,
                            modifier = Modifier.padding(16.dp)
                        )
                    }
                }

                HorizontalDivider(color = palette.border)

                Text(
                    text = "Traitées : ${state.framesProcessed} · Ignorées : ${state.framesSkippedUnchanged} · Éléments UI : ${state.visibleElementsCount}",
                    color = palette.textSecondary,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 11.sp,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp)
                )
            }
        }

        // Ask Question Box
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("Poser une question sur l'écran…", fontSize = 12.sp) },
                    singleLine = true,
                    shape = RoundedCornerShape(10.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = palette.accent,
                        unfocusedBorderColor = palette.inputBorder,
                        focusedContainerColor = palette.inputBg,
                        unfocusedContainerColor = palette.inputBg,
                        focusedTextColor = palette.text,
                        unfocusedTextColor = palette.text,
                        cursorColor = palette.accent
                    )
                )
                IconButton(
                    onClick = {
                        if (query.isNotBlank()) {
                            manager.analyzeCurrentScreen(query.trim())
                            query = ""
                        }
                    },
                    modifier = Modifier
                        .size(48.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.accent)
                ) {
                    Icon(Icons.Default.Send, contentDescription = "Analyser", tint = palette.onAccent)
                }
            }
        }

        // Latest Analysis Result
        state.latestAnalysis?.let { analysis ->
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .border(1.dp, palette.border, RoundedCornerShape(14.dp))
                        .background(palette.surface)
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = when (analysis.analysisSource) {
                            AnalysisSource.REMOTE_AI -> "Analyse distante sécurisée"
                            AnalysisSource.BLOCKED_PRIVACY -> "Bloqué par confidentialité"
                            AnalysisSource.LOCAL_OFFLINE -> "Analyse locale (${analysis.ocrEngineUsed})"
                        },
                        color = palette.accent,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium
                    )
                    Text(
                        text = analysis.explanation,
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 13.sp
                    )

                    if (analysis.observedFacts.isNotEmpty()) {
                        Text(
                            text = "Éléments observés",
                            color = palette.accent,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        analysis.observedFacts.forEach { fact ->
                            Text(
                                text = "• $fact",
                                color = palette.textSecondary,
                                fontFamily = FontFamily.SansSerif,
                                fontSize = 12.sp
                            )
                        }
                    }
                    if (analysis.hypotheses.isNotEmpty()) {
                        Text(
                            text = "Hypothèses",
                            color = palette.warning,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        analysis.hypotheses.forEach { hyp ->
                            Text(
                                text = "• $hyp",
                                color = palette.textSecondary,
                                fontFamily = FontFamily.SansSerif,
                                fontSize = 12.sp
                            )
                        }
                    }
                }
            }
        }

        // Privacy opt-in toggles
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .border(1.dp, palette.border, RoundedCornerShape(14.dp))
                    .background(palette.surface)
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .padding(end = 8.dp)
                    ) {
                        Text(
                            text = "Autoriser l'analyse en ligne",
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium
                        )
                        Text(
                            text = "Désactivé par défaut (traitement local prioritaire).",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 11.sp
                        )
                    }
                    Switch(
                        checked = state.config.allowRemoteAi,
                        onCheckedChange = { manager.updateConfig(state.config.copy(allowRemoteAi = it)) },
                        colors = switchColors
                    )
                }
                HorizontalDivider(color = palette.borderSubtle)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .padding(end = 8.dp)
                    ) {
                        Text(
                            text = "Afficher l'aperçu en mémoire",
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium
                        )
                        Text(
                            text = "Aucun enregistrement permanent sur disque.",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 11.sp
                        )
                    }
                    Switch(
                        checked = state.config.showPreview,
                        onCheckedChange = { manager.updateConfig(state.config.copy(showPreview = it)) },
                        colors = switchColors
                    )
                }
            }
        }

        // Permissions Checklist
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .border(1.dp, palette.border, RoundedCornerShape(14.dp))
                    .background(palette.surface)
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Autorisations",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    TextButton(onClick = {
                        try {
                            val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            }
                            context.startActivity(intent)
                        } catch (e: Exception) {
                            actionFeedback = "Impossible d'ouvrir les paramètres : ${e.message}"
                        }
                    }) {
                        Icon(
                            imageVector = Icons.Default.Settings,
                            contentDescription = null,
                            tint = palette.accent,
                            modifier = Modifier.size(14.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(
                            text = "Paramètres Android",
                            color = palette.accent,
                            fontSize = 12.sp,
                            fontFamily = FontFamily.SansSerif
                        )
                    }
                }
                PermissionRow("Capture d'écran", state.permissions.hasMediaProjectionConsent)
                PermissionRow("Service d'accessibilité", state.permissions.isAccessibilityEnabled)
                PermissionRow("Notifications persistantes", state.permissions.hasNotificationPermission)
                if (!actionFeedback.isNullOrBlank()) {
                    Text(actionFeedback!!, color = palette.warning, fontSize = 11.sp)
                }
            }
        }

        // Smart Vision Events
        if (state.smartEvents.isNotEmpty()) {
            item {
                Text(
                    text = "Alertes d'écran",
                    color = palette.text,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
            items(state.smartEvents.take(5), key = { it.id }) { evt ->
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.surface)
                        .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                        .padding(12.dp)
                ) {
                    Text(
                        text = evt.title,
                        color = palette.accent,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        fontFamily = FontFamily.SansSerif
                    )
                    Text(
                        text = evt.suggestion,
                        color = palette.textSecondary,
                        fontSize = 11.sp,
                        fontFamily = FontFamily.SansSerif
                    )
                }
            }
        }

        // Session History
        if (state.history.isNotEmpty()) {
            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Historique (${state.history.size})",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    TextButton(onClick = { manager.clearHistory() }) {
                        Text("Effacer", color = palette.error, fontSize = 12.sp)
                    }
                }
            }
            items(state.history.take(8), key = { it.id }) { rec ->
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.surface)
                        .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                        .padding(12.dp)
                ) {
                    Text(
                        text = "${rec.appTitle} · ${rec.mode.label}",
                        color = palette.text,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        fontFamily = FontFamily.SansSerif
                    )
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = rec.explanation,
                        color = palette.textSecondary,
                        fontSize = 11.sp,
                        maxLines = 3,
                        fontFamily = FontFamily.SansSerif
                    )
                }
            }
        }

        item { Spacer(modifier = Modifier.height(12.dp)) }
    }
}

@Composable
private fun PermissionRow(label: String, granted: Boolean) {
    val palette = OpenJarvisThemeColors.current
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = label,
            color = palette.textSecondary,
            fontSize = 12.sp,
            fontFamily = FontFamily.SansSerif
        )
        Text(
            text = if (granted) "Actif" else "Requis",
            color = if (granted) palette.success else palette.textTertiary,
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            fontFamily = FontFamily.SansSerif
        )
    }
}

private fun statusLabel(status: ScreenVisionStatus): String = when (status) {
    ScreenVisionStatus.IDLE -> "Inactif"
    ScreenVisionStatus.AWAITING_PERMISSION -> "Autorisation en attente"
    ScreenVisionStatus.ACTIVE -> "Capture active"
    ScreenVisionStatus.PAUSED -> "Suspendu"
    ScreenVisionStatus.ANALYZING -> "Analyse en cours"
    ScreenVisionStatus.BLOCKED_PRIVACY -> "Bloqué (écran protégé)"
    ScreenVisionStatus.ERROR -> "Erreur"
}
