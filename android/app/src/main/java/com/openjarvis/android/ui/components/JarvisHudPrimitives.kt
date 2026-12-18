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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.BrightnessAuto
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Sensors
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material.icons.filled.Tune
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
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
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
import com.openjarvis.android.ui.theme.OpenJarvisThemeColors
import com.openjarvis.android.voice.VoiceState

/**
 * Clean flat editorial canvas backdrop matching Web `--color-bg-primary`.
 */
fun Modifier.jarvisHudBackdrop(baseColor: Color = Color.Unspecified): Modifier = composed {
    val palette = OpenJarvisThemeColors.current
    val bg = if (baseColor == Color.Unspecified) palette.bgPrimary else baseColor
    this.background(bg)
}

/**
 * Preserved API hook; editorial Web design uses flat rounded borders rather than HUD brackets.
 */
@Suppress("UNUSED_PARAMETER")
fun Modifier.hudCornerBrackets(
    color: Color = Color.Transparent,
    strokeWidth: Dp = 0.dp,
    length: Dp = 0.dp,
    inset: Dp = 0.dp
): Modifier = this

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
    onTriggerVoice: () -> Unit,
    onOpenQuickSettings: (() -> Unit)? = null
) {
    val palette = OpenJarvisThemeColors.current

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(palette.surface)
            .statusBarsPadding()
    ) {
        if (currentScreen == Screen.VoiceHud) {
            val activeStatus: Pair<String, Color>? = when (voiceState) {
                VoiceState.LISTENING_COMMAND,
                VoiceState.WAKE_WORD_DETECTED,
                VoiceState.LISTENING_FOR_WAKE_WORD -> "Écoute active" to palette.success
                VoiceState.PROCESSING -> "Réflexion" to palette.warning
                VoiceState.SPEAKING -> "Réponse vocale" to palette.accent
                VoiceState.ERROR -> "Erreur" to palette.error
                else -> null
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                // Left: Sidebar toggle + Assistant + active state + offline status
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    DrawerToggleIconButton(onClick = onOpenDrawer)

                    Text(
                        text = "Assistant",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 15.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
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
                        Icon(
                            imageVector = Icons.Default.WifiOff,
                            contentDescription = "Hors ligne",
                            tint = palette.error,
                            modifier = Modifier.size(14.dp)
                        )
                    }
                }

                // Right: Wake Word chip + Quick Settings + solid Discussion button
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (wakeWordEnabled) palette.accentSubtle else palette.bgSecondary)
                            .border(
                                width = 1.dp,
                                color = if (wakeWordEnabled) palette.accent else palette.border,
                                shape = RoundedCornerShape(8.dp)
                            )
                            .clickable(onClick = onToggleWakeWord)
                            .padding(horizontal = 9.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Sensors,
                            contentDescription = "Mot-clé vocal",
                            tint = if (wakeWordEnabled) palette.accent else palette.textSecondary,
                            modifier = Modifier.size(14.dp)
                        )
                        Text(
                            text = if (wakeWordEnabled) "Actif" else "Inactif",
                            color = if (wakeWordEnabled) palette.accent else palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontWeight = FontWeight.Medium,
                            fontSize = 12.sp
                        )
                    }

                    if (onOpenQuickSettings != null) {
                        Box(
                            modifier = Modifier
                                .size(34.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(palette.surface)
                                .border(1.dp, palette.border, RoundedCornerShape(8.dp))
                                .clickable(onClick = onOpenQuickSettings),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Default.Tune,
                                contentDescription = "Réglages rapides",
                                tint = palette.textSecondary,
                                modifier = Modifier.size(15.dp)
                            )
                        }
                    }

                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(palette.accent)
                            .clickable(onClick = onOpenChat)
                            .padding(horizontal = 11.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.ChatBubbleOutline,
                            contentDescription = "Discussion",
                            tint = palette.onAccent,
                            modifier = Modifier.size(14.dp)
                        )
                        Text(
                            text = "Discussion",
                            color = palette.onAccent,
                            fontFamily = FontFamily.SansSerif,
                            fontWeight = FontWeight.Medium,
                            fontSize = 12.sp
                        )
                    }
                }
            }
        } else if (currentScreen == Screen.Chat) {
            // ChatPage Top Bar 1:1 parity
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    DrawerToggleIconButton(onClick = onOpenDrawer)
                    Text(
                        text = "Discussion",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 15.sp,
                        maxLines = 1
                    )
                    if (chatMessageCount > 0) {
                        Text(
                            text = "· $chatMessageCount messages",
                            color = palette.textTertiary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp,
                            maxLines = 1
                        )
                    }
                }

                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(palette.accent)
                        .clickable(onClick = onBackToAssistant)
                        .padding(horizontal = 12.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.GridView,
                        contentDescription = "Assistant",
                        tint = palette.onAccent,
                        modifier = Modifier.size(14.dp)
                    )
                    Text(
                        text = "Assistant",
                        color = palette.onAccent,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Medium,
                        fontSize = 12.sp
                    )
                }
            }
        } else {
            // Subpages header parity (`Layout.tsx`: Drawer + `<- Assistant / Title` + solid `Voix` button)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .weight(1f)
                        .padding(end = 8.dp)
                ) {
                    DrawerToggleIconButton(onClick = onOpenDrawer)
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onBackToAssistant)
                            .padding(horizontal = 4.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = "Retour à l'assistant",
                            tint = palette.textSecondary,
                            modifier = Modifier.size(15.dp)
                        )
                        Text(
                            text = "Assistant",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                    Text(
                        text = "/",
                        color = palette.textTertiary,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 13.sp
                    )
                    Text(
                        text = currentScreen.title,
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 13.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(palette.accent)
                        .clickable(onClick = onTriggerVoice)
                        .padding(horizontal = 12.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Mic,
                        contentDescription = "Voix",
                        tint = palette.onAccent,
                        modifier = Modifier.size(14.dp)
                    )
                    Text(
                        text = "Voix",
                        color = palette.onAccent,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Medium,
                        fontSize = 12.sp
                    )
                }
            }
        }

        HorizontalDivider(color = palette.border, thickness = 1.dp)
    }
}

@Composable
private fun DrawerToggleIconButton(onClick: () -> Unit) {
    val palette = OpenJarvisThemeColors.current
    Box(
        modifier = Modifier
            .size(36.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(palette.surface)
            .border(1.dp, palette.border, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = Icons.Default.ViewSidebar,
            contentDescription = "Ouvrir le menu",
            tint = palette.textSecondary,
            modifier = Modifier.size(16.dp)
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
    onSelectPrompt: (String) -> Unit,
    themeMode: String = "dark",
    onCycleTheme: () -> Unit = {}
) {
    val palette = OpenJarvisThemeColors.current
    var searchQuery by remember { mutableStateOf("") }

    val navItems = remember {
        listOf(
            DrawerNavItem(Screen.VoiceHud, "Assistant", Icons.Default.ChatBubbleOutline),
            DrawerNavItem(Screen.Communications, "Messages & Appels", Icons.Default.Chat),
            DrawerNavItem(Screen.ScreenVision, "Screen Vision", Icons.Default.Tv),
            DrawerNavItem(Screen.Automations, "Routines & Tâches", Icons.Default.Bolt),
            DrawerNavItem(Screen.Memory, "Mémoire", Icons.Default.Psychology),
            DrawerNavItem(Screen.DeviceHub, "Téléphone", Icons.Default.Smartphone),
            DrawerNavItem(Screen.Settings, "Paramètres", Icons.Default.Settings)
        )
    }

    val themeIcon = when (themeMode.lowercase()) {
        "light" -> Icons.Default.LightMode
        "system" -> Icons.Default.BrightnessAuto
        else -> Icons.Default.DarkMode
    }

    val filteredHistory = remember(recentPrompts, searchQuery) {
        if (searchQuery.isBlank()) recentPrompts
        else recentPrompts.filter { it.contains(searchQuery, ignoreCase = true) }
    }

    ModalDrawerSheet(
        modifier = Modifier
            .width(272.dp)
            .fillMaxHeight(),
        drawerContainerColor = palette.sidebar,
        drawerContentColor = palette.text
    ) {
        Row(modifier = Modifier.fillMaxSize()) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .statusBarsPadding()
                    .navigationBarsPadding()
            ) {
                // Brand Header
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 10.dp),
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
                                .background(palette.accentSubtle)
                                .border(1.dp, palette.border, RoundedCornerShape(8.dp)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Default.Bolt,
                                contentDescription = null,
                                tint = palette.accent,
                                modifier = Modifier.size(16.dp)
                            )
                        }
                        Text(
                            text = "OpenJarvis",
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 14.sp,
                            maxLines = 1
                        )
                    }

                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(
                            onClick = onCycleTheme,
                            modifier = Modifier.size(32.dp)
                        ) {
                            Icon(
                                imageVector = themeIcon,
                                contentDescription = "Changer de thème",
                                tint = palette.textSecondary,
                                modifier = Modifier.size(16.dp)
                            )
                        }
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
                                tint = palette.textSecondary,
                                modifier = Modifier.size(17.dp)
                            )
                        }
                        IconButton(
                            onClick = onCloseDrawer,
                            modifier = Modifier.size(32.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Close,
                                contentDescription = "Fermer le menu",
                                tint = palette.textSecondary,
                                modifier = Modifier.size(17.dp)
                            )
                        }
                    }
                }

                HorizontalDivider(color = palette.borderSubtle, thickness = 1.dp)

                Spacer(modifier = Modifier.height(10.dp))

                // Search Box (`Rechercher...`)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(palette.bgSecondary)
                        .border(1.dp, palette.border, RoundedCornerShape(8.dp))
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Search,
                        contentDescription = null,
                        tint = palette.textTertiary,
                        modifier = Modifier.size(14.dp)
                    )
                    Box(modifier = Modifier.weight(1f)) {
                        if (searchQuery.isEmpty()) {
                            Text(
                                text = "Rechercher...",
                                color = palette.textTertiary,
                                fontSize = 12.sp,
                                fontFamily = FontFamily.SansSerif
                            )
                        }
                        BasicTextField(
                            value = searchQuery,
                            onValueChange = { searchQuery = it },
                            singleLine = true,
                            textStyle = TextStyle(
                                color = palette.text,
                                fontSize = 12.sp,
                                fontFamily = FontFamily.SansSerif
                            ),
                            cursorBrush = SolidColor(palette.accent),
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                }

                Spacer(modifier = Modifier.height(10.dp))

                Text(
                    text = "Discussions",
                    color = palette.textTertiary,
                    fontFamily = FontFamily.SansSerif,
                    fontWeight = FontWeight.Medium,
                    fontSize = 11.sp,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                )

                // Recent conversation history list
                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp),
                    contentPadding = PaddingValues(vertical = 2.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    if (filteredHistory.isEmpty()) {
                        item {
                            Text(
                                text = "Aucune conversation récente",
                                color = palette.textTertiary,
                                fontSize = 12.sp,
                                fontFamily = FontFamily.SansSerif,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 10.dp)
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
                                    tint = palette.textTertiary,
                                    modifier = Modifier.size(13.dp)
                                )
                                Text(
                                    text = itemText,
                                    color = palette.textSecondary,
                                    fontSize = 12.sp,
                                    fontFamily = FontFamily.SansSerif,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }

                HorizontalDivider(color = palette.border, thickness = 1.dp)

                // Bottom Navigation matching Sidebar.tsx exact order
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 10.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    navItems.forEach { item ->
                        val isActive = currentScreen == item.screen
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (isActive) palette.accentSubtle else Color.Transparent)
                                .clickable {
                                    onSelectScreen(item.screen)
                                    onCloseDrawer()
                                }
                                .padding(vertical = 10.dp, horizontal = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(
                                imageVector = item.icon,
                                contentDescription = item.label,
                                tint = if (isActive) palette.accent else palette.textTertiary,
                                modifier = Modifier.size(16.dp)
                            )
                            Text(
                                text = item.label,
                                color = if (isActive) palette.text else palette.textSecondary,
                                fontFamily = FontFamily.SansSerif,
                                fontWeight = if (isActive) FontWeight.Medium else FontWeight.Normal,
                                fontSize = 13.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }

            Box(
                modifier = Modifier
                    .width(1.dp)
                    .fillMaxHeight()
                    .background(palette.border)
            )
        }
    }
}
