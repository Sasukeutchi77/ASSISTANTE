package com.openjarvis.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Sensors
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material.icons.filled.ViewSidebar
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openjarvis.android.navigation.Screen
import com.openjarvis.android.ui.theme.JarvisAmber400
import com.openjarvis.android.ui.theme.JarvisBlack
import com.openjarvis.android.ui.theme.JarvisCyan300
import com.openjarvis.android.ui.theme.JarvisCyan400
import com.openjarvis.android.ui.theme.JarvisCyan500
import com.openjarvis.android.ui.theme.JarvisEmerald400
import com.openjarvis.android.ui.theme.JarvisRose400
import com.openjarvis.android.ui.theme.JarvisSidebarBg
import com.openjarvis.android.ui.theme.JarvisSlate700
import com.openjarvis.android.ui.theme.JarvisSlate800
import com.openjarvis.android.ui.theme.JarvisSlate900
import com.openjarvis.android.ui.theme.JarvisSlate950
import com.openjarvis.android.ui.theme.JarvisTextMuted
import com.openjarvis.android.ui.theme.JarvisTextPrimary
import com.openjarvis.android.ui.theme.JarvisTextSecondary
import com.openjarvis.android.voice.VoiceState

/**
 * Matches `.jarvis-grid-bg` + radial cyan ambient glow from the Web Preview.
 */
fun Modifier.jarvisHudBackdrop(baseColor: Color = JarvisBlack): Modifier = this
    .background(baseColor)
    .drawBehind {
        val gridSpacing = 32.dp.toPx()
        val lineColor = JarvisCyan500.copy(alpha = 0.045f)
        var x = 0f
        while (x < size.width) {
            drawLine(
                color = lineColor,
                start = Offset(x, 0f),
                end = Offset(x, size.height),
                strokeWidth = 1f
            )
            x += gridSpacing
        }
        var y = 0f
        while (y < size.height) {
            drawLine(
                color = lineColor,
                start = Offset(0f, y),
                end = Offset(size.width, y),
                strokeWidth = 1f
            )
            y += gridSpacing
        }

        // Subtle central radial cyan aura matching Web Preview `bg-cyan-500/5 blur-3xl`
        val glowCenter = Offset(size.width * 0.5f, size.height * 0.30f)
        val glowRadius = size.width.coerceAtLeast(360f) * 0.65f
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(
                    JarvisCyan500.copy(alpha = 0.09f),
                    JarvisCyan500.copy(alpha = 0.03f),
                    Color.Transparent
                ),
                center = glowCenter,
                radius = glowRadius
            ),
            radius = glowRadius,
            center = glowCenter
        )
    }

/**
 * Draws the top-left & bottom-right technical HUD brackets (`.hud-corner-bracket` in CSS).
 */
fun Modifier.hudCornerBrackets(
    color: Color = JarvisCyan400.copy(alpha = 0.75f),
    strokeWidth: Dp = 2.dp,
    length: Dp = 9.dp,
    inset: Dp = 1.dp
): Modifier = this.drawBehind {
    val stroke = strokeWidth.toPx()
    val len = length.toPx()
    val pad = inset.toPx()

    // Top-left L bracket
    drawLine(color, Offset(pad, pad), Offset(pad + len, pad), strokeWidth = stroke)
    drawLine(color, Offset(pad, pad), Offset(pad, pad + len), strokeWidth = stroke)

    // Bottom-right L bracket
    val rx = size.width - pad
    val by = size.height - pad
    drawLine(color, Offset(rx - len, by), Offset(rx, by), strokeWidth = stroke)
    drawLine(color, Offset(rx, by - len), Offset(rx, by), strokeWidth = stroke)
}

/**
 * Top bar matching `JarvisHeaderHUD.tsx` on Home HUD and `Layout.tsx` / `ChatPage.tsx` on subpages.
 */
@Composable
fun JarvisTopHeader(
    currentScreen: Screen,
    voiceState: VoiceState,
    wakeWordEnabled: Boolean,
    isOnline: Boolean,
    chatMessageCount: Int,
    onOpenDrawer: () -> Unit,
    onToggleWakeWord: () -> Unit,
    onOpenChat: () -> Unit,
    onBackToAssistant: () -> Unit,
    onTriggerVoice: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(JarvisSlate950.copy(alpha = 0.92f))
            .statusBarsPadding()
    ) {
        if (currentScreen == Screen.VoiceHud) {
            val activeStatus: Pair<String, Color>? = when (voiceState) {
                VoiceState.LISTENING_COMMAND,
                VoiceState.WAKE_WORD_DETECTED,
                VoiceState.LISTENING_FOR_WAKE_WORD -> "Écoute" to JarvisEmerald400
                VoiceState.PROCESSING -> "Réflexion" to JarvisAmber400
                VoiceState.SPEAKING -> "Parole" to JarvisCyan400
                VoiceState.ERROR -> "Erreur" to JarvisRose400
                else -> null
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                // Left: Sidebar toggle + J.A.R.V.I.S. + active status
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    DrawerToggleIconButton(onClick = onOpenDrawer)

                    Text(
                        text = "J.A.R.V.I.S.",
                        color = JarvisCyan400,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Bold,
                        fontSize = 17.sp,
                        letterSpacing = 0.8.sp,
                        maxLines = 1
                    )

                    if (activeStatus != null) {
                        Text(
                            text = "· ${activeStatus.first}",
                            color = activeStatus.second,
                            fontFamily = FontFamily.SansSerif,
                            fontWeight = FontWeight.Medium,
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }

                    if (!isOnline) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(3.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.WifiOff,
                                contentDescription = "Hors-ligne",
                                tint = JarvisRose400,
                                modifier = Modifier.size(13.dp)
                            )
                        }
                    }
                }

                // Right: Wake Word chip + Discussion pill button
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    // Mot-clé On/Off pill
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (wakeWordEnabled) JarvisCyan500.copy(alpha = 0.12f) else JarvisSlate900)
                            .border(
                                width = 1.dp,
                                color = if (wakeWordEnabled) JarvisCyan500.copy(alpha = 0.35f) else JarvisSlate800,
                                shape = RoundedCornerShape(8.dp)
                            )
                            .clickable(onClick = onToggleWakeWord)
                            .padding(horizontal = 10.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Sensors,
                            contentDescription = "Mot-clé vocal",
                            tint = if (wakeWordEnabled) JarvisCyan300 else JarvisTextSecondary,
                            modifier = Modifier.size(14.dp)
                        )
                        Text(
                            text = if (wakeWordEnabled) "On" else "Off",
                            color = if (wakeWordEnabled) JarvisCyan300 else JarvisTextSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontWeight = FontWeight.Medium,
                            fontSize = 12.sp
                        )
                    }

                    // Discussion pill button
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(JarvisCyan500.copy(alpha = 0.15f))
                            .border(1.dp, JarvisCyan500.copy(alpha = 0.35f), RoundedCornerShape(8.dp))
                            .clickable(onClick = onOpenChat)
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.ChatBubbleOutline,
                            contentDescription = "Discussion",
                            tint = JarvisCyan300,
                            modifier = Modifier.size(14.dp)
                        )
                        Text(
                            text = "Discussion",
                            color = JarvisCyan300,
                            fontFamily = FontFamily.SansSerif,
                            fontWeight = FontWeight.Medium,
                            fontSize = 12.sp
                        )
                    }
                }
            }
        } else if (currentScreen == Screen.Chat) {
            // ChatPage Top Bar parity
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(JarvisSlate900.copy(alpha = 0.92f))
                    .padding(horizontal = 12.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    DrawerToggleIconButton(onClick = onOpenDrawer)
                    Text(
                        text = "Discussion",
                        color = JarvisTextPrimary,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 14.sp
                    )
                    if (chatMessageCount > 0) {
                        Text(
                            text = "· $chatMessageCount messages",
                            color = JarvisTextMuted,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp
                        )
                    }
                }

                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(JarvisCyan500.copy(alpha = 0.15f))
                        .border(1.dp, JarvisCyan500.copy(alpha = 0.35f), RoundedCornerShape(8.dp))
                        .clickable(onClick = onBackToAssistant)
                        .padding(horizontal = 12.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.GridView,
                        contentDescription = "Assistant",
                        tint = JarvisCyan300,
                        modifier = Modifier.size(14.dp)
                    )
                    Text(
                        text = "Assistant",
                        color = JarvisCyan300,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Medium,
                        fontSize = 12.sp
                    )
                }
            }
        } else {
            // Subpages header parity (`Layout.tsx`: `<- Assistant` on left + `Voix` cyan button on right)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    DrawerToggleIconButton(onClick = onOpenDrawer)
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onBackToAssistant)
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = "Retour à l'assistant",
                            tint = JarvisTextSecondary,
                            modifier = Modifier.size(15.dp)
                        )
                        Text(
                            text = "Assistant",
                            color = JarvisTextSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }

                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(JarvisCyan500)
                        .clickable(onClick = onTriggerVoice)
                        .padding(horizontal = 12.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Mic,
                        contentDescription = "Voix",
                        tint = Color.White,
                        modifier = Modifier.size(14.dp)
                    )
                    Text(
                        text = "Voix",
                        color = Color.White,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 12.sp
                    )
                }
            }
        }

        HorizontalDivider(color = JarvisSlate800.copy(alpha = 0.85f), thickness = 1.dp)
    }
}

@Composable
private fun DrawerToggleIconButton(onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .size(34.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(JarvisSlate900)
            .border(1.dp, JarvisSlate800.copy(alpha = 0.9f), RoundedCornerShape(8.dp))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = Icons.Default.ViewSidebar,
            contentDescription = "Ouvrir le menu",
            tint = JarvisTextSecondary,
            modifier = Modifier.size(17.dp)
        )
    }
}

private data class DrawerNavItem(
    val screen: Screen,
    val label: String,
    val icon: ImageVector
)

/**
 * Sidebar drawer matching `src/components/Sidebar/Sidebar.tsx`.
 */
@Composable
fun JarvisSidebarDrawerContent(
    currentScreen: Screen,
    recentPrompts: List<String>,
    onSelectScreen: (Screen) -> Unit,
    onNewChat: () -> Unit,
    onCloseDrawer: () -> Unit,
    onSelectPrompt: (String) -> Unit
) {
    var searchQuery by remember { mutableStateOf("") }

    val navItems = remember {
        listOf(
            DrawerNavItem(Screen.VoiceHud, "Assistant", Icons.Default.Chat),
            DrawerNavItem(Screen.Communications, "Messages & Appels", Icons.Default.ChatBubbleOutline),
            DrawerNavItem(Screen.ScreenVision, "Screen Vision", Icons.Default.Tv),
            DrawerNavItem(Screen.Automations, "Routines & Tâches", Icons.Default.Bolt),
            DrawerNavItem(Screen.Memory, "Mémoire", Icons.Default.Psychology),
            DrawerNavItem(Screen.DeviceHub, "Téléphone", Icons.Default.Smartphone),
            DrawerNavItem(Screen.Settings, "Paramètres", Icons.Default.Settings)
        )
    }

    val filteredHistory = remember(recentPrompts, searchQuery) {
        if (searchQuery.isBlank()) recentPrompts
        else recentPrompts.filter { it.contains(searchQuery, ignoreCase = true) }
    }

    ModalDrawerSheet(
        modifier = Modifier
            .width(276.dp)
            .fillMaxHeight(),
        drawerContainerColor = JarvisSidebarBg,
        drawerContentColor = JarvisTextPrimary
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .padding(bottom = 12.dp)
        ) {
            // Drawer Header
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    modifier = Modifier.clickable {
                        onSelectScreen(Screen.VoiceHud)
                        onCloseDrawer()
                    },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(9.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(28.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(
                                Brush.linearGradient(
                                    listOf(JarvisCyan500.copy(alpha = 0.35f), JarvisSlate900)
                                )
                            )
                            .border(1.dp, JarvisCyan500.copy(alpha = 0.45f), RoundedCornerShape(8.dp)),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = "J",
                            color = JarvisCyan300,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp
                        )
                    }
                    Text(
                        text = "OpenJarvis",
                        color = JarvisTextPrimary,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp
                    )
                }

                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(
                        onClick = {
                            onNewChat()
                            onCloseDrawer()
                        },
                        modifier = Modifier.size(32.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Add,
                            contentDescription = "Nouvelle discussion",
                            tint = JarvisTextSecondary,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    IconButton(
                        onClick = onCloseDrawer,
                        modifier = Modifier.size(32.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = "Fermer le menu",
                            tint = JarvisTextSecondary,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            }

            // Search Box (`Rechercher...`)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(JarvisSlate900)
                    .border(1.dp, JarvisSlate800, RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.Search,
                    contentDescription = null,
                    tint = JarvisTextMuted,
                    modifier = Modifier.size(15.dp)
                )
                Box(modifier = Modifier.weight(1f)) {
                    if (searchQuery.isEmpty()) {
                        Text(
                            text = "Rechercher...",
                            color = JarvisTextMuted,
                            fontSize = 13.sp,
                            fontFamily = FontFamily.SansSerif
                        )
                    }
                    BasicTextField(
                        value = searchQuery,
                        onValueChange = { searchQuery = it },
                        singleLine = true,
                        textStyle = TextStyle(
                            color = JarvisTextPrimary,
                            fontSize = 13.sp,
                            fontFamily = FontFamily.SansSerif
                        ),
                        cursorBrush = SolidColor(JarvisCyan400),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }

            Spacer(modifier = Modifier.height(10.dp))

            // Recent conversation history list
            LazyColumn(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp),
                contentPadding = PaddingValues(vertical = 4.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                if (filteredHistory.isEmpty()) {
                    item {
                        Text(
                            text = "Aucune conversation récente",
                            color = JarvisTextMuted,
                            fontSize = 12.sp,
                            fontFamily = FontFamily.SansSerif,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 12.dp)
                        )
                    }
                } else {
                    items(filteredHistory) { itemText ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable {
                                    onSelectPrompt(itemText)
                                    onCloseDrawer()
                                }
                                .padding(horizontal = 10.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.ChatBubbleOutline,
                                contentDescription = null,
                                tint = JarvisTextMuted,
                                modifier = Modifier.size(14.dp)
                            )
                            Text(
                                text = itemText,
                                color = JarvisTextSecondary,
                                fontSize = 12.sp,
                                fontFamily = FontFamily.SansSerif,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }

            HorizontalDivider(color = JarvisSlate800.copy(alpha = 0.85f), thickness = 1.dp)

            Spacer(modifier = Modifier.height(8.dp))

            // Navigation items matching Sidebar.tsx exact order
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                navItems.forEach { item ->
                    val isActive = currentScreen == item.screen
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (isActive) JarvisCyan500.copy(alpha = 0.14f) else Color.Transparent)
                            .clickable {
                                onSelectScreen(item.screen)
                                onCloseDrawer()
                            }
                            .padding(vertical = 9.dp, horizontal = 10.dp)
                    ) {
                        if (isActive) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.CenterStart)
                                    .width(2.dp)
                                    .height(18.dp)
                                    .clip(CircleShape)
                                    .background(JarvisCyan400)
                            )
                        }
                        Row(
                            modifier = Modifier.padding(start = if (isActive) 8.dp else 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Icon(
                                imageVector = item.icon,
                                contentDescription = item.label,
                                tint = if (isActive) JarvisCyan400 else JarvisTextSecondary,
                                modifier = Modifier.size(17.dp)
                            )
                            Text(
                                text = item.label,
                                color = if (isActive) JarvisTextPrimary else JarvisTextSecondary,
                                fontFamily = FontFamily.SansSerif,
                                fontWeight = if (isActive) FontWeight.SemiBold else FontWeight.Normal,
                                fontSize = 13.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }
        }
    }
}
