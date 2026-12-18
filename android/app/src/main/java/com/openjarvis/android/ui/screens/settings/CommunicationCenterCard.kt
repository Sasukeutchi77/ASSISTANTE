package com.openjarvis.android.ui.screens.settings

import android.Manifest
import android.app.Activity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.material3.OutlinedButton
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
import com.openjarvis.android.permissions.PermissionManager
import com.openjarvis.android.permissions.PermissionState
import com.openjarvis.android.ui.theme.OpenJarvisThemeColors
import kotlinx.coroutines.launch

/**
 * Diagnostic & Management Card for Communication Center.
 * SMS, Notifications Listener, Contacts Access, Messaging Apps, and Direct Voice Replies.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CommunicationCenterCard() {
    val context = LocalContext.current
    val activity = context as? Activity
    val palette = OpenJarvisThemeColors.current
    val commController = JarvisApplication.instance.communicationController
    val scope = rememberCoroutineScope()

    var testOutput by remember { mutableStateOf<String?>(null) }
    var refreshKey by remember { mutableStateOf(0) }

    val runtimePermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) {
        refreshKey++
    }

    val requestOrOpenSettings: (String) -> Unit = { permission ->
        val state = PermissionManager.getPermissionState(activity, context, permission)
        if (state == PermissionState.PERMANENTLY_DENIED) {
            commController.permissionManager.openAppSettings()
        } else {
            PermissionManager.markPermissionRequested(context, permission)
            runtimePermLauncher.launch(arrayOf(permission))
        }
    }

    val pendingConfirmation by commController.pendingConfirmation.collectAsState()
    val activeNotifs by commController.notificationController.activeNotifications.collectAsState()

    val hasNotifAccess = remember(refreshKey) { commController.permissionManager.hasNotificationListenerPermission() }
    val hasContacts = remember(refreshKey) { commController.permissionManager.hasContactsPermission() }
    val hasSmsRead = remember(refreshKey) { commController.permissionManager.hasReadSmsPermission() }
    val hasSmsSend = remember(refreshKey) { commController.permissionManager.hasSendSmsPermission() }
    val hasCall = remember(refreshKey) { commController.permissionManager.hasCallPermission() }

    val installedApps = remember(refreshKey) { commController.messagingAppController.getInstalledMessagingApps() }

    val contextSender by commController.communicationContext.lastSender.collectAsState()
    val contextApp by commController.communicationContext.lastApplication.collectAsState()

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(palette.surface)
            .border(1.dp, palette.border, RoundedCornerShape(14.dp))
            .padding(16.dp)
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            // Header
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
                        text = "Centre de messages",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = "SMS, notifications, contacts, messageries et réponses vocales",
                        color = palette.textSecondary,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 12.sp
                    )
                }

                Button(
                    onClick = { refreshKey++ },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = palette.bgSecondary,
                        contentColor = palette.textSecondary
                    ),
                    border = BorderStroke(1.dp, palette.border),
                    shape = RoundedCornerShape(8.dp),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = "Rafraîchir",
                        modifier = Modifier.size(16.dp)
                    )
                }
            }

            // Permissions Matrix
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(palette.bgSecondary)
                    .border(1.dp, palette.borderSubtle, RoundedCornerShape(12.dp))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text(
                    text = "Autorisations & services système",
                    color = palette.text,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold
                )

                CommunicationStatusRow(
                    label = "Écoute des notifications",
                    isOk = hasNotifAccess,
                    onActionClick = { commController.permissionManager.openNotificationListenerSettings() },
                    actionLabel = "Paramètres"
                )

                CommunicationStatusRow(
                    label = "Accès aux contacts",
                    isOk = hasContacts,
                    onActionClick = { requestOrOpenSettings(Manifest.permission.READ_CONTACTS) },
                    actionLabel = "Autoriser"
                )

                CommunicationStatusRow(
                    label = "Lecture des SMS",
                    isOk = hasSmsRead,
                    onActionClick = { requestOrOpenSettings(Manifest.permission.READ_SMS) },
                    actionLabel = "Autoriser"
                )

                CommunicationStatusRow(
                    label = "Envoi de SMS",
                    isOk = hasSmsSend,
                    onActionClick = { requestOrOpenSettings(Manifest.permission.SEND_SMS) },
                    actionLabel = "Autoriser"
                )

                CommunicationStatusRow(
                    label = "Appels directs",
                    isOk = hasCall,
                    onActionClick = { requestOrOpenSettings(Manifest.permission.CALL_PHONE) },
                    actionLabel = "Autoriser"
                )
            }

            // Installed Messaging Apps
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(palette.bgSecondary)
                    .border(1.dp, palette.borderSubtle, RoundedCornerShape(12.dp))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text(
                    text = "Applications de messagerie détectées (${installedApps.size})",
                    color = palette.text,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold
                )

                if (installedApps.isEmpty()) {
                    Text(
                        text = "Aucune application tierce compatible détectée. Le système utilisera les SMS.",
                        color = palette.textSecondary,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 11.sp
                    )
                } else {
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        installedApps.forEach { app ->
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(palette.accentSubtle)
                                    .border(1.dp, palette.border, RoundedCornerShape(6.dp))
                                    .padding(horizontal = 8.dp, vertical = 4.dp)
                            ) {
                                Text(
                                    text = app.appName,
                                    color = palette.accent,
                                    fontFamily = FontFamily.SansSerif,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Medium
                                )
                            }
                        }
                    }
                }
            }

            // Conversational Context Status
            if (contextSender != null) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.accentSubtle)
                        .border(1.dp, palette.accent.copy(alpha = 0.35f), RoundedCornerShape(10.dp))
                        .padding(12.dp)
                ) {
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
                                text = "Contexte actif : $contextSender ($contextApp)",
                                color = palette.accent,
                                fontFamily = FontFamily.SansSerif,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = "Interlocuteur mémorisé pour les réponses rapides (« réponds-lui »)",
                                color = palette.textSecondary,
                                fontFamily = FontFamily.SansSerif,
                                fontSize = 11.sp
                            )
                        }

                        Button(
                            onClick = {
                                commController.communicationContext.clear()
                                testOutput = "Contexte de communication réinitialisé."
                            },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = palette.surface,
                                contentColor = palette.warning
                            ),
                            border = BorderStroke(1.dp, palette.border),
                            shape = RoundedCornerShape(8.dp),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                        ) {
                            Text("Effacer", fontSize = 11.sp, fontFamily = FontFamily.SansSerif)
                        }
                    }
                }
            }

            // Pending Confirmation Banner
            pendingConfirmation?.let { conf ->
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
                            text = "Confirmation vocale en attente",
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
                                    scope.launch {
                                        val res = conf.executeAction()
                                        testOutput = res.spokenMessage
                                        commController.clearPendingConfirmation()
                                    }
                                },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = palette.success,
                                    contentColor = Color.White
                                ),
                                shape = RoundedCornerShape(8.dp)
                            ) {
                                Text("Confirmer (Oui)", fontSize = 11.sp, fontWeight = FontWeight.Medium)
                            }

                            Button(
                                onClick = {
                                    scope.launch {
                                        conf.onCancel?.invoke()
                                        commController.clearPendingConfirmation()
                                        testOutput = "Action annulée."
                                    }
                                },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = palette.error,
                                    contentColor = Color.White
                                ),
                                shape = RoundedCornerShape(8.dp)
                            ) {
                                Text("Annuler (Non)", fontSize = 11.sp)
                            }
                        }
                    }
                }
            }

            // Interactive Diagnostics & Test Buttons
            Text(
                text = "Tests vocaux & diagnostics immédiats",
                color = palette.text,
                fontFamily = FontFamily.SansSerif,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = {
                        scope.launch {
                            val res = commController.notificationController.readActiveNotifications()
                            testOutput = res.spokenMessage
                        }
                    },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, palette.border),
                    colors = ButtonDefaults.outlinedButtonColors(
                        containerColor = palette.bgSecondary,
                        contentColor = palette.accent
                    ),
                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp)
                ) {
                    Text(
                        text = "Notifs (${activeNotifs.size})",
                        fontSize = 11.sp,
                        fontFamily = FontFamily.SansSerif,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                OutlinedButton(
                    onClick = {
                        scope.launch {
                            val res = commController.smsController.readLastSms()
                            testOutput = res.spokenMessage
                        }
                    },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, palette.border),
                    colors = ButtonDefaults.outlinedButtonColors(
                        containerColor = palette.bgSecondary,
                        contentColor = palette.accent
                    ),
                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp)
                ) {
                    Text(
                        text = "Dernier SMS",
                        fontSize = 11.sp,
                        fontFamily = FontFamily.SansSerif,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                OutlinedButton(
                    onClick = {
                        scope.launch {
                            val res = commController.notificationController.summarizeNotifications()
                            testOutput = res.spokenMessage
                        }
                    },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, palette.border),
                    colors = ButtonDefaults.outlinedButtonColors(
                        containerColor = palette.bgSecondary,
                        contentColor = palette.accent
                    ),
                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp)
                ) {
                    Text(
                        text = "Résumé",
                        fontSize = 11.sp,
                        fontFamily = FontFamily.SansSerif,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            // Test Output
            testOutput?.let { msg ->
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.bgSecondary)
                        .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                        .padding(12.dp)
                ) {
                    Column {
                        Text(
                            text = "Réponse vocale :",
                            color = palette.accent,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = msg,
                            color = palette.text,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CommunicationStatusRow(
    label: String,
    isOk: Boolean,
    onActionClick: () -> Unit,
    actionLabel: String
) {
    val palette = OpenJarvisThemeColors.current
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.weight(1f)
        ) {
            Icon(
                imageVector = if (isOk) Icons.Default.CheckCircle else Icons.Default.Error,
                contentDescription = null,
                tint = if (isOk) palette.success else palette.warning,
                modifier = Modifier.size(16.dp)
            )
            Text(
                text = label,
                color = if (isOk) palette.text else palette.textSecondary,
                fontFamily = FontFamily.SansSerif,
                fontSize = 12.sp
            )
        }

        if (!isOk) {
            Button(
                onClick = onActionClick,
                colors = ButtonDefaults.buttonColors(
                    containerColor = palette.accent,
                    contentColor = palette.onAccent
                ),
                shape = RoundedCornerShape(8.dp),
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
            ) {
                Text(
                    text = actionLabel,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.SansSerif,
                    fontWeight = FontWeight.Medium
                )
            }
        }
    }
}
