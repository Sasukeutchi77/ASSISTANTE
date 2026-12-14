package com.openjarvis.android.ui.screens.chat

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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.core.events.AgentState
import com.openjarvis.android.ui.components.jarvisHudBackdrop
import com.openjarvis.android.ui.theme.JarvisCyan300
import com.openjarvis.android.ui.theme.JarvisCyan400
import com.openjarvis.android.ui.theme.JarvisCyan500
import com.openjarvis.android.ui.theme.JarvisSlate800
import com.openjarvis.android.ui.theme.JarvisSlate900
import com.openjarvis.android.ui.theme.JarvisSlate950
import com.openjarvis.android.ui.theme.JarvisTextMuted
import com.openjarvis.android.ui.theme.JarvisTextPrimary
import com.openjarvis.android.ui.theme.JarvisTextSecondary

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
    val coreBridge = JarvisApplication.instance.coreBridge
    val agentState by coreBridge.agentState.collectAsState()
    val listState = rememberLazyListState()
    var inputPrompt by remember { mutableStateOf("") }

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
                val jarvisIdx = messages.size
                var streamBuffer = ""
                coreBridge.processQuery(clean) { delta ->
                    streamBuffer += delta
                    if (messages.size > jarvisIdx) {
                        messages[jarvisIdx] = messages[jarvisIdx].copy(content = streamBuffer)
                    } else {
                        messages.add(ChatMessage(sender = "JARVIS", content = streamBuffer))
                    }
                }
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop(JarvisSlate950)
            .imePadding()
            .navigationBarsPadding(),
        verticalArrangement = Arrangement.SpaceBetween
    ) {
        if (messages.isEmpty()) {
            // Empty state matching ChatPage.tsx lines 71-88
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(horizontal = 28.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Box(
                        modifier = Modifier
                            .size(50.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .background(JarvisCyan500.copy(alpha = 0.12f))
                            .border(1.dp, JarvisCyan500.copy(alpha = 0.35f), RoundedCornerShape(16.dp)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Default.Bolt,
                            contentDescription = null,
                            tint = JarvisCyan400,
                            modifier = Modifier.size(26.dp)
                        )
                    }

                    Spacer(modifier = Modifier.height(14.dp))

                    Text(
                        text = "Nouvelle discussion",
                        color = JarvisTextPrimary,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 16.sp
                    )

                    Spacer(modifier = Modifier.height(6.dp))

                    Text(
                        text = "Posez une question, analysez un contenu ou demandez une action sur votre téléphone.",
                        color = JarvisTextSecondary,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 13.sp,
                        textAlign = TextAlign.Center,
                        lineHeight = 19.sp
                    )

                    Spacer(modifier = Modifier.height(18.dp))

                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(12.dp))
                            .background(JarvisCyan500.copy(alpha = 0.20f))
                            .border(1.dp, JarvisCyan500.copy(alpha = 0.42f), RoundedCornerShape(12.dp))
                            .clickable(onClick = onBackToAssistant)
                            .padding(horizontal = 16.dp, vertical = 10.dp)
                    ) {
                        Text(
                            text = "Retour à l'assistant",
                            color = JarvisCyan300,
                            fontFamily = FontFamily.SansSerif,
                            fontWeight = FontWeight.SemiBold,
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
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                items(messages, key = { it.id }) { msg ->
                    val isUser = msg.sender == "USER"
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start
                    ) {
                        Column(
                            modifier = Modifier
                                .widthIn(max = 310.dp)
                                .clip(RoundedCornerShape(16.dp))
                                .background(
                                    if (isUser) JarvisCyan500.copy(alpha = 0.16f)
                                    else JarvisSlate900.copy(alpha = 0.92f)
                                )
                                .border(
                                    width = 1.dp,
                                    color = if (isUser) JarvisCyan400.copy(alpha = 0.45f) else JarvisSlate800,
                                    shape = RoundedCornerShape(16.dp)
                                )
                                .padding(horizontal = 14.dp, vertical = 10.dp)
                        ) {
                            Text(
                                text = if (isUser) "VOUS" else "J.A.R.V.I.S.",
                                fontFamily = FontFamily.Monospace,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                letterSpacing = 0.8.sp,
                                color = if (isUser) JarvisCyan300 else JarvisCyan400
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = msg.content,
                                fontFamily = FontFamily.SansSerif,
                                fontSize = 14.sp,
                                lineHeight = 20.sp,
                                color = JarvisTextPrimary
                            )
                        }
                    }
                }

                if (agentState == AgentState.THINKING || agentState == AgentState.EXECUTING_TOOL) {
                    item {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(vertical = 6.dp, horizontal = 4.dp)
                        ) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(15.dp),
                                color = JarvisCyan400,
                                strokeWidth = 2.dp
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = if (agentState == AgentState.THINKING) "JARVIS raisonne..." else "Exécution de l'outil natif...",
                                color = JarvisTextSecondary,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.sp
                            )
                        }
                    }
                }
            }
        }

        // Bottom Input Bar matching ChatPage + InputArea
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(JarvisSlate900.copy(alpha = 0.94f))
        ) {
            HorizontalDivider(color = JarvisSlate800, thickness = 1.dp)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = inputPrompt,
                    onValueChange = { inputPrompt = it },
                    placeholder = {
                        Text(
                            text = "Écrire à J.A.R.V.I.S...",
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 13.sp,
                            color = JarvisTextMuted
                        )
                    },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(16.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedContainerColor = JarvisSlate950,
                        unfocusedContainerColor = JarvisSlate950,
                        focusedBorderColor = JarvisCyan400,
                        unfocusedBorderColor = JarvisSlate800,
                        focusedTextColor = JarvisTextPrimary,
                        unfocusedTextColor = JarvisTextPrimary
                    ),
                    maxLines = 4
                )
                Spacer(modifier = Modifier.width(8.dp))
                IconButton(
                    onClick = submitMessage,
                    modifier = Modifier
                        .size(46.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(JarvisCyan500)
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.Send,
                        contentDescription = "Envoyer",
                        tint = Color.White,
                        modifier = Modifier.size(19.dp)
                    )
                }
            }
        }
    }
}
