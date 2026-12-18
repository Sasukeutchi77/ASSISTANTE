package com.openjarvis.android.ui.screens.voice

import android.Manifest
import android.content.pm.PackageManager
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.NorthEast
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.MainActivity
import com.openjarvis.android.core.events.AgentState
import com.openjarvis.android.hologram.HologramQuality
import com.openjarvis.android.navigation.Screen
import com.openjarvis.android.ui.components.JarvisHologramCanvas
import com.openjarvis.android.ui.components.jarvisHudBackdrop
import com.openjarvis.android.ui.theme.OpenJarvisThemeColors
import com.openjarvis.android.voice.VoiceState
import kotlin.math.roundToInt

private data class QuickCommandTile(
    val id: String,
    val title: String,
    val subtitle: String,
    val icon: ImageVector,
    val onClick: () -> Unit
)

@Composable
fun VoiceHudScreen(
    onNavigate: (Screen) -> Unit = {},
    onOpenNotificationsModal: () -> Unit = {},
    onOpenPhoneDialerModal: () -> Unit = {},
    onExecutePrompt: (String) -> Unit = { prompt ->
        JarvisApplication.instance.coreBridge.processQuery(prompt)
    }
) {
    val palette = OpenJarvisThemeColors.current
    val voiceEngine = JarvisApplication.instance.voiceEngine
    val voiceState by voiceEngine.voiceState.collectAsState()
    val transcript by voiceEngine.currentTranscript.collectAsState()
    val audioLevel by voiceEngine.audioLevel.collectAsState()
    val coreBridge = JarvisApplication.instance.coreBridge
    val agentState by coreBridge.agentState.collectAsState()
    val lastResponse by coreBridge.lastResponse.collectAsState()
    val config by JarvisApplication.instance.configManager.config.collectAsState()

    val ecoMode = config.hologramQuality == HologramQuality.LOW.name

    val effectiveState = when {
        voiceState == VoiceState.LISTENING_COMMAND ||
            voiceState == VoiceState.WAKE_WORD_DETECTED ||
            voiceState == VoiceState.PROCESSING ||
            voiceState == VoiceState.SPEAKING ||
            voiceState == VoiceState.ERROR -> voiceState
        agentState == AgentState.THINKING || agentState == AgentState.EXECUTING_TOOL -> VoiceState.PROCESSING
        agentState == AgentState.SPEAKING -> VoiceState.SPEAKING
        agentState == AgentState.LISTENING -> VoiceState.LISTENING_COMMAND
        agentState == AgentState.ERROR -> VoiceState.ERROR
        else -> voiceState
    }

    val isListening = effectiveState == VoiceState.LISTENING_COMMAND || effectiveState == VoiceState.WAKE_WORD_DETECTED
    val isSpeaking = effectiveState == VoiceState.SPEAKING
    val isThinking = effectiveState == VoiceState.PROCESSING

    val context = LocalContext.current
    val activity = context as? MainActivity

    val handleToggleVoice: () -> Unit = {
        when (effectiveState) {
            VoiceState.IDLE,
            VoiceState.LISTENING_FOR_WAKE_WORD,
            VoiceState.STOPPED,
            VoiceState.PAUSED,
            VoiceState.ERROR -> {
                if (activity != null) {
                    activity.requestRuntimePermissions(arrayOf(Manifest.permission.RECORD_AUDIO)) { granted ->
                        if (granted[Manifest.permission.RECORD_AUDIO] == true) {
                            voiceEngine.startListeningForCommand()
                        }
                    }
                } else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    voiceEngine.startListeningForCommand()
                }
            }
            VoiceState.LISTENING_COMMAND, VoiceState.WAKE_WORD_DETECTED -> {
                voiceEngine.speechProvider.stopListening()
            }
            VoiceState.PROCESSING, VoiceState.SPEAKING -> {
                voiceEngine.cancelCurrentInteraction("Interruption manuelle utilisateur")
            }
        }
    }

    val suggestions = listOf(
        "Briefing du matin",
        "Mes rappels du jour",
        "Allume la lampe torche",
        "Actualités IA"
    )

    val quickCommands = listOf(
        QuickCommandTile(
            id = "assistant",
            title = "Assistant vocal",
            subtitle = "Mode plein écran mains libres",
            icon = Icons.Default.Mic,
            onClick = handleToggleVoice
        ),
        QuickCommandTile(
            id = "messages",
            title = "Messages & Appels",
            subtitle = "SMS, WhatsApp et appels",
            icon = Icons.Default.ChatBubbleOutline,
            onClick = { onNavigate(Screen.Communications) }
        ),
        QuickCommandTile(
            id = "screen_vision",
            title = "Screen Vision",
            subtitle = "Analyser l’écran en direct",
            icon = Icons.Default.Tv,
            onClick = { onNavigate(Screen.ScreenVision) }
        ),
        QuickCommandTile(
            id = "notifications",
            title = "Notifications",
            subtitle = "Alertes et résumés vocaux",
            icon = Icons.Default.Notifications,
            onClick = onOpenNotificationsModal
        ),
        QuickCommandTile(
            id = "automations",
            title = "Routines",
            subtitle = "Rappels et règles automatiques",
            icon = Icons.Default.Bolt,
            onClick = { onNavigate(Screen.Automations) }
        ),
        QuickCommandTile(
            id = "device",
            title = "Téléphone",
            subtitle = "Contrôle et réglages Android",
            icon = Icons.Default.Smartphone,
            onClick = { onNavigate(Screen.DeviceHub) }
        )
    )

    Column(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp)
    ) {
        // Workspace Intro matching JarvisFuturisticHUD.tsx
        Column(modifier = Modifier.fillMaxWidth()) {
            Text(
                text = "Centre de commande",
                color = palette.text,
                fontFamily = FontFamily.SansSerif,
                fontWeight = FontWeight.SemiBold,
                fontSize = 20.sp
            )
            Spacer(modifier = Modifier.height(2.dp))
            Text(
                text = "Contrôle vocal, assistance intelligente et actions système Android",
                color = palette.textSecondary,
                fontFamily = FontFamily.SansSerif,
                fontSize = 13.sp
            )
        }

        // 1. Primary Hologram Viewport Card (always dark `#090D14` container + palette.border)
        JarvisHologramCanvas(
            voiceState = effectiveState,
            audioLevel = audioLevel,
            height = 240.dp,
            ecoMode = ecoMode,
            onCoreClick = handleToggleVoice
        )

        // 2. Voice Control Card matching JarvisFuturisticHUD.tsx + JarvisVoiceButton.tsx
        val displayTranscriptText = when {
            transcript.isNotBlank() -> transcript
            lastResponse.isNotBlank() -> lastResponse
            else -> ""
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(palette.surface)
                .border(1.dp, palette.border, RoundedCornerShape(16.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            // Live Transcription Surface subcard
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(palette.bgSecondary)
                    .border(1.dp, palette.borderSubtle, RoundedCornerShape(12.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = when {
                            isListening -> "Écoute en cours"
                            isSpeaking -> "Réponse vocale"
                            isThinking -> "Traitement"
                            else -> "Commande vocale"
                        },
                        color = palette.textSecondary,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Medium,
                        fontSize = 11.sp
                    )

                    if (audioLevel > 4f) {
                        Text(
                            text = "${audioLevel.roundToInt()}%",
                            color = palette.accent,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp
                        )
                    }
                }

                if (displayTranscriptText.isNotBlank()) {
                    Text(
                        text = displayTranscriptText,
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 14.sp,
                        lineHeight = 21.sp
                    )
                } else {
                    Text(
                        text = "Dites « ${config.wakeWordPhrase} » ou appuyez sur Parler pour dicter une demande.",
                        color = palette.textTertiary,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 12.sp,
                        lineHeight = 18.sp
                    )
                }
            }

            // Primary Voice CTA Button
            val ctaBg = when {
                isListening -> palette.success
                isSpeaking -> palette.bgTertiary
                else -> palette.accent
            }
            val ctaFg = if (isSpeaking) palette.text else palette.onAccent

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(ctaBg)
                    .then(
                        if (isSpeaking) Modifier.border(1.dp, palette.border, RoundedCornerShape(12.dp))
                        else Modifier
                    )
                    .clickable(onClick = handleToggleVoice)
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Box(
                        modifier = Modifier
                            .size(36.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (isSpeaking) palette.surface else Color.White.copy(alpha = 0.16f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = if (isSpeaking) Icons.Default.VolumeUp else Icons.Default.Mic,
                            contentDescription = "Activer la voix",
                            tint = ctaFg,
                            modifier = Modifier.size(18.dp)
                        )
                    }

                    Column {
                        Text(
                            text = when {
                                isListening -> "Écoute active — appuyer pour arrêter"
                                isSpeaking -> "Interrompre la lecture"
                                else -> "Parler à OpenJarvis"
                            },
                            color = ctaFg,
                            fontFamily = FontFamily.SansSerif,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 14.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = if (isListening) "Capture audio en direct" else "Assistant intelligent et actions locales Android",
                            color = ctaFg.copy(alpha = 0.85f),
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 11.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                Icon(
                    imageVector = Icons.AutoMirrored.Filled.ArrowForward,
                    contentDescription = null,
                    tint = ctaFg.copy(alpha = 0.85f),
                    modifier = Modifier.size(16.dp)
                )
            }

            // Quick Prompt Suggestions (2x2 clean subcards)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Suggestions rapides",
                    color = palette.textTertiary,
                    fontFamily = FontFamily.SansSerif,
                    fontWeight = FontWeight.Medium,
                    fontSize = 11.sp
                )
                suggestions.chunked(2).forEach { rowSuggestions ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        rowSuggestions.forEach { promptText ->
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(palette.bgSecondary)
                                    .border(1.dp, palette.borderSubtle, RoundedCornerShape(8.dp))
                                    .clickable { onExecutePrompt(promptText) }
                                    .padding(horizontal = 12.dp, vertical = 9.dp)
                            ) {
                                Text(
                                    text = promptText,
                                    color = palette.textSecondary,
                                    fontFamily = FontFamily.SansSerif,
                                    fontSize = 12.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }
        }

        // 3. Quick Actions Matrix matching JarvisQuickCommandsGrid.tsx
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                text = "ACCÈS RAPIDES",
                color = palette.textTertiary,
                fontFamily = FontFamily.SansSerif,
                fontWeight = FontWeight.SemiBold,
                fontSize = 11.sp,
                letterSpacing = 0.8.sp
            )

            BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                val columns = if (maxWidth >= 560.dp) 3 else 2
                val rows = quickCommands.chunked(columns)

                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    rows.forEach { rowItems ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            rowItems.forEach { item ->
                                QuickCommandCard(
                                    item = item,
                                    modifier = Modifier.weight(1f)
                                )
                            }
                            if (rowItems.size < columns) {
                                repeat(columns - rowItems.size) {
                                    Spacer(modifier = Modifier.weight(1f))
                                }
                            }
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(6.dp))
    }
}

@Composable
private fun QuickCommandCard(
    item: QuickCommandTile,
    modifier: Modifier = Modifier
) {
    val palette = OpenJarvisThemeColors.current

    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(palette.surface)
            .border(1.dp, palette.border, RoundedCornerShape(12.dp))
            .clickable(onClick = item.onClick)
            .padding(14.dp),
        verticalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(32.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(palette.bgSecondary),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = item.icon,
                    contentDescription = item.title,
                    tint = palette.accent,
                    modifier = Modifier.size(16.dp)
                )
            }

            Icon(
                imageVector = Icons.Default.NorthEast,
                contentDescription = null,
                tint = palette.textTertiary,
                modifier = Modifier.size(14.dp)
            )
        }

        Spacer(modifier = Modifier.height(12.dp))

        Text(
            text = item.title,
            color = palette.text,
            fontFamily = FontFamily.SansSerif,
            fontWeight = FontWeight.SemiBold,
            fontSize = 13.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = item.subtitle,
            color = palette.textSecondary,
            fontFamily = FontFamily.SansSerif,
            fontSize = 11.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}
