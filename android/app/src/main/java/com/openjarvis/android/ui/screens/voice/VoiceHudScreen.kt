package com.openjarvis.android.ui.screens.voice

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.NorthEast
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Sensors
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import android.Manifest
import android.content.pm.PackageManager
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.MainActivity
import com.openjarvis.android.core.events.AgentState
import com.openjarvis.android.navigation.Screen
import com.openjarvis.android.ui.components.JarvisHologramCanvas
import com.openjarvis.android.ui.components.hudCornerBrackets
import com.openjarvis.android.ui.components.jarvisHudBackdrop
import com.openjarvis.android.ui.theme.JarvisAmber400
import com.openjarvis.android.ui.theme.JarvisBlack
import com.openjarvis.android.ui.theme.JarvisBlue400
import com.openjarvis.android.ui.theme.JarvisCyan300
import com.openjarvis.android.ui.theme.JarvisCyan400
import com.openjarvis.android.ui.theme.JarvisCyan500
import com.openjarvis.android.ui.theme.JarvisCyan950
import com.openjarvis.android.ui.theme.JarvisEmerald400
import com.openjarvis.android.ui.theme.JarvisOrange400
import com.openjarvis.android.ui.theme.JarvisSky400
import com.openjarvis.android.ui.theme.JarvisSlate800
import com.openjarvis.android.ui.theme.JarvisSlate900
import com.openjarvis.android.ui.theme.JarvisSlate950
import com.openjarvis.android.ui.theme.JarvisTextMuted
import com.openjarvis.android.ui.theme.JarvisTextPrimary
import com.openjarvis.android.ui.theme.JarvisTextSecondary
import com.openjarvis.android.voice.VoiceState
import kotlin.math.roundToInt

private data class QuickCommandTile(
    val id: String,
    val title: String,
    val subtitle: String,
    val icon: ImageVector,
    val accentColor: Color,
    val onClick: () -> Unit
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun VoiceHudScreen(
    onNavigate: (Screen) -> Unit = {},
    onOpenNotificationsModal: () -> Unit = {},
    onOpenPhoneDialerModal: () -> Unit = {},
    onExecutePrompt: (String) -> Unit = { prompt ->
        JarvisApplication.instance.coreBridge.processQuery(prompt)
    }
) {
    val voiceEngine = JarvisApplication.instance.voiceEngine
    val voiceState by voiceEngine.voiceState.collectAsState()
    val transcript by voiceEngine.currentTranscript.collectAsState()
    val audioLevel by voiceEngine.audioLevel.collectAsState()
    val coreBridge = JarvisApplication.instance.coreBridge
    val agentState by coreBridge.agentState.collectAsState()
    val lastResponse by coreBridge.lastResponse.collectAsState()
    val config by JarvisApplication.instance.configManager.config.collectAsState()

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

    // Blinking cursor animation matching `.animate-pulse`
    val cursorTransition = rememberInfiniteTransition(label = "terminalCursor")
    val cursorAlpha by cursorTransition.animateFloat(
        initialValue = 0.2f,
        targetValue = 1.0f,
        animationSpec = infiniteRepeatable(tween(550), RepeatMode.Reverse),
        label = "cursorAlpha"
    )

    val suggestions = listOf(
        "Donne-moi le briefing du matin",
        "Quels sont mes rappels aujourd'hui ?",
        "Allume la lampe torche",
        "Recherche les actualités du jour"
    )

    val quickCommands = listOf(
        QuickCommandTile(
            id = "assistant",
            title = "Assistant vocal",
            subtitle = "Parler en direct",
            icon = Icons.Default.Mic,
            accentColor = JarvisCyan400,
            onClick = handleToggleVoice
        ),
        QuickCommandTile(
            id = "messages",
            title = "Messages & Appels",
            subtitle = "SMS, WhatsApp, appels",
            icon = Icons.Default.ChatBubbleOutline,
            accentColor = JarvisEmerald400,
            onClick = { onNavigate(Screen.Communications) }
        ),
        QuickCommandTile(
            id = "screen_vision",
            title = "Vision d'écran",
            subtitle = "Voir votre écran",
            icon = Icons.Default.Tv,
            accentColor = JarvisSky400,
            onClick = { onNavigate(Screen.ScreenVision) }
        ),
        QuickCommandTile(
            id = "notifications",
            title = "Notifications",
            subtitle = "Alertes reçues",
            icon = Icons.Default.Notifications,
            accentColor = JarvisAmber400,
            onClick = onOpenNotificationsModal
        ),
        QuickCommandTile(
            id = "automations",
            title = "Routines",
            subtitle = "Rappels et tâches",
            icon = Icons.Default.Bolt,
            accentColor = JarvisOrange400,
            onClick = { onNavigate(Screen.Automations) }
        ),
        QuickCommandTile(
            id = "device",
            title = "Téléphone",
            subtitle = "Contrôle et réglages",
            icon = Icons.Default.Smartphone,
            accentColor = Color(0xFFE2E8F0),
            onClick = { onNavigate(Screen.DeviceHub) }
        )
    )

    Column(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop(JarvisBlack)
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(horizontal = 14.dp, vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        // 1. Central 3D Particle Hologram Canvas + State Pill
        JarvisHologramCanvas(
            voiceState = effectiveState,
            audioLevel = audioLevel,
            height = 290.dp,
            onCoreClick = handleToggleVoice
        )

        Spacer(modifier = Modifier.height(10.dp))

        // 2. Voice Terminal Box (`TERMINAL VOCAL PRÊT`)
        val displayTerminalText = when {
            transcript.isNotBlank() -> transcript
            lastResponse.isNotBlank() -> lastResponse
            else -> ""
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(JarvisSlate950.copy(alpha = 0.92f))
                .border(1.dp, JarvisCyan500.copy(alpha = 0.30f), RoundedCornerShape(16.dp))
                .hudCornerBrackets(JarvisCyan400.copy(alpha = 0.78f))
                .padding(horizontal = 16.dp, vertical = 12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .padding(end = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Sensors,
                        contentDescription = null,
                        tint = when {
                            isListening -> JarvisEmerald400
                            isSpeaking -> JarvisBlue400
                            isThinking -> JarvisAmber400
                            else -> JarvisCyan400
                        },
                        modifier = Modifier.size(14.dp)
                    )
                    Text(
                        text = when {
                            isListening -> "ÉCOUTE EN DIRECT"
                            isThinking -> "RÉFLEXION EN COURS"
                            isSpeaking -> "LECTURE VOCALE"
                            else -> "PRÊT À ÉCOUTER"
                        },
                        color = JarvisCyan400,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 10.sp,
                        letterSpacing = 1.2.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                if (audioLevel > 5f) {
                    Text(
                        text = "MICRO : ${audioLevel.roundToInt()}%",
                        color = JarvisEmerald400,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 10.sp
                    )
                }
            }

            Spacer(modifier = Modifier.height(6.dp))
            HorizontalDivider(color = JarvisSlate800.copy(alpha = 0.85f), thickness = 1.dp)
            Spacer(modifier = Modifier.height(8.dp))

            if (displayTerminalText.isNotBlank()) {
                Text(
                    text = buildAnnotatedString {
                        withStyle(SpanStyle(color = JarvisCyan500, fontWeight = FontWeight.Bold)) {
                            append("> ")
                        }
                        append(displayTerminalText)
                        withStyle(SpanStyle(color = JarvisCyan400.copy(alpha = cursorAlpha))) {
                            append(" ▌")
                        }
                    },
                    color = Color(0xFFA5F3FC),
                    fontFamily = FontFamily.Monospace,
                    fontSize = 12.sp,
                    lineHeight = 18.sp
                )
            } else {
                Text(
                    text = "Dites \"${config.wakeWordPhrase}\" ou touchez le bouton ci-dessous pour parler...",
                    color = JarvisTextMuted,
                    fontFamily = FontFamily.Monospace,
                    fontStyle = FontStyle.Italic,
                    fontSize = 12.sp,
                    lineHeight = 17.sp
                )
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        // 3. Futuristic Main CTA Button (`PARLEZ À JARVIS`)
        val ctaGradient = when {
            isListening -> Brush.horizontalGradient(
                listOf(Color(0xFF022C22), JarvisCyan950, JarvisSlate950)
            )
            isSpeaking -> Brush.horizontalGradient(
                listOf(Color(0xFF172554), Color(0xFF1E1B4B), JarvisSlate950)
            )
            else -> Brush.horizontalGradient(
                listOf(JarvisCyan950.copy(alpha = 0.92f), JarvisSlate900, JarvisSlate950)
            )
        }
        val ctaBorderColor = when {
            isListening -> JarvisEmerald400
            isSpeaking -> JarvisBlue400
            else -> JarvisCyan500.copy(alpha = 0.55f)
        }
        val ctaIconTint = when {
            isListening -> JarvisEmerald400
            isSpeaking -> JarvisBlue400
            else -> JarvisCyan400
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(ctaGradient)
                .border(2.dp, ctaBorderColor, RoundedCornerShape(16.dp))
                .hudCornerBrackets(
                    color = JarvisCyan400.copy(alpha = 0.72f),
                    strokeWidth = 2.dp,
                    length = 9.dp,
                    inset = 5.dp
                )
                .clickable(onClick = handleToggleVoice)
                .padding(horizontal = 18.dp, vertical = 14.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(ctaIconTint.copy(alpha = 0.18f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = if (isSpeaking) Icons.Default.VolumeUp else Icons.Default.Mic,
                            contentDescription = "Activer la voix",
                            tint = ctaIconTint,
                            modifier = Modifier.size(21.dp)
                        )
                    }

                    Column {
                        Text(
                            text = when {
                                isListening -> "JE VOUS ÉCOUTE..."
                                isSpeaking -> "INTERROMPRE LA PAROLE"
                                else -> "PARLER À L'ASSISTANT"
                            },
                            color = Color(0xFFA5F3FC),
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp,
                            letterSpacing = 1.sp
                        )
                        Spacer(modifier = Modifier.height(2.dp))
                        Text(
                            text = when {
                                isListening -> "Appuyez pour arrêter l'écoute"
                                else -> "Ou dites simplement « ${config.wakeWordPhrase} »"
                            },
                            color = JarvisCyan400.copy(alpha = 0.80f),
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp
                        )
                    }
                }

                Spacer(modifier = Modifier.width(8.dp))

                Icon(
                    imageVector = Icons.Default.AutoAwesome,
                    contentDescription = null,
                    tint = JarvisCyan400,
                    modifier = Modifier
                        .size(18.dp)
                        .alpha(if (isThinking || isListening) cursorAlpha else 1f)
                )
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        // 4. Vocal Suggestion Chips
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            suggestions.forEach { promptText ->
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(JarvisSlate900.copy(alpha = 0.85f))
                        .border(1.dp, JarvisSlate800, RoundedCornerShape(8.dp))
                        .clickable { onExecutePrompt(promptText) }
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                ) {
                    Text(
                        text = promptText,
                        color = JarvisTextSecondary,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(18.dp))

        // 5. 6 Essential Quick Command Cards Grid (`JarvisQuickCommandsGrid` 1:1)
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

        Spacer(modifier = Modifier.height(14.dp))
    }
}

@Composable
private fun QuickCommandCard(
    item: QuickCommandTile,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(JarvisSlate950.copy(alpha = 0.88f))
            .border(1.dp, JarvisSlate800.copy(alpha = 0.92f), RoundedCornerShape(12.dp))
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
                    .size(30.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(JarvisSlate900)
                    .border(1.dp, JarvisSlate800, RoundedCornerShape(8.dp)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = item.icon,
                    contentDescription = item.title,
                    tint = item.accentColor,
                    modifier = Modifier.size(16.dp)
                )
            }

            Icon(
                imageVector = Icons.Default.NorthEast,
                contentDescription = null,
                tint = Color(0xFF475569),
                modifier = Modifier.size(14.dp)
            )
        }

        Spacer(modifier = Modifier.height(10.dp))

        Text(
            text = item.title,
            color = JarvisTextPrimary,
            fontFamily = FontFamily.SansSerif,
            fontWeight = FontWeight.SemiBold,
            fontSize = 13.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = item.subtitle,
            color = JarvisTextSecondary,
            fontFamily = FontFamily.SansSerif,
            fontSize = 11.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}
