package com.openjarvis.android.ui.screens.settings

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BrightnessAuto
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.MainActivity
import com.openjarvis.android.config.ExecutionMode
import com.openjarvis.android.hologram.HologramQuality
import com.openjarvis.android.hologram.HologramThemeColor
import com.openjarvis.android.permissions.PermissionManager
import com.openjarvis.android.services.VoiceAssistantForegroundService
import com.openjarvis.android.storage.SecureVault
import com.openjarvis.android.ui.components.jarvisHudBackdrop
import com.openjarvis.android.ui.theme.OpenJarvisThemeColors
import com.openjarvis.android.voice.diagnostics.VoiceDiagnosticReport
import com.openjarvis.android.voice.diagnostics.VoiceDiagnostics
import java.util.Locale

@Composable
fun SettingsScreen() {
    val context = LocalContext.current
    val palette = OpenJarvisThemeColors.current
    val configManager = JarvisApplication.instance.configManager
    val secureVault = JarvisApplication.instance.secureVault
    val hologramController = JarvisApplication.instance.hologramController

    val config by configManager.config.collectAsState()
    val hologramConfig by hologramController.hologramConfig.collectAsState()

    var wakeWordPhrase by remember { mutableStateOf(config.wakeWordPhrase) }
    var wakeWordSensitivity by remember { mutableStateOf(config.wakeWordSensitivity) }
    var wakeWordCooldownSec by remember { mutableStateOf(config.wakeWordCooldownSec) }
    var backendUrl by remember { mutableStateOf(config.assistanteBackendUrl) }
    var lanUrl by remember { mutableStateOf(config.lanLlmServerUrl) }
    var serverKey by remember { mutableStateOf(secureVault.getSecret(SecureVault.KEY_OPENJARVIS_SERVER)) }
    var deepgramKey by remember { mutableStateOf(secureVault.getSecret(SecureVault.KEY_DEEPGRAM)) }
    var savedSuccess by remember { mutableStateOf(false) }

    var diagnosticReport by remember { mutableStateOf<VoiceDiagnosticReport?>(null) }

    val switchColors = SwitchDefaults.colors(
        checkedThumbColor = Color.White,
        checkedTrackColor = palette.accent,
        uncheckedThumbColor = palette.textSecondary,
        uncheckedTrackColor = palette.bgTertiary,
        uncheckedBorderColor = palette.border
    )

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = palette.accent,
        unfocusedBorderColor = palette.inputBorder,
        focusedContainerColor = palette.inputBg,
        unfocusedContainerColor = palette.inputBg,
        focusedTextColor = palette.text,
        unfocusedTextColor = palette.text,
        focusedLabelColor = palette.accent,
        unfocusedLabelColor = palette.textSecondary,
        cursorColor = palette.accent
    )

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop(palette.bgPrimary)
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // Page Header matching Web SettingsPage.tsx
        item {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Paramètres",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 20.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    if (savedSuccess) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Check,
                                contentDescription = null,
                                tint = palette.success,
                                modifier = Modifier.size(14.dp)
                            )
                            Text(
                                text = "Enregistré",
                                color = palette.success,
                                fontFamily = FontFamily.SansSerif,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }
                }
                Text(
                    text = "Affichage, voix, sécurité et sauvegarde de vos échanges.",
                    color = palette.textSecondary,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 13.sp
                )
            }
        }

        // Section 1: Apparence (Web SettingsPage 1:1 Theme Picker)
        item {
            SettingsCardContainer(title = "Apparence") {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Thème",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(palette.bgSecondary)
                            .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                            .padding(4.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        val themeOptions = listOf(
                            Triple("light", "Clair", Icons.Default.LightMode),
                            Triple("dark", "Sombre", Icons.Default.DarkMode),
                            Triple("system", "Système", Icons.Default.BrightnessAuto)
                        )
                        themeOptions.forEach { (value, label, icon) ->
                            val isActive = config.themeMode.equals(value, ignoreCase = true)
                            Row(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(if (isActive) palette.surface else Color.Transparent)
                                    .then(
                                        if (isActive) Modifier.border(1.dp, palette.border, RoundedCornerShape(8.dp))
                                        else Modifier
                                    )
                                    .clickable {
                                        configManager.updateConfig(config.copy(themeMode = value))
                                        savedSuccess = true
                                    }
                                    .padding(vertical = 9.dp, horizontal = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.Center
                            ) {
                                Icon(
                                    imageVector = icon,
                                    contentDescription = label,
                                    tint = if (isActive) palette.accent else palette.textTertiary,
                                    modifier = Modifier.size(14.dp)
                                )
                                Spacer(modifier = Modifier.size(6.dp))
                                Text(
                                    text = label,
                                    color = if (isActive) palette.text else palette.textTertiary,
                                    fontFamily = FontFamily.SansSerif,
                                    fontWeight = FontWeight.Medium,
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

        // Section 2: Assistant & Voix
        item {
            SettingsCardContainer(title = "Assistant & Voix") {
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
                            text = "Lecture vocale automatique",
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium
                        )
                        Text(
                            text = "Lire les réponses à voix haute",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp
                        )
                    }
                    Switch(
                        checked = config.autoVocalize,
                        onCheckedChange = { enabled ->
                            configManager.updateConfig(config.copy(autoVocalize = enabled))
                            savedSuccess = true
                        },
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
                            text = "Activation vocale « $wakeWordPhrase »",
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium
                        )
                        Text(
                            text = "Écoute continue en arrière-plan (basse consommation)",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp
                        )
                    }
                    Switch(
                        checked = config.wakeWordEnabled,
                        onCheckedChange = { enabled ->
                            if (enabled) {
                                val activity = context as? MainActivity
                                val enableWakeWord = {
                                    configManager.updateConfig(config.copy(wakeWordEnabled = true))
                                    JarvisApplication.instance.voiceEngine.startBackgroundListening()
                                    if (config.backgroundListening) {
                                        VoiceAssistantForegroundService.start(context)
                                    }
                                }
                                if (activity != null) {
                                    activity.requestRuntimePermissions(PermissionManager.REQUIRED_CORE_PERMISSIONS) { granted ->
                                        if (granted[Manifest.permission.RECORD_AUDIO] == true) {
                                            enableWakeWord()
                                        } else {
                                            configManager.updateConfig(config.copy(wakeWordEnabled = false))
                                        }
                                    }
                                } else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                                    enableWakeWord()
                                }
                            } else {
                                configManager.updateConfig(config.copy(wakeWordEnabled = false))
                                JarvisApplication.instance.voiceEngine.stopBackgroundListening()
                                VoiceAssistantForegroundService.stop(context)
                            }
                        },
                        colors = switchColors
                    )
                }

                OutlinedTextField(
                    value = wakeWordPhrase,
                    onValueChange = {
                        wakeWordPhrase = it
                        JarvisApplication.instance.voiceEngine.wakeWordEngine.setWakeWord(it)
                    },
                    label = { Text("Mot-clé d'activation", fontSize = 12.sp) },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    singleLine = true,
                    colors = fieldColors
                )

                Column {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = "Sensibilité de détection",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp,
                            modifier = Modifier
                                .weight(1f)
                                .padding(end = 8.dp)
                        )
                        Text(
                            text = "${(wakeWordSensitivity * 100).toInt()} %",
                            color = palette.accent,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                    Slider(
                        value = wakeWordSensitivity,
                        onValueChange = {
                            wakeWordSensitivity = it
                            JarvisApplication.instance.voiceEngine.wakeWordEngine.setSensitivity(it)
                        },
                        valueRange = 0.1f..1.0f,
                        colors = SliderDefaults.colors(
                            thumbColor = palette.accent,
                            activeTrackColor = palette.accent,
                            inactiveTrackColor = palette.border
                        )
                    )
                }

                Column {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = "Délai entre détections",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp,
                            modifier = Modifier
                                .weight(1f)
                                .padding(end = 8.dp)
                        )
                        Text(
                            text = String.format(Locale.FRANCE, "%.1f s", wakeWordCooldownSec),
                            color = palette.accent,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                    Slider(
                        value = wakeWordCooldownSec,
                        onValueChange = {
                            wakeWordCooldownSec = it
                            JarvisApplication.instance.voiceEngine.wakeWordEngine.setCooldownMs((it * 1000).toLong())
                        },
                        valueRange = 0.5f..4.0f,
                        colors = SliderDefaults.colors(
                            thumbColor = palette.accent,
                            activeTrackColor = palette.accent,
                            inactiveTrackColor = palette.border
                        )
                    )
                }
            }
        }

        // Section 3: Affichage & Hologramme
        item {
            val hasOverlayPermission = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Settings.canDrawOverlays(context)
            } else true
            val isEcoMode = hologramConfig.quality == HologramQuality.LOW

            SettingsCardContainer(title = "Affichage & Hologramme") {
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
                            text = "Interface holographique",
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium
                        )
                        Text(
                            text = "Anneaux animés et visualiseur vocal",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp
                        )
                    }
                    Switch(
                        checked = config.hologramEnabled,
                        onCheckedChange = { enabled ->
                            configManager.updateConfig(config.copy(hologramEnabled = enabled))
                            hologramController.updateConfig(hologramConfig.copy(enabled = enabled))
                        },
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
                            text = "Affichage par-dessus les applications",
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium
                        )
                        Text(
                            text = if (hasOverlayPermission) "Autorisé sur l'appareil" else "Autorisation d'affichage requise",
                            color = if (hasOverlayPermission) palette.success else palette.warning,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp
                        )
                    }
                    Switch(
                        checked = config.overlayEnabled && hasOverlayPermission,
                        onCheckedChange = { enabled ->
                            if (enabled && !hasOverlayPermission) {
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                                    val intent = Intent(
                                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                                        Uri.parse("package:${context.packageName}")
                                    )
                                    context.startActivity(intent)
                                }
                            } else {
                                configManager.updateConfig(config.copy(overlayEnabled = enabled))
                                hologramController.updateConfig(hologramConfig.copy(overlayEnabled = enabled))
                            }
                        },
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
                            text = "Mode économie d'énergie",
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium
                        )
                        Text(
                            text = "Allège les animations visuelles",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp
                        )
                    }
                    Switch(
                        checked = isEcoMode,
                        onCheckedChange = { eco ->
                            val nextQual = if (eco) HologramQuality.LOW else HologramQuality.HIGH
                            configManager.updateConfig(
                                config.copy(
                                    hologramTheme = "CYBER_CYAN",
                                    hologramQuality = nextQual.name
                                )
                            )
                            hologramController.updateConfig(
                                hologramConfig.copy(
                                    themeColor = HologramThemeColor.CYBER_CYAN,
                                    quality = nextQual
                                )
                            )
                        },
                        colors = switchColors
                    )
                }

                HorizontalDivider(color = palette.borderSubtle)

                Column {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = "Délai de fermeture automatique",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp,
                            modifier = Modifier
                                .weight(1f)
                                .padding(end = 8.dp)
                        )
                        Text(
                            text = "${config.hologramAutoHideDelaySec} s",
                            color = palette.accent,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                    Slider(
                        value = config.hologramAutoHideDelaySec.toFloat(),
                        onValueChange = { sec ->
                            val delayInt = sec.toInt()
                            configManager.updateConfig(config.copy(hologramAutoHideDelaySec = delayInt))
                            hologramController.updateConfig(hologramConfig.copy(autoHideDelaySec = delayInt))
                        },
                        valueRange = 2f..10f,
                        steps = 7,
                        colors = SliderDefaults.colors(
                            thumbColor = palette.accent,
                            activeTrackColor = palette.accent,
                            inactiveTrackColor = palette.border
                        )
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Vibration au réveil",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 13.sp,
                        modifier = Modifier
                            .weight(1f)
                            .padding(end = 8.dp)
                    )
                    Switch(
                        checked = config.hapticFeedbackEnabled,
                        onCheckedChange = {
                            configManager.updateConfig(config.copy(hologramTheme = "CYBER_CYAN", hapticFeedbackEnabled = it))
                            hologramController.updateConfig(hologramConfig.copy(hapticFeedbackEnabled = it))
                        },
                        colors = switchColors
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Son d'activation",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 13.sp,
                        modifier = Modifier
                            .weight(1f)
                            .padding(end = 8.dp)
                    )
                    Switch(
                        checked = config.activationSoundEnabled,
                        onCheckedChange = {
                            configManager.updateConfig(config.copy(activationSoundEnabled = it))
                            hologramController.updateConfig(hologramConfig.copy(activationSoundEnabled = it))
                        },
                        colors = switchColors
                    )
                }

                Button(
                    onClick = { hologramController.onWakeWordDetected() },
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = palette.accentSubtle,
                        contentColor = palette.accent
                    ),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Text(
                        text = "Tester l'hologramme",
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Medium,
                        fontSize = 13.sp
                    )
                }
            }
        }

        // Section 4: Diagnostic du système vocal
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(palette.surface)
                    .border(1.dp, palette.border, RoundedCornerShape(14.dp))
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Diagnostic du système vocal",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .weight(1f)
                            .padding(end = 8.dp)
                    )
                    Button(
                        onClick = { diagnosticReport = VoiceDiagnostics.runVoiceDiagnostics(context) },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = palette.accentSubtle,
                            contentColor = palette.accent
                        ),
                        shape = RoundedCornerShape(8.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Refresh,
                            contentDescription = "Tester",
                            modifier = Modifier
                                .padding(end = 4.dp)
                                .size(14.dp)
                        )
                        Text(
                            text = "Tester",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            fontFamily = FontFamily.SansSerif
                        )
                    }
                }

                if (diagnosticReport != null) {
                    val report = diagnosticReport!!
                    Text(
                        text = report.summary,
                        color = if (report.overallStatus) palette.success else palette.warning,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        fontFamily = FontFamily.SansSerif
                    )

                    report.items.forEach { item ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.Top,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Icon(
                                imageVector = if (item.isOk) Icons.Default.CheckCircle else Icons.Default.Error,
                                contentDescription = null,
                                tint = if (item.isOk) palette.success else palette.warning,
                                modifier = Modifier
                                    .padding(top = 2.dp)
                                    .size(16.dp)
                            )
                            Column {
                                Text(
                                    text = item.title,
                                    color = palette.text,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium,
                                    fontFamily = FontFamily.SansSerif
                                )
                                Text(
                                    text = item.details,
                                    color = palette.textSecondary,
                                    fontSize = 11.sp,
                                    fontFamily = FontFamily.SansSerif
                                )
                                if (item.recommendation != null) {
                                    Text(
                                        text = "-> ${item.recommendation}",
                                        color = palette.warning,
                                        fontSize = 11.sp,
                                        fontFamily = FontFamily.SansSerif
                                    )
                                }
                            }
                        }
                    }
                } else {
                    Text(
                        text = "Cliquez sur « Tester » pour vérifier le micro, la synthèse vocale, l'exclusion de batterie et les autorisations.",
                        color = palette.textSecondary,
                        fontSize = 12.sp,
                        fontFamily = FontFamily.SansSerif
                    )
                }
            }
        }

        item { DeviceControlDiagnosticsCard() }
        item { CommunicationCenterCard() }
        item { MemoryCenterCard() }
        item { AutomationCenterCard() }

        // Mode de fonctionnement (no model picker, no provider branding)
        item {
            SettingsCardContainer(title = "Mode de fonctionnement") {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.bgSecondary)
                        .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                        .padding(4.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    listOf(
                        ExecutionMode.HYBRID to "Hybride",
                        ExecutionMode.CLOUD_ONLY to "En ligne",
                        ExecutionMode.LAN_ONLY to "LAN",
                        ExecutionMode.LOCAL_ONLY to "Local"
                    ).forEach { (mode, label) ->
                        val isSelected = config.executionMode == mode
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (isSelected) palette.accent else Color.Transparent)
                                .clickable { configManager.updateConfig(config.copy(executionMode = mode)) }
                                .padding(horizontal = 6.dp, vertical = 9.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = label,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Medium,
                                fontFamily = FontFamily.SansSerif,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                color = if (isSelected) palette.onAccent else palette.textSecondary
                            )
                        }
                    }
                }
            }
        }

        // Connexion & Sécurité
        item {
            SettingsCardContainer(title = "Connexion & Sécurité") {
                Text(
                    text = "Les clés d'accès principales restent protégées côté serveur.",
                    color = palette.textSecondary,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 12.sp
                )

                OutlinedTextField(
                    value = serverKey,
                    onValueChange = { serverKey = it },
                    label = { Text("Clé d'accès serveur (optionnel)") },
                    placeholder = { Text("Clé d'accès...") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    colors = fieldColors
                )

                OutlinedTextField(
                    value = deepgramKey,
                    onValueChange = { deepgramKey = it },
                    label = { Text("Clé service vocal (optionnel)") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    colors = fieldColors
                )

                OutlinedTextField(
                    value = backendUrl,
                    onValueChange = { backendUrl = it },
                    label = { Text("Adresse du serveur principal") },
                    placeholder = { Text("https://votre-serveur-assistante.com") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    colors = fieldColors
                )

                OutlinedTextField(
                    value = lanUrl,
                    onValueChange = { lanUrl = it },
                    label = { Text("Adresse du serveur local (optionnel)") },
                    placeholder = { Text("http://192.168.1.x:11434") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    colors = fieldColors
                )

                Button(
                    onClick = {
                        secureVault.putSecret(SecureVault.KEY_OPENJARVIS_SERVER, serverKey.trim())
                        secureVault.putSecret(SecureVault.KEY_DEEPGRAM, deepgramKey.trim())
                        val cleanBackend = backendUrl.trim().trimEnd('/')
                        val cleanLan = lanUrl.trim().trimEnd('/')
                        configManager.updateConfig(
                            config.copy(
                                hologramTheme = "CYBER_CYAN",
                                assistanteBackendUrl = cleanBackend,
                                lanLlmServerUrl = cleanLan,
                                lanServerUrl = cleanLan,
                                wakeWordPhrase = wakeWordPhrase,
                                wakeWordSensitivity = wakeWordSensitivity,
                                wakeWordThreshold = 0.90f - wakeWordSensitivity * 0.30f,
                                wakeWordCooldownSec = wakeWordCooldownSec
                            )
                        )
                        savedSuccess = true
                    },
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = palette.accent,
                        contentColor = palette.onAccent
                    ),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Text(
                        text = "Enregistrer les paramètres",
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Medium,
                        fontSize = 13.sp
                    )
                }
            }
        }
    }
}

@Composable
private fun SettingsCardContainer(
    title: String,
    content: @Composable () -> Unit
) {
    val palette = OpenJarvisThemeColors.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(palette.surface)
            .border(1.dp, palette.border, RoundedCornerShape(14.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(
            text = title,
            color = palette.text,
            fontFamily = FontFamily.SansSerif,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold
        )
        content()
    }
}
