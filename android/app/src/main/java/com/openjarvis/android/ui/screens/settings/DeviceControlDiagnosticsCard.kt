package com.openjarvis.android.ui.screens.settings

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.device.history.JarvisActionHistory
import com.openjarvis.android.device.model.ActionResultStatus
import com.openjarvis.android.device.model.CapabilityState
import com.openjarvis.android.ui.theme.OpenJarvisThemeColors
import kotlinx.coroutines.launch

@Composable
fun DeviceControlDiagnosticsCard() {
    val context = LocalContext.current
    val palette = OpenJarvisThemeColors.current
    val scope = rememberCoroutineScope()
    val deviceController = JarvisApplication.instance.deviceController
    val permissionManager = deviceController.permissionManager

    var capabilities by remember { mutableStateOf(permissionManager.auditCapabilities()) }
    var testFeedback by remember { mutableStateOf<String?>(null) }
    var showHistory by remember { mutableStateOf(false) }

    val pendingConf by deviceController.pendingConfirmation.collectAsState()

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(palette.surface)
                .border(1.dp, palette.border, RoundedCornerShape(14.dp))
                .padding(16.dp)
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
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
                            text = "Contrôle de l'appareil",
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "Vérification des fonctions et autorisations du téléphone",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 11.sp
                        )
                    }

                    Button(
                        onClick = {
                            capabilities = permissionManager.auditCapabilities()
                            testFeedback = "Capacités matérielles et autorisations rafraîchies."
                        },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = palette.accentSubtle,
                            contentColor = palette.accent
                        ),
                        shape = RoundedCornerShape(8.dp),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Refresh,
                            contentDescription = "Rafraîchir",
                            modifier = Modifier
                                .padding(end = 4.dp)
                                .size(14.dp)
                        )
                        Text("Auditer", fontSize = 11.sp, fontWeight = FontWeight.Medium)
                    }
                }

                // Capabilities List
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(palette.bgSecondary)
                        .border(1.dp, palette.borderSubtle, RoundedCornerShape(12.dp))
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    capabilities.forEach { cap ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .weight(1f)
                                    .padding(end = 8.dp)
                            ) {
                                val iconColor = when (cap.state) {
                                    CapabilityState.AVAILABLE -> palette.success
                                    CapabilityState.PERMISSION_MISSING -> palette.warning
                                    CapabilityState.SYSTEM_RESTRICTED -> palette.warning
                                    CapabilityState.HARDWARE_UNAVAILABLE -> palette.error
                                }
                                Icon(
                                    imageVector = if (cap.state == CapabilityState.AVAILABLE) Icons.Default.CheckCircle else Icons.Default.Error,
                                    contentDescription = null,
                                    tint = iconColor,
                                    modifier = Modifier
                                        .padding(end = 8.dp)
                                        .size(16.dp)
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = cap.name,
                                        color = palette.text,
                                        fontFamily = FontFamily.SansSerif,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Medium
                                    )
                                    Text(
                                        text = cap.description,
                                        color = palette.textSecondary,
                                        fontFamily = FontFamily.SansSerif,
                                        fontSize = 10.sp
                                    )
                                }
                            }

                            if (cap.settingsAction != null && cap.state != CapabilityState.AVAILABLE) {
                                Button(
                                    onClick = {
                                        try {
                                            val intent = Intent(cap.settingsAction).apply {
                                                if (cap.settingsAction == Settings.ACTION_MANAGE_OVERLAY_PERMISSION ||
                                                    cap.settingsAction == Settings.ACTION_MANAGE_WRITE_SETTINGS
                                                ) {
                                                    data = Uri.parse("package:${context.packageName}")
                                                }
                                                flags = Intent.FLAG_ACTIVITY_NEW_TASK
                                            }
                                            context.startActivity(intent)
                                        } catch (e: Exception) {
                                            testFeedback = "Impossible d'ouvrir les paramètres : ${e.message}"
                                        }
                                    },
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = palette.warning.copy(alpha = 0.16f),
                                        contentColor = palette.warning
                                    ),
                                    shape = RoundedCornerShape(8.dp),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                                ) {
                                    Text("Activer", fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(2.dp))

                // Interactive Test Triggers
                Text(
                    text = "Tests rapides du téléphone :",
                    color = palette.text,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    QuickActionPillButton(
                        label = "Torche ON",
                        modifier = Modifier.weight(1f),
                        onClick = {
                            scope.launch {
                                val res = deviceController.processCommand("allume la lampe")
                                testFeedback = res?.spokenMessage
                            }
                        }
                    )
                    QuickActionPillButton(
                        label = "Torche OFF",
                        modifier = Modifier.weight(1f),
                        onClick = {
                            scope.launch {
                                val res = deviceController.processCommand("éteins la lampe")
                                testFeedback = res?.spokenMessage
                            }
                        }
                    )
                    QuickActionPillButton(
                        label = "Batterie",
                        modifier = Modifier.weight(1f),
                        onClick = {
                            scope.launch {
                                val res = deviceController.processCommand("combien de batterie me reste-t-il ?")
                                testFeedback = res?.spokenMessage
                            }
                        }
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    QuickActionPillButton(
                        label = "Volume 60%",
                        modifier = Modifier.weight(1f),
                        onClick = {
                            scope.launch {
                                val res = deviceController.processCommand("mets le volume à 60 %")
                                testFeedback = res?.spokenMessage
                            }
                        }
                    )
                    QuickActionPillButton(
                        label = "Caméra",
                        modifier = Modifier.weight(1f),
                        onClick = {
                            scope.launch {
                                val res = deviceController.processCommand("ouvre l'appareil photo")
                                testFeedback = res?.spokenMessage
                            }
                        }
                    )
                    Button(
                        onClick = { showHistory = !showHistory },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (showHistory) palette.accent else palette.bgSecondary,
                            contentColor = if (showHistory) palette.onAccent else palette.text
                        ),
                        border = BorderStroke(1.dp, if (showHistory) palette.accent else palette.border),
                        shape = RoundedCornerShape(8.dp),
                        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        Text(
                            text = "Historique",
                            fontSize = 11.sp,
                            fontFamily = FontFamily.SansSerif,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                if (testFeedback != null) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(palette.bgSecondary)
                            .border(1.dp, palette.border, RoundedCornerShape(8.dp))
                            .padding(10.dp)
                    ) {
                        Text(
                            text = "Résultat : $testFeedback",
                            color = palette.accent,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 11.sp
                        )
                    }
                }

                // Pending Sensitive Confirmation Banner
                if (pendingConf != null) {
                    val conf = pendingConf!!
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(palette.warning.copy(alpha = 0.12f))
                            .border(1.dp, palette.warning.copy(alpha = 0.45f), RoundedCornerShape(10.dp))
                            .padding(12.dp)
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                text = "Confirmation requise :",
                                color = palette.warning,
                                fontFamily = FontFamily.SansSerif,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 12.sp
                            )
                            Text(
                                text = conf.prompt,
                                color = palette.text,
                                fontFamily = FontFamily.SansSerif,
                                fontSize = 12.sp
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = {
                                        scope.launch { deviceController.processCommand("oui") }
                                    },
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = palette.success,
                                        contentColor = Color.White
                                    ),
                                    shape = RoundedCornerShape(8.dp)
                                ) {
                                    Text("Confirmer", fontSize = 11.sp, fontWeight = FontWeight.Medium)
                                }
                                Button(
                                    onClick = {
                                        scope.launch { deviceController.processCommand("non") }
                                    },
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = palette.error,
                                        contentColor = Color.White
                                    ),
                                    shape = RoundedCornerShape(8.dp)
                                ) {
                                    Text("Annuler", fontSize = 11.sp, fontWeight = FontWeight.Medium)
                                }
                            }
                        }
                    }
                }

                // Action History List
                if (showHistory) {
                    val records = JarvisActionHistory.getAll()
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            text = "Historique des actions :",
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        if (records.isEmpty()) {
                            Text(
                                text = "Aucune commande système enregistrée pour l'instant.",
                                color = palette.textSecondary,
                                fontSize = 11.sp
                            )
                        } else {
                            records.take(6).forEach { rec ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(palette.bgSecondary)
                                        .border(1.dp, palette.borderSubtle, RoundedCornerShape(8.dp))
                                        .padding(10.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(
                                        modifier = Modifier
                                            .weight(1f)
                                            .padding(end = 8.dp)
                                    ) {
                                        Text(
                                            text = rec.command,
                                            color = palette.text,
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.Medium
                                        )
                                        Text(
                                            text = "${rec.actionType} • ${rec.message}",
                                            color = palette.textSecondary,
                                            fontSize = 10.sp
                                        )
                                    }
                                    val statusColor = when (rec.status) {
                                        ActionResultStatus.SUCCESS -> palette.success
                                        ActionResultStatus.REQUIRES_CONFIRMATION -> palette.warning
                                        else -> palette.error
                                    }
                                    Text(
                                        text = rec.status.name,
                                        color = statusColor,
                                        fontSize = 9.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun QuickActionPillButton(
    label: String,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    val palette = OpenJarvisThemeColors.current
    Button(
        onClick = onClick,
        colors = ButtonDefaults.buttonColors(
            containerColor = palette.bgSecondary,
            contentColor = palette.text
        ),
        border = BorderStroke(1.dp, palette.border),
        shape = RoundedCornerShape(8.dp),
        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
        modifier = modifier
    ) {
        Text(
            text = label,
            fontSize = 11.sp,
            fontFamily = FontFamily.SansSerif,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}
