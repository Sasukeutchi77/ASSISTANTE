package com.openjarvis.android.ui.screens.vision

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.navigationBarsPadding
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.MainActivity
import com.openjarvis.android.ui.components.jarvisHudBackdrop
import com.openjarvis.android.ui.theme.JarvisCyan
import com.openjarvis.android.ui.theme.JarvisCyanLight
import com.openjarvis.android.ui.theme.JarvisDarkBg
import com.openjarvis.android.ui.theme.JarvisGreen
import com.openjarvis.android.ui.theme.JarvisSlate950
import com.openjarvis.android.ui.theme.JarvisSurfaceDark
import com.openjarvis.android.ui.theme.JarvisTextPrimary
import com.openjarvis.android.ui.theme.JarvisTextSecondary
import com.openjarvis.android.vision.AnalysisSource
import com.openjarvis.android.vision.ScreenVisionMode
import com.openjarvis.android.vision.ScreenVisionStatus

@Composable
fun ScreenVisionScreen() {
    val context = LocalContext.current
    val activity = context as? MainActivity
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

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop(JarvisSlate950)
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        // Header
        item {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (isRunning && state.status != ScreenVisionStatus.BLOCKED_PRIVACY) {
                        Box(
                            modifier = Modifier
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(JarvisCyan)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                    }
                    Text(
                        text = "Vision d'écran",
                        color = JarvisTextPrimary,
                        fontSize = 20.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
                Text(
                    text = "${statusLabel(state.status)} · ${state.config.mode.label} · ${if (state.config.allowRemoteAi) "Analyse en ligne autorisée" else "Mode local uniquement"}",
                    color = JarvisTextSecondary,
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
                        .border(1.dp, Color(0xFFF59E0B).copy(alpha = 0.4f), RoundedCornerShape(10.dp))
                        .background(Color(0xFF451A03).copy(alpha = 0.45f))
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(Icons.Default.WifiOff, contentDescription = null, tint = Color(0xFFFBBF24), modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = "Hors ligne : la lecture locale de l'écran reste active ; l'analyse en ligne est indisponible.",
                        color = Color(0xFFFDE68A),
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
                        .border(1.dp, Color(0xFFEF4444).copy(alpha = 0.45f), RoundedCornerShape(10.dp))
                        .background(Color(0xFF450A0A).copy(alpha = 0.5f))
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(Icons.Default.Security, contentDescription = null, tint = Color(0xFFF87171), modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(text = alertText, color = Color(0xFFFECACA), fontSize = 12.sp)
                }
            }
        }

        // 3 Operating Modes Selector
        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .border(1.dp, JarvisCyan.copy(alpha = 0.2f), RoundedCornerShape(10.dp))
                    .background(JarvisSurfaceDark)
                    .padding(4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                ScreenVisionMode.entries.forEach { mode ->
                    val selected = state.config.mode == mode
                    Button(
                        onClick = { manager.setMode(mode) },
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (selected) JarvisCyan.copy(alpha = 0.22f) else Color.Transparent,
                            contentColor = if (selected) JarvisCyanLight else JarvisTextSecondary
                        ),
                        shape = RoundedCornerShape(8.dp),
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(vertical = 8.dp, horizontal = 4.dp)
                    ) {
                        Text(
                            text = when (mode) {
                                ScreenVisionMode.MANUAL -> "Manuel"
                                ScreenVisionMode.CONTINUOUS -> "Continu"
                                ScreenVisionMode.SMART -> "Intelligent"
                            },
                            fontSize = 12.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
        }

        // Primary Start / Pause / Stop Controls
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
                        colors = ButtonDefaults.buttonColors(containerColor = JarvisCyan, contentColor = JarvisDarkBg),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Icon(Icons.Default.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Démarrer la capture", fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    }
                } else {
                    Button(
                        onClick = { manager.analyzeCurrentScreen() },
                        enabled = !isPaused,
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(containerColor = JarvisCyan, contentColor = JarvisDarkBg),
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
                    ) {
                        Icon(Icons.Default.CameraAlt, contentDescription = null, modifier = Modifier.size(15.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Capturer", fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    OutlinedButton(
                        onClick = { if (isPaused) manager.resumeSession() else manager.pauseSession() },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
                    ) {
                        Icon(
                            if (isPaused) Icons.Default.PlayArrow else Icons.Default.Pause,
                            contentDescription = null,
                            tint = JarvisTextPrimary,
                            modifier = Modifier.size(15.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(if (isPaused) "Reprendre" else "Pause", color = JarvisTextPrimary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    OutlinedButton(
                        onClick = { manager.stopSession() },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
                    ) {
                        Icon(Icons.Default.Stop, contentDescription = null, tint = Color(0xFFF87171), modifier = Modifier.size(15.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Arrêter", color = Color(0xFFFECACA), fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }

        // Live In-Memory Capture Preview (only when authorized and not blocked)
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .border(1.dp, JarvisCyan.copy(alpha = 0.18f), RoundedCornerShape(12.dp))
                    .background(JarvisSurfaceDark)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .padding(end = 8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Default.Visibility, contentDescription = null, tint = JarvisCyan, modifier = Modifier.size(15.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = state.activeAppTitle.ifBlank { state.activePackage.ifBlank { "Aucune application observée" } },
                            color = JarvisTextPrimary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    val meta = state.frameMetadata
                    Text(
                        text = if (meta.width > 0) "${meta.width}×${meta.height} · ${meta.orientation}" else "—",
                        color = JarvisTextSecondary,
                        fontSize = 11.sp
                    )
                }

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 10f)
                        .background(Color(0xFF020617)),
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
                            color = JarvisTextSecondary,
                            fontSize = 12.sp,
                            modifier = Modifier.padding(16.dp)
                        )
                    }
                }

                Text(
                    text = "Traitées : ${state.framesProcessed} · Ignorées : ${state.framesSkippedUnchanged} · Éléments UI : ${state.visibleElementsCount}",
                    color = JarvisTextSecondary,
                    fontSize = 11.sp,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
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
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = JarvisCyan,
                        unfocusedBorderColor = JarvisCyan.copy(alpha = 0.25f),
                        focusedTextColor = JarvisTextPrimary,
                        unfocusedTextColor = JarvisTextPrimary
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
                        .clip(RoundedCornerShape(10.dp))
                        .background(JarvisCyan)
                ) {
                    Icon(Icons.Default.Send, contentDescription = "Analyser", tint = JarvisDarkBg)
                }
            }
        }

        // Latest Analysis Result
        state.latestAnalysis?.let { analysis ->
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .border(1.dp, JarvisCyan.copy(alpha = 0.2f), RoundedCornerShape(12.dp))
                        .background(JarvisSurfaceDark)
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = when (analysis.analysisSource) {
                            AnalysisSource.REMOTE_AI -> "Analyse distante sécurisée"
                            AnalysisSource.BLOCKED_PRIVACY -> "Bloqué par confidentialité"
                            AnalysisSource.LOCAL_OFFLINE -> "Analyse locale (${analysis.ocrEngineUsed})"
                        },
                        color = JarvisCyanLight,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium
                    )
                    Text(text = analysis.explanation, color = JarvisTextPrimary, fontSize = 13.sp)

                    if (analysis.observedFacts.isNotEmpty()) {
                        Text("Éléments observés", color = JarvisCyan, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        analysis.observedFacts.forEach { fact ->
                            Text("• $fact", color = JarvisTextSecondary, fontSize = 12.sp)
                        }
                    }
                    if (analysis.hypotheses.isNotEmpty()) {
                        Text("Hypothèses", color = Color(0xFFFBBF24), fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        analysis.hypotheses.forEach { hyp ->
                            Text("• $hyp", color = JarvisTextSecondary, fontSize = 12.sp)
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
                    .clip(RoundedCornerShape(12.dp))
                    .border(1.dp, JarvisCyan.copy(alpha = 0.16f), RoundedCornerShape(12.dp))
                    .background(JarvisSurfaceDark)
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                        Text("Autoriser l'analyse en ligne", color = JarvisTextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                        Text("Désactivé par défaut (traitement local prioritaire).", color = JarvisTextSecondary, fontSize = 11.sp)
                    }
                    Switch(
                        checked = state.config.allowRemoteAi,
                        onCheckedChange = { manager.updateConfig(state.config.copy(allowRemoteAi = it)) }
                    )
                }
                HorizontalDivider(color = Color.White.copy(alpha = 0.08f))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Afficher l'aperçu en mémoire", color = JarvisTextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                        Text("Aucun enregistrement permanent sur disque.", color = JarvisTextSecondary, fontSize = 11.sp)
                    }
                    Switch(
                        checked = state.config.showPreview,
                        onCheckedChange = { manager.updateConfig(state.config.copy(showPreview = it)) }
                    )
                }
            }
        }

        // Permissions Checklist
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .border(1.dp, JarvisCyan.copy(alpha = 0.16f), RoundedCornerShape(12.dp))
                    .background(JarvisSurfaceDark)
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Autorisations Android", color = JarvisTextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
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
                        Icon(Icons.Default.Settings, contentDescription = null, tint = JarvisCyan, modifier = Modifier.size(14.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Paramètres", color = JarvisCyan, fontSize = 12.sp)
                    }
                }
                PermissionRow("Capture d'écran", state.permissions.hasMediaProjectionConsent)
                PermissionRow("Service d'accessibilité", state.permissions.isAccessibilityEnabled)
                PermissionRow("Notifications persistantes", state.permissions.hasNotificationPermission)
                if (!actionFeedback.isNullOrBlank()) {
                    Text(actionFeedback!!, color = Color(0xFFFBBF24), fontSize = 11.sp)
                }
            }
        }

        // Smart Vision Events
        if (state.smartEvents.isNotEmpty()) {
            item {
                Text("Alertes d'écran", color = JarvisTextPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
            items(state.smartEvents.take(5), key = { it.id }) { evt ->
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(JarvisSurfaceDark)
                        .padding(10.dp)
                ) {
                    Text(evt.title, color = JarvisCyanLight, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                    Text(evt.suggestion, color = JarvisTextSecondary, fontSize = 11.sp)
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
                    Text("Historique (${state.history.size})", color = JarvisTextPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    TextButton(onClick = { manager.clearHistory() }) {
                        Text("Effacer", color = Color(0xFFF87171), fontSize = 12.sp)
                    }
                }
            }
            items(state.history.take(8), key = { it.id }) { rec ->
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(JarvisSurfaceDark)
                        .padding(10.dp)
                ) {
                    Text("${rec.appTitle} · ${rec.mode.label}", color = JarvisTextPrimary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(rec.explanation, color = JarvisTextSecondary, fontSize = 11.sp, maxLines = 3)
                }
            }
        }

        item { Spacer(modifier = Modifier.height(12.dp)) }
    }
}

@Composable
private fun PermissionRow(label: String, granted: Boolean) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(text = label, color = JarvisTextSecondary, fontSize = 12.sp)
        Text(
            text = if (granted) "Actif" else "Requis",
            color = if (granted) JarvisGreen else Color(0xFF94A3B8),
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium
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
