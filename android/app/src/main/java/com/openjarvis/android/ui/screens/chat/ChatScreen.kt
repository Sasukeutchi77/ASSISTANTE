package com.openjarvis.android.ui.screens.chat

import android.Manifest
import android.content.pm.PackageManager
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.MainActivity
import com.openjarvis.android.core.events.AgentState
import com.openjarvis.android.ui.components.jarvisHudBackdrop
import com.openjarvis.android.ui.theme.OpenJarvisThemeColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

data class ChatMessage(
    val id: String = java.util.UUID.randomUUID().toString(),
    val sender: String, // "USER" or "JARVIS"
    var content: String,
    val timestamp: Long = System.currentTimeMillis()
)

@Composable
fun ChatScreen(
    messages: SnapshotStateList<ChatMessage> = remember { mutableStateListOf() },
    onSendMessage: ((String) -> Unit)? = null,
    onBackToAssistant: () -> Unit = {}
) {
    val palette = OpenJarvisThemeColors.current
    val context = LocalContext.current
    val activity = context as? MainActivity
    @Suppress("DEPRECATION")
    val clipboardManager = LocalClipboardManager.current
    val scope = rememberCoroutineScope()

    val coreBridge = JarvisApplication.instance.coreBridge
    val voiceEngine = JarvisApplication.instance.voiceEngine
    val agentState by coreBridge.agentState.collectAsState()
    val listState = rememberLazyListState()
    var inputPrompt by remember { mutableStateOf("") }
    var copiedMsgId by remember { mutableStateOf<String?>(null) }
    var speakingMsgId by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) {
            listState.animateScrollToItem(messages.size - 1)
        }
    }

    val submitMessage: () -> Unit = {
        val clean = inputPrompt.trim()
        if (clean.isNotEmpty() && agentState == AgentState.IDLE) {
            inputPrompt = ""
            if (onSendMessage != null) {
                onSendMessage(clean)
            } else {
                messages.add(ChatMessage(sender = "USER", content = clean))
                val jarvisMsgId = java.util.UUID.randomUUID().toString()
                var streamBuffer = ""
                coreBridge.processQuery(
                    userPrompt = clean,
                    onStreamDelta = { delta ->
                        scope.launch {
                            streamBuffer += delta
                            val idx = messages.indexOfFirst { it.id == jarvisMsgId }
                            if (idx >= 0) {
                                messages[idx] = messages[idx].copy(content = streamBuffer)
                            } else {
                                messages.add(ChatMessage(id = jarvisMsgId, sender = "JARVIS", content = streamBuffer))
                            }
                        }
                    },
                    onStreamReset = {
                        scope.launch {
                            streamBuffer = ""
                            val idx = messages.indexOfFirst { it.id == jarvisMsgId }
                            if (idx >= 0) {
                                messages[idx] = messages[idx].copy(content = "")
                            }
                        }
                    }
                )
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop()
            .imePadding()
            .navigationBarsPadding(),
        verticalArrangement = Arrangement.SpaceBetween
    ) {
        if (messages.isEmpty()) {
            // Empty state matching Web `ChatPage.tsx`
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(horizontal = 28.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(palette.surface)
                            .border(1.dp, palette.border, RoundedCornerShape(12.dp)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Default.ChatBubbleOutline,
                            contentDescription = null,
                            tint = palette.accent,
                            modifier = Modifier.size(20.dp)
                        )
                    }

                    Spacer(modifier = Modifier.height(12.dp))

                    Text(
                        text = "Nouvelle discussion",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 16.sp
                    )

                    Spacer(modifier = Modifier.height(6.dp))

                    Text(
                        text = "Posez une question, analysez un contenu ou demandez une action sur votre téléphone.",
                        color = palette.textSecondary,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 12.sp,
                        textAlign = TextAlign.Center,
                        lineHeight = 18.sp
                    )

                    Spacer(modifier = Modifier.height(16.dp))

                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(palette.surface)
                            .border(1.dp, palette.border, RoundedCornerShape(8.dp))
                            .clickable(onClick = onBackToAssistant)
                            .padding(horizontal = 16.dp, vertical = 9.dp)
                    ) {
                        Text(
                            text = "Retour à l’assistant",
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontWeight = FontWeight.Medium,
                            fontSize = 12.sp
                        )
                    }
                }
            }
        } else {
            LazyColumn(
                state = listState,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp)
            ) {
                items(messages, key = { it.id }) { msg ->
                    val isUser = msg.sender == "USER"
                    if (isUser) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.End
                        ) {
                            Box(
                                modifier = Modifier
                                    .widthIn(max = 310.dp)
                                    .clip(
                                        RoundedCornerShape(
                                            topStart = 16.dp,
                                            topEnd = 16.dp,
                                            bottomEnd = 4.dp,
                                            bottomStart = 16.dp
                                        )
                                    )
                                    .background(palette.userBubble)
                                    .padding(horizontal = 14.dp, vertical = 10.dp)
                            ) {
                                Text(
                                    text = msg.content,
                                    fontFamily = FontFamily.SansSerif,
                                    fontSize = 14.sp,
                                    lineHeight = 20.sp,
                                    color = Color.White
                                )
                            }
                        }
                    } else {
                        // Editorial assistant prose directly on background matching `MessageBubble.tsx`
                        Column(
                            modifier = Modifier.fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Text(
                                text = msg.content,
                                fontFamily = FontFamily.SansSerif,
                                fontSize = 15.sp,
                                lineHeight = 23.sp,
                                color = palette.text
                            )

                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                val isCopied = copiedMsgId == msg.id
                                Row(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            clipboardManager.setText(AnnotatedString(msg.content))
                                            copiedMsgId = msg.id
                                            scope.launch {
                                                delay(1800)
                                                if (copiedMsgId == msg.id) copiedMsgId = null
                                            }
                                        }
                                        .padding(horizontal = 6.dp, vertical = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                                ) {
                                    Icon(
                                        imageVector = if (isCopied) Icons.Default.Check else Icons.Default.ContentCopy,
                                        contentDescription = "Copier le message",
                                        tint = if (isCopied) palette.success else palette.textTertiary,
                                        modifier = Modifier.size(13.dp)
                                    )
                                    Text(
                                        text = if (isCopied) "Copié" else "Copier",
                                        color = if (isCopied) palette.success else palette.textTertiary,
                                        fontFamily = FontFamily.SansSerif,
                                        fontSize = 11.sp
                                    )
                                }

                                val isPlaying = speakingMsgId == msg.id
                                Row(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            if (isPlaying) {
                                                voiceEngine.ttsEngine.stop()
                                                speakingMsgId = null
                                            } else {
                                                speakingMsgId = msg.id
                                                voiceEngine.ttsEngine.speak(msg.content)
                                            }
                                        }
                                        .padding(horizontal = 6.dp, vertical = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.VolumeUp,
                                        contentDescription = "Écouter la réponse",
                                        tint = if (isPlaying) palette.accent else palette.textTertiary,
                                        modifier = Modifier.size(14.dp)
                                    )
                                    Text(
                                        text = if (isPlaying) "Arrêter" else "Écouter",
                                        color = if (isPlaying) palette.accent else palette.textTertiary,
                                        fontFamily = FontFamily.SansSerif,
                                        fontSize = 11.sp
                                    )
                                }
                            }
                        }
                    }
                }

                if (agentState == AgentState.THINKING || agentState == AgentState.EXECUTING_TOOL) {
                    item {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(vertical = 4.dp)
                        ) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(14.dp),
                                color = palette.accent,
                                strokeWidth = 2.dp
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = if (agentState == AgentState.THINKING) "Rédaction en cours..." else "Exécution en cours...",
                                color = palette.textSecondary,
                                fontFamily = FontFamily.SansSerif,
                                fontSize = 12.sp
                            )
                        }
                    }
                }
            }
        }

        // Bottom Composer matching Web `InputArea.tsx`
        val hasInput = inputPrompt.isNotBlank()
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(palette.inputBg)
                    .border(1.dp, palette.inputBorder, RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Box(modifier = Modifier.weight(1f)) {
                    if (inputPrompt.isEmpty()) {
                        Text(
                            text = "Écrivez un message ou une commande...",
                            color = palette.textTertiary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 14.sp
                        )
                    }
                    BasicTextField(
                        value = inputPrompt,
                        onValueChange = { inputPrompt = it },
                        textStyle = TextStyle(
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 14.sp,
                            lineHeight = 20.sp
                        ),
                        cursorBrush = SolidColor(palette.accent),
                        maxLines = 4,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 4.dp)
                    )
                }

                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(palette.bgSecondary)
                        .clickable {
                            if (activity != null) {
                                activity.requestRuntimePermissions(arrayOf(Manifest.permission.RECORD_AUDIO)) { granted ->
                                    if (granted[Manifest.permission.RECORD_AUDIO] == true) {
                                        voiceEngine.startListeningForCommand()
                                    }
                                }
                            } else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                                voiceEngine.startListeningForCommand()
                            }
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Default.Mic,
                        contentDescription = "Dicter",
                        tint = palette.textSecondary,
                        modifier = Modifier.size(16.dp)
                    )
                }

                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (hasInput) palette.accent else palette.bgTertiary)
                        .clickable(enabled = hasInput, onClick = submitMessage),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.Send,
                        contentDescription = "Envoyer",
                        tint = if (hasInput) palette.onAccent else palette.textTertiary,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
        }
    }
}
