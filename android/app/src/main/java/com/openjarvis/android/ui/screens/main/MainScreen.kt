package com.openjarvis.android.ui.screens.main

import android.Manifest
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.core.content.ContextCompat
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.MainActivity
import com.openjarvis.android.navigation.Screen
import com.openjarvis.android.permissions.PermissionManager
import com.openjarvis.android.services.VoiceAssistantForegroundService
import com.openjarvis.android.ui.components.AndroidNotificationsModal
import com.openjarvis.android.ui.components.AndroidPhoneDialerModal
import com.openjarvis.android.ui.components.JarvisSidebarDrawerContent
import com.openjarvis.android.ui.components.JarvisTopHeader
import com.openjarvis.android.ui.components.jarvisHudBackdrop
import com.openjarvis.android.ui.screens.chat.ChatMessage
import com.openjarvis.android.ui.screens.chat.ChatScreen
import com.openjarvis.android.ui.screens.memory.MemoryScreen
import com.openjarvis.android.ui.screens.settings.AutomationCenterCard
import com.openjarvis.android.ui.screens.settings.CommunicationCenterCard
import com.openjarvis.android.ui.screens.settings.DeviceControlDiagnosticsCard
import com.openjarvis.android.ui.screens.settings.SettingsScreen
import com.openjarvis.android.ui.screens.vision.ScreenVisionScreen
import com.openjarvis.android.ui.screens.voice.VoiceHudScreen
import com.openjarvis.android.ui.theme.JarvisBlack
import com.openjarvis.android.ui.theme.JarvisCyan300
import com.openjarvis.android.ui.theme.JarvisCyan400
import com.openjarvis.android.ui.theme.JarvisCyan500
import com.openjarvis.android.ui.theme.JarvisEmerald400
import com.openjarvis.android.ui.theme.JarvisOrange400
import com.openjarvis.android.ui.theme.JarvisSlate800
import com.openjarvis.android.ui.theme.JarvisSlate900
import com.openjarvis.android.ui.theme.JarvisSlate950
import com.openjarvis.android.ui.theme.JarvisTextPrimary
import com.openjarvis.android.ui.theme.JarvisTextSecondary
import kotlinx.coroutines.launch

@Composable
fun MainScreen() {
    val context = LocalContext.current
    val app = JarvisApplication.instance
    val configManager = app.configManager
    val voiceEngine = app.voiceEngine
    val coreBridge = app.coreBridge

    val config by configManager.config.collectAsState()
    val voiceState by voiceEngine.voiceState.collectAsState()

    var currentScreen by remember { mutableStateOf<Screen>(Screen.VoiceHud) }
    var notificationsModalOpen by remember { mutableStateOf(false) }
    var phoneDialerModalOpen by remember { mutableStateOf(false) }

    val drawerState = rememberDrawerState(initialValue = DrawerValue.Closed)
    val scope = rememberCoroutineScope()

    val chatMessages = remember { mutableStateListOf<ChatMessage>() }
    val recentPrompts = remember(chatMessages.size) {
        chatMessages.filter { it.sender == "USER" }
            .map { it.content }
            .distinct()
            .reversed()
            .take(12)
    }

    val isOnline = remember(currentScreen) {
        try {
            val cm = context.getSystemService(ConnectivityManager::class.java)
            val net = cm?.activeNetwork
            val caps = cm?.getNetworkCapabilities(net)
            caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
        } catch (_: Exception) {
            true
        }
    }

    val sendPrompt: (String) -> Unit = { promptText ->
        val cleanPrompt = promptText.trim()
        if (cleanPrompt.isNotEmpty()) {
            chatMessages.add(ChatMessage(sender = "USER", content = cleanPrompt))
            val jarvisMsgIndex = chatMessages.size
            var streamBuffer = ""
            coreBridge.processQuery(cleanPrompt) { delta ->
                streamBuffer += delta
                if (chatMessages.size > jarvisMsgIndex) {
                    chatMessages[jarvisMsgIndex] = chatMessages[jarvisMsgIndex].copy(content = streamBuffer)
                } else {
                    chatMessages.add(ChatMessage(sender = "JARVIS", content = streamBuffer))
                }
            }
        }
    }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            JarvisSidebarDrawerContent(
                currentScreen = currentScreen,
                recentPrompts = recentPrompts,
                onSelectScreen = { currentScreen = it },
                onNewChat = {
                    chatMessages.clear()
                    currentScreen = Screen.VoiceHud
                },
                onCloseDrawer = {
                    scope.launch { drawerState.close() }
                },
                onSelectPrompt = {
                    currentScreen = Screen.Chat
                }
            )
        }
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(JarvisBlack)
        ) {
            JarvisTopHeader(
                currentScreen = currentScreen,
                voiceState = voiceState,
                wakeWordEnabled = config.wakeWordEnabled,
                isOnline = isOnline,
                chatMessageCount = chatMessages.size,
                onOpenDrawer = {
                    scope.launch { drawerState.open() }
                },
                onToggleWakeWord = {
                    val nextEnabled = !config.wakeWordEnabled
                    if (nextEnabled) {
                        val activity = context as? MainActivity
                        val startWakeWord = {
                            configManager.updateConfig(config.copy(wakeWordEnabled = true))
                            voiceEngine.startBackgroundListening()
                            if (config.backgroundListening) {
                                VoiceAssistantForegroundService.start(context)
                            }
                        }
                        if (activity != null) {
                            activity.requestRuntimePermissions(PermissionManager.REQUIRED_CORE_PERMISSIONS) { granted ->
                                val audioOk = granted[Manifest.permission.RECORD_AUDIO] == true
                                if (audioOk) {
                                    startWakeWord()
                                } else {
                                    configManager.updateConfig(config.copy(wakeWordEnabled = false))
                                }
                            }
                        } else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                            startWakeWord()
                        }
                    } else {
                        configManager.updateConfig(config.copy(wakeWordEnabled = false))
                        voiceEngine.stopBackgroundListening()
                        VoiceAssistantForegroundService.stop(context)
                    }
                },
                onOpenChat = { currentScreen = Screen.Chat },
                onBackToAssistant = { currentScreen = Screen.VoiceHud },
                onTriggerVoice = {
                    currentScreen = Screen.VoiceHud
                    val activity = context as? MainActivity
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
            )

            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
                when (currentScreen) {
                    Screen.VoiceHud -> VoiceHudScreen(
                        onNavigate = { currentScreen = it },
                        onOpenNotificationsModal = { notificationsModalOpen = true },
                        onOpenPhoneDialerModal = { phoneDialerModalOpen = true },
                        onExecutePrompt = sendPrompt
                    )
                    Screen.Chat -> ChatScreen(
                        messages = chatMessages,
                        onSendMessage = sendPrompt,
                        onBackToAssistant = { currentScreen = Screen.VoiceHud }
                    )
                    Screen.Communications -> CommunicationsHubScreen(
                        onOpenDialer = { phoneDialerModalOpen = true },
                        onOpenNotifications = { notificationsModalOpen = true }
                    )
                    Screen.ScreenVision -> ScreenVisionScreen()
                    Screen.Automations -> AutomationsHubScreen()
                    Screen.Memory -> MemoryScreen()
                    Screen.DeviceHub -> DeviceHubScreen(
                        onOpenDialer = { phoneDialerModalOpen = true },
                        onOpenSettings = { currentScreen = Screen.Settings }
                    )
                    Screen.Settings -> SettingsScreen()
                }
            }
        }
    }

    if (notificationsModalOpen) {
        AndroidNotificationsModal(
            onDismiss = { notificationsModalOpen = false }
        )
    }

    if (phoneDialerModalOpen) {
        AndroidPhoneDialerModal(
            onDismiss = { phoneDialerModalOpen = false },
            onCallTriggered = { number ->
                sendPrompt("Appelle le numéro $number")
            }
        )
    }
}

@Composable
private fun CommunicationsHubScreen(
    onOpenDialer: () -> Unit,
    onOpenNotifications: () -> Unit
) {
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop(JarvisSlate950)
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .padding(end = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(36.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(JarvisEmerald400.copy(alpha = 0.14f))
                            .border(1.dp, JarvisEmerald400.copy(alpha = 0.35f), RoundedCornerShape(10.dp)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Default.ChatBubbleOutline, contentDescription = null, tint = JarvisEmerald400, modifier = Modifier.size(18.dp))
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Messages & Appels",
                            color = JarvisTextPrimary,
                            fontFamily = FontFamily.SansSerif,
                            fontWeight = FontWeight.Bold,
                            fontSize = 17.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "SMS, WhatsApp, notifications & appels",
                            color = JarvisTextSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(JarvisSlate900)
                            .border(1.dp, JarvisSlate800, RoundedCornerShape(8.dp))
                            .clickable(onClick = onOpenNotifications)
                            .padding(horizontal = 10.dp, vertical = 7.dp)
                    ) {
                        Text("Alertes", color = JarvisCyan300, fontSize = 12.sp, fontFamily = FontFamily.SansSerif)
                    }
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(JarvisCyan500.copy(alpha = 0.15f))
                            .border(1.dp, JarvisCyan500.copy(alpha = 0.35f), RoundedCornerShape(8.dp))
                            .clickable(onClick = onOpenDialer)
                            .padding(horizontal = 10.dp, vertical = 7.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            Icon(Icons.Default.Phone, contentDescription = null, tint = JarvisCyan300, modifier = Modifier.size(13.dp))
                            Text("Appeler", color = JarvisCyan300, fontSize = 12.sp, fontFamily = FontFamily.SansSerif)
                        }
                    }
                }
            }
        }

        item {
            CommunicationCenterCard()
        }
    }
}

@Composable
private fun AutomationsHubScreen() {
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop(JarvisSlate950)
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(JarvisOrange400.copy(alpha = 0.14f))
                        .border(1.dp, JarvisOrange400.copy(alpha = 0.35f), RoundedCornerShape(10.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Default.Bolt, contentDescription = null, tint = JarvisOrange400, modifier = Modifier.size(18.dp))
                }
                Column {
                    Text(
                        text = "Routines & Tâches",
                        color = JarvisTextPrimary,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Bold,
                        fontSize = 18.sp
                    )
                    Text(
                        text = "Rappels, minuteurs et déclencheurs intelligents",
                        color = JarvisTextSecondary,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 12.sp
                    )
                }
            }
        }

        item {
            AutomationCenterCard()
        }
    }
}

@Composable
private fun DeviceHubScreen(
    onOpenDialer: () -> Unit,
    onOpenSettings: () -> Unit
) {
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop(JarvisSlate950)
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .padding(end = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(36.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(JarvisSlate900)
                            .border(1.dp, JarvisSlate800, RoundedCornerShape(10.dp)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Default.Smartphone, contentDescription = null, tint = JarvisCyan400, modifier = Modifier.size(18.dp))
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Téléphone",
                            color = JarvisTextPrimary,
                            fontFamily = FontFamily.SansSerif,
                            fontWeight = FontWeight.Bold,
                            fontSize = 17.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "Contrôle matériel, numéroteur et diagnostics",
                            color = JarvisTextSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(JarvisCyan500.copy(alpha = 0.15f))
                            .border(1.dp, JarvisCyan500.copy(alpha = 0.35f), RoundedCornerShape(8.dp))
                            .clickable(onClick = onOpenDialer)
                            .padding(horizontal = 10.dp, vertical = 7.dp)
                    ) {
                        Text("Numéroteur", color = JarvisCyan300, fontSize = 12.sp, fontFamily = FontFamily.SansSerif)
                    }
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(JarvisSlate900)
                            .border(1.dp, JarvisSlate800, RoundedCornerShape(8.dp))
                            .clickable(onClick = onOpenSettings)
                            .padding(horizontal = 10.dp, vertical = 7.dp)
                    ) {
                        Icon(Icons.Default.Settings, contentDescription = "Paramètres", tint = JarvisTextSecondary, modifier = Modifier.size(16.dp))
                    }
                }
            }
        }

        item {
            DeviceControlDiagnosticsCard()
        }
    }
}
