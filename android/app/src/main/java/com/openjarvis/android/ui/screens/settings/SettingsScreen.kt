package com.openjarvis.android.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import android.Manifest
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.MainActivity
import com.openjarvis.android.config.ExecutionMode
import com.openjarvis.android.permissions.PermissionManager
import com.openjarvis.android.storage.SecureVault
import com.openjarvis.android.ui.components.jarvisHudBackdrop
import com.openjarvis.android.ui.theme.JarvisAmber
import com.openjarvis.android.ui.theme.JarvisCyan
import com.openjarvis.android.ui.theme.JarvisCyanLight
import com.openjarvis.android.ui.theme.JarvisGreen
import com.openjarvis.android.ui.theme.JarvisRed
import com.openjarvis.android.ui.theme.JarvisSlate950
import com.openjarvis.android.ui.theme.JarvisTextPrimary
import com.openjarvis.android.ui.theme.JarvisTextSecondary
import com.openjarvis.android.voice.diagnostics.VoiceDiagnosticReport
import com.openjarvis.android.voice.diagnostics.VoiceDiagnostics

@Composable
fun SettingsScreen() {
    val context = LocalContext.current
    val configManager = JarvisApplication.instance.configManager
    val secureVault = JarvisApplication.instance.secureVault
    val config by configManager.config.collectAsState()

    var wakeWordPhrase by remember { mutableStateOf(config.wakeWordPhrase) }
    var wakeWordSensitivity by remember { mutableStateOf(config.wakeWordSensitivity) }
    var wakeWordCooldownSec by remember { mutableStateOf(config.wakeWordCooldownSec) }
    var backendUrl by remember { mutableStateOf(config.assistanteBackendUrl) }
    var lanUrl by remember { mutableStateOf(config.lanLlmServerUrl) }
    var serverKey by remember { mutableStateOf(secureVault.getSecret(SecureVault.KEY_OPENJARVIS_SERVER)) }
    var deepgramKey by remember { mutableStateOf(secureVault.getSecret(SecureVault.KEY_DEEPGRAM)) }
    var savedSuccess by remember { mutableStateOf(false) }

    var diagnosticReport by remember { mutableStateOf<VoiceDiagnosticReport?>(null) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop(JarvisSlate950)
            .navigationBarsPadding()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        item {
            Text(
                text = "ASSISTANT VOCAL & WAKE-WORD",
                color = JarvisCyanLight,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.sp
            )
        }

        // Wake-word toggle & phrase configuration
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .border(1.dp, JarvisCyan.copy(alpha = 0.2f), RoundedCornerShape(14.dp))
                    .padding(16.dp)
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                            Text(
                                text = "Activation vocale « $wakeWordPhrase »",
                                color = JarvisTextPrimary,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = "Écoute continue en arrière-plan (basse consommation)",
                                color = JarvisTextSecondary,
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
                                            com.openjarvis.android.services.VoiceAssistantForegroundService.start(context)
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
                                    com.openjarvis.android.services.VoiceAssistantForegroundService.stop(context)
                                }
                            },
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = JarvisTextPrimary,
                                checkedTrackColor = JarvisCyan
                            )
                        )
                    }

                    OutlinedTextField(
                        value = wakeWordPhrase,
                        onValueChange = {
                            wakeWordPhrase = it
                            JarvisApplication.instance.voiceEngine.wakeWordEngine.setWakeWord(it)
                        },
                        label = { Text("Mot-clé d'activation") },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = JarvisCyanLight,
                            unfocusedBorderColor = JarvisCyan.copy(alpha = 0.3f)
                        )
                    )

                    Column {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("Sensibilité de détection", color = JarvisTextSecondary, fontSize = 12.sp, modifier = Modifier.weight(1f).padding(end = 8.dp))
                            Text("${(wakeWordSensitivity * 100).toInt()} %", color = JarvisCyanLight, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                        Slider(
                            value = wakeWordSensitivity,
                            onValueChange = {
                                wakeWordSensitivity = it
                                JarvisApplication.instance.voiceEngine.wakeWordEngine.setSensitivity(it)
                            },
                            valueRange = 0.1f..1.0f,
                            colors = SliderDefaults.colors(
                                thumbColor = JarvisCyan,
                                activeTrackColor = JarvisCyan
                            )
                        )
                    }

                    Column {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("Délai entre détections", color = JarvisTextSecondary, fontSize = 12.sp, modifier = Modifier.weight(1f).padding(end = 8.dp))
                            Text("${String.format("%.1f", wakeWordCooldownSec)} s", color = JarvisCyanLight, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                        Slider(
                            value = wakeWordCooldownSec,
                            onValueChange = {
                                wakeWordCooldownSec = it
                                JarvisApplication.instance.voiceEngine.wakeWordEngine.setCooldownMs((it * 1000).toLong())
                            },
                            valueRange = 0.5f..4.0f,
                            colors = SliderDefaults.colors(
                                thumbColor = JarvisCyan,
                                activeTrackColor = JarvisCyan
                            )
                        )
                    }
                }
            }
        }

        // Holographic HUD & Floating Overlay Settings
        item {
            Text(
                text = "AFFICHAGE & HOLOGRAMME",
                color = JarvisCyanLight,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.sp
            )
        }

        item {
            val hologramController = JarvisApplication.instance.hologramController
            val hologramConfig by hologramController.hologramConfig.collectAsState()
            val hasOverlayPermission = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
                android.provider.Settings.canDrawOverlays(context)
            } else true

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .border(1.dp, JarvisCyan.copy(alpha = 0.2f), RoundedCornerShape(14.dp))
                    .padding(16.dp)
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    // Master Hologram Toggle
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                            Text(
                                text = "Interface holographique",
                                color = JarvisTextPrimary,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = "Anneaux animés et visualiseur vocal",
                                color = JarvisTextSecondary,
                                fontSize = 12.sp
                            )
                        }
                        Switch(
                            checked = config.hologramEnabled,
                            onCheckedChange = { enabled ->
                                configManager.updateConfig(config.copy(hologramEnabled = enabled))
                                hologramController.updateConfig(hologramConfig.copy(enabled = enabled))
                            },
                            colors = SwitchDefaults.colors(checkedThumbColor = JarvisTextPrimary, checkedTrackColor = JarvisCyan)
                        )
                    }

                    // Floating Overlay
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                            Text(
                                text = "Affichage par-dessus les applications",
                                color = JarvisTextPrimary,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = if (hasOverlayPermission) "Autorisé (WhatsApp, Chrome, YouTube, Écran d'accueil)" else "Autorisation d'affichage requise",
                                color = if (hasOverlayPermission) JarvisGreen else JarvisAmber,
                                fontSize = 12.sp
                            )
                        }
                        Switch(
                            checked = config.overlayEnabled && hasOverlayPermission,
                            onCheckedChange = { enabled ->
                                if (enabled && !hasOverlayPermission) {
                                    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
                                        val intent = android.content.Intent(
                                            android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                                            android.net.Uri.parse("package:${context.packageName}")
                                        )
                                        context.startActivity(intent)
                                    }
                                } else {
                                    configManager.updateConfig(config.copy(overlayEnabled = enabled))
                                    hologramController.updateConfig(hologramConfig.copy(overlayEnabled = enabled))
                                }
                            },
                            colors = SwitchDefaults.colors(checkedThumbColor = JarvisTextPrimary, checkedTrackColor = JarvisCyan)
                        )
                    }

                    // Eco Mode (1:1 parity with Web JarvisSettingsHUD — unified Cyan hologram)
                    val isEcoMode = hologramConfig.quality == com.openjarvis.android.hologram.HologramQuality.LOW
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Mode économie d'énergie",
                                color = JarvisTextPrimary,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = "Allège les animations visuelles de l'hologramme",
                                color = JarvisTextSecondary,
                                fontSize = 12.sp
                            )
                        }
                        Switch(
                            checked = isEcoMode,
                            onCheckedChange = { eco ->
                                val nextQual = if (eco) {
                                    com.openjarvis.android.hologram.HologramQuality.LOW
                                } else {
                                    com.openjarvis.android.hologram.HologramQuality.HIGH
                                }
                                configManager.updateConfig(
                                    config.copy(
                                        hologramTheme = "CYBER_CYAN",
                                        hologramQuality = nextQual.name
                                    )
                                )
                                hologramController.updateConfig(
                                    hologramConfig.copy(
                                        themeColor = com.openjarvis.android.hologram.HologramThemeColor.CYBER_CYAN,
                                        quality = nextQual
                                    )
                                )
                            },
                            colors = SwitchDefaults.colors(checkedThumbColor = JarvisTextPrimary, checkedTrackColor = JarvisCyan)
                        )
                    }

                    // Auto-Hide Delay Slider
                    Column {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("Délai de fermeture automatique", color = JarvisTextSecondary, fontSize = 12.sp, modifier = Modifier.weight(1f).padding(end = 8.dp))
                            Text("${config.hologramAutoHideDelaySec} s", color = JarvisCyanLight, fontSize = 12.sp, fontWeight = FontWeight.Bold)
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
                            colors = SliderDefaults.colors(thumbColor = JarvisCyan, activeTrackColor = JarvisCyan)
                        )
                    }

                    // Hardware Haptic & Sound Toggles
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Vibration au réveil", color = JarvisTextPrimary, fontSize = 13.sp, modifier = Modifier.weight(1f).padding(end = 8.dp))
                        Switch(
                            checked = config.hapticFeedbackEnabled,
                            onCheckedChange = {
                                configManager.updateConfig(config.copy(hapticFeedbackEnabled = it))
                                hologramController.updateConfig(hologramConfig.copy(hapticFeedbackEnabled = it))
                            },
                            colors = SwitchDefaults.colors(checkedThumbColor = JarvisTextPrimary, checkedTrackColor = JarvisCyan)
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Son d'activation", color = JarvisTextPrimary, fontSize = 13.sp, modifier = Modifier.weight(1f).padding(end = 8.dp))
                        Switch(
                            checked = config.activationSoundEnabled,
                            onCheckedChange = {
                                configManager.updateConfig(config.copy(activationSoundEnabled = it))
                                hologramController.updateConfig(hologramConfig.copy(activationSoundEnabled = it))
                            },
                            colors = SwitchDefaults.colors(checkedThumbColor = JarvisTextPrimary, checkedTrackColor = JarvisCyan)
                        )
                    }

                    // Test Hologram Button
                    Button(
                        onClick = {
                            hologramController.onWakeWordDetected()
                        },
                        modifier = Modifier.fillMaxWidth(),
                        colors = ButtonDefaults.buttonColors(containerColor = JarvisCyan.copy(alpha = 0.25f)),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text("Tester l'hologramme", color = JarvisCyanLight, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                    }
                }
            }
        }

        // Voice Subsystems Diagnostics Card
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .border(1.dp, JarvisCyan.copy(alpha = 0.2f), RoundedCornerShape(14.dp))
                    .padding(16.dp)
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Diagnostic du système vocal",
                            color = JarvisTextPrimary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f).padding(end = 8.dp)
                        )
                        Button(
                            onClick = {
                                diagnosticReport = VoiceDiagnostics.runVoiceDiagnostics(context)
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = JarvisCyan.copy(alpha = 0.2f)),
                            shape = RoundedCornerShape(8.dp)
                        ) {
                            Icon(Icons.Default.Refresh, contentDescription = "Tester", tint = JarvisCyan, modifier = Modifier.padding(end = 4.dp))
                            Text("Tester", color = JarvisCyan, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                    }

                    if (diagnosticReport != null) {
                        val report = diagnosticReport!!
                        Text(
                            text = report.summary,
                            color = if (report.overallStatus) JarvisGreen else JarvisAmber,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )

                        report.items.forEach { item ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Icon(
                                    imageVector = if (item.isOk) Icons.Default.CheckCircle else Icons.Default.Error,
                                    contentDescription = null,
                                    tint = if (item.isOk) JarvisGreen else JarvisAmber,
                                    modifier = Modifier.padding(top = 2.dp)
                                )
                                Column {
                                    Text(item.title, color = JarvisTextPrimary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                                    Text(item.details, color = JarvisTextSecondary, fontSize = 11.sp)
                                    if (item.recommendation != null) {
                                        Text("-> ${item.recommendation}", color = JarvisAmber, fontSize = 10.sp)
                                    }
                                }
                            }
                        }
                    } else {
                        Text(
                            text = "Cliquez sur « Tester » pour vérifier le micro, la synthèse vocale, l'exclusion de batterie et les autorisations.",
                            color = JarvisTextSecondary,
                            fontSize = 12.sp
                        )
                    }
                }
            }
        }

        // Real Android System & Hardware Control Diagnostics
        item {
            DeviceControlDiagnosticsCard()
        }

        // JARVIS Communication Center Diagnostics & Settings (Step 5)
        item {
            CommunicationCenterCard()
        }

        // JARVIS Memory Core (Étape 6) — Mémoire Conversationnelle & Long Terme Room FTS5
        item {
            MemoryCenterCard()
        }

        // JARVIS Automation Engine (Étape 7) — Tâches Planifiées, Routines & Déclencheurs Intelligents
        item {
            AutomationCenterCard()
        }

        // Mode & Connection Selection
        item {
            Text(
                text = "MODE DE FONCTIONNEMENT",
                color = JarvisCyanLight,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.sp
            )
        }

        // Execution Mode Selection
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .border(1.dp, JarvisCyan.copy(alpha = 0.2f), RoundedCornerShape(14.dp))
                    .padding(16.dp)
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column {
                        Text(
                            text = "Mode actif",
                            color = JarvisTextPrimary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        Spacer(modifier = Modifier.height(10.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            listOf(
                                ExecutionMode.HYBRID to "Hybride",
                                ExecutionMode.CLOUD_ONLY to "En ligne",
                                ExecutionMode.LAN_ONLY to "LAN",
                                ExecutionMode.LOCAL_ONLY to "Local"
                            ).forEach { (mode, label) ->
                                val isSelected = config.executionMode == mode
                                Button(
                                    onClick = { configManager.updateConfig(config.copy(executionMode = mode)) },
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = if (isSelected) JarvisCyan else MaterialTheme.colorScheme.surface
                                    ),
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(8.dp),
                                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 6.dp, vertical = 8.dp)
                                ) {
                                    Text(
                                        text = label,
                                        fontSize = 11.sp,
                                        maxLines = 1,
                                        color = if (isSelected) JarvisTextPrimary else JarvisTextSecondary
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // API Keys & Backend Pairing (Keystore Encrypted)
        item {
            Text(
                text = "CONNEXION & SÉCURITÉ",
                color = JarvisCyanLight,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.sp
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "Les clés d'accès principales restent protégées côté serveur.",
                color = JarvisTextSecondary,
                fontSize = 11.sp
            )
        }

        item {
            OutlinedTextField(
                value = serverKey,
                onValueChange = { serverKey = it },
                label = { Text("Clé d'accès serveur (optionnel)") },
                placeholder = { Text("Clé d'accès...") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = JarvisCyanLight,
                    unfocusedBorderColor = JarvisCyan.copy(alpha = 0.3f)
                )
            )
        }

        item {
            OutlinedTextField(
                value = deepgramKey,
                onValueChange = { deepgramKey = it },
                label = { Text("Clé service vocal (optionnel)") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = JarvisCyanLight,
                    unfocusedBorderColor = JarvisCyan.copy(alpha = 0.3f)
                )
            )
        }

        item {
            OutlinedTextField(
                value = backendUrl,
                onValueChange = { backendUrl = it },
                label = { Text("Adresse du serveur principal") },
                placeholder = { Text("https://votre-serveur-assistante.com") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = JarvisCyanLight,
                    unfocusedBorderColor = JarvisCyan.copy(alpha = 0.3f)
                )
            )
        }

        item {
            OutlinedTextField(
                value = lanUrl,
                onValueChange = { lanUrl = it },
                label = { Text("Adresse du serveur LLM local (optionnel)") },
                placeholder = { Text("http://192.168.1.x:11434") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = JarvisCyanLight,
                    unfocusedBorderColor = JarvisCyan.copy(alpha = 0.3f)
                )
            )
        }

        item {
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
                colors = ButtonDefaults.buttonColors(containerColor = JarvisCyan),
                shape = RoundedCornerShape(12.dp)
            ) {
                Text("Enregistrer les paramètres", color = JarvisTextPrimary, fontWeight = FontWeight.Bold)
            }
        }

        if (savedSuccess) {
            item {
                Text(
                    text = "Paramètres enregistrés avec succès.",
                    color = JarvisGreen,
                    fontSize = 12.sp
                )
            }
        }
    }
}
