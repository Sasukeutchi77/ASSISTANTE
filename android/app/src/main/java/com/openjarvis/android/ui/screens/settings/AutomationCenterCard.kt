package com.openjarvis.android.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccessTime
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.BatteryChargingFull
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Power
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.automation.model.ActionType
import com.openjarvis.android.automation.model.Automation
import com.openjarvis.android.automation.model.AutomationAction
import com.openjarvis.android.automation.model.AutomationTrigger
import com.openjarvis.android.automation.model.ExecutionResult
import com.openjarvis.android.automation.model.ExecutionStatus
import com.openjarvis.android.automation.model.RepeatPattern
import com.openjarvis.android.automation.model.TriggerType
import com.openjarvis.android.ui.theme.OpenJarvisThemeColors
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun AutomationCenterCard(
    modifier: Modifier = Modifier
) {
    val palette = OpenJarvisThemeColors.current
    val app = JarvisApplication.instance
    val automationManager = app.automationManager
    val scope = rememberCoroutineScope()

    val automations by automationManager.observeAllAutomations().collectAsState(initial = emptyList())
    val executionHistory by automationManager.observeRecentExecutions(30).collectAsState(initial = emptyList())
    val pendingConfirmation by automationManager.pendingConfirmation.collectAsState()

    var showCreateDialog by remember { mutableStateOf(false) }
    var showHistoryDialog by remember { mutableStateOf(false) }
    var selectedFilter by remember { mutableStateOf("TOUS") }
    var testResultBanner by remember { mutableStateOf<String?>(null) }

    val filteredAutomations = remember(automations, selectedFilter) {
        when (selectedFilter) {
            "TIME" -> automations.filter { it.trigger.type == TriggerType.TIME_TRIGGER || it.trigger.type == TriggerType.DATE_TRIGGER }
            "EVENTS" -> automations.filter { it.trigger.type == TriggerType.BATTERY_TRIGGER || it.trigger.type == TriggerType.CHARGING_TRIGGER || it.trigger.type == TriggerType.NOTIFICATION_TRIGGER }
            "SYSTEM" -> automations.filter { it.isSystem }
            else -> automations
        }
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(palette.surface)
            .border(1.dp, palette.border, RoundedCornerShape(14.dp))
            .padding(16.dp)
    ) {
        // Header
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .weight(1f)
                    .padding(end = 8.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.accentSubtle)
                        .border(1.dp, palette.border, RoundedCornerShape(10.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Default.Schedule,
                        contentDescription = "Routines",
                        tint = palette.accent,
                        modifier = Modifier.size(18.dp)
                    )
                }
                Spacer(modifier = Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Routines & tâches",
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = "${automations.count { it.enabled }} actives / ${automations.size} routines",
                        color = palette.textSecondary,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 11.sp
                    )
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                IconButton(
                    onClick = { showHistoryDialog = true },
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.History,
                        contentDescription = "Historique",
                        tint = palette.textSecondary,
                        modifier = Modifier.size(18.dp)
                    )
                }
                IconButton(
                    onClick = { showCreateDialog = true },
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Add,
                        contentDescription = "Créer",
                        tint = palette.accent,
                        modifier = Modifier.size(20.dp)
                    )
                }
            }
        }

        // Test Result Banner
        testResultBanner?.let { msg ->
            Spacer(modifier = Modifier.height(10.dp))
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(palette.accentSubtle)
                    .border(1.dp, palette.accent.copy(alpha = 0.35f), RoundedCornerShape(8.dp))
                    .padding(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = msg,
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 11.sp,
                        modifier = Modifier
                            .weight(1f)
                            .padding(end = 6.dp)
                    )
                    IconButton(
                        onClick = { testResultBanner = null },
                        modifier = Modifier.size(20.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = "Fermer",
                            tint = palette.textSecondary,
                            modifier = Modifier.size(14.dp)
                        )
                    }
                }
            }
        }

        // Pending Sensitive Confirmation Banner
        pendingConfirmation?.let { conf ->
            Spacer(modifier = Modifier.height(10.dp))
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(palette.warning.copy(alpha = 0.12f))
                    .border(1.dp, palette.warning.copy(alpha = 0.45f), RoundedCornerShape(10.dp))
                    .padding(12.dp)
            ) {
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = Icons.Default.Warning,
                            contentDescription = null,
                            tint = palette.warning,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = "Autorisation requise",
                            color = palette.warning,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = conf.prompt,
                        color = palette.text,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 12.sp
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.End, modifier = Modifier.fillMaxWidth()) {
                        TextButton(
                            onClick = { automationManager.engine.dismissPendingConfirmation() },
                            colors = ButtonDefaults.textButtonColors(contentColor = palette.textSecondary)
                        ) {
                            Text("Refuser", fontSize = 11.sp)
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        Button(
                            onClick = {
                                scope.launch { conf.onConfirm.invoke() }
                            },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = palette.warning,
                                contentColor = Color.White
                            ),
                            shape = RoundedCornerShape(8.dp),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                        ) {
                            Text("Autoriser", fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Filter Chips Row
        LazyRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            val filters = listOf(
                "TOUS" to "Toutes",
                "TIME" to "Planifiées",
                "EVENTS" to "Événements",
                "SYSTEM" to "Système"
            )
            items(filters) { (key, label) ->
                val isSelected = selectedFilter == key
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (isSelected) palette.accentSubtle else palette.bgSecondary)
                        .border(1.dp, if (isSelected) palette.accent else palette.border, RoundedCornerShape(8.dp))
                        .clickable { selectedFilter = key }
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                ) {
                    Text(
                        text = label,
                        color = if (isSelected) palette.accent else palette.textSecondary,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 11.sp,
                        fontWeight = if (isSelected) FontWeight.Medium else FontWeight.Normal
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Automations List
        if (filteredAutomations.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 16.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "Aucune automatisation dans cette catégorie.",
                    color = palette.textSecondary,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 12.sp
                )
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                filteredAutomations.forEach { auto ->
                    AutomationItemRow(
                        automation = auto,
                        onToggle = { enable ->
                            scope.launch { automationManager.toggleAutomation(auto.id, enable) }
                        },
                        onTest = {
                            scope.launch {
                                val res = automationManager.testAutomation(auto.id)
                                testResultBanner = "Test [${auto.name}] : ${res?.status?.frenchLabel ?: "Terminé"}"
                            }
                        },
                        onDelete = {
                            scope.launch { automationManager.deleteAutomation(auto.id) }
                        }
                    )
                }
            }
        }
    }

    if (showCreateDialog) {
        CreateAutomationDialog(
            onDismiss = { showCreateDialog = false },
            onCreate = { newAuto ->
                scope.launch {
                    val (success, err) = automationManager.createOrUpdateAutomation(newAuto)
                    if (success) {
                        showCreateDialog = false
                    } else {
                        testResultBanner = "Erreur : $err"
                    }
                }
            }
        )
    }

    if (showHistoryDialog) {
        AutomationHistoryDialog(
            history = executionHistory,
            onDismiss = { showHistoryDialog = false },
            onClear = {
                scope.launch { automationManager.clearExecutionHistory() }
            }
        )
    }
}

@Composable
fun AutomationItemRow(
    automation: Automation,
    onToggle: (Boolean) -> Unit,
    onTest: () -> Unit,
    onDelete: () -> Unit
) {
    val palette = OpenJarvisThemeColors.current

    val triggerIcon = when (automation.trigger.type) {
        TriggerType.TIME_TRIGGER, TriggerType.DATE_TRIGGER -> Icons.Default.AccessTime
        TriggerType.BATTERY_TRIGGER -> Icons.Default.BatteryChargingFull
        TriggerType.CHARGING_TRIGGER -> Icons.Default.Power
        TriggerType.NOTIFICATION_TRIGGER -> Icons.Default.Notifications
        TriggerType.VOICE_TRIGGER -> Icons.Default.Mic
        else -> Icons.Default.Bolt
    }

    val sdf = remember { SimpleDateFormat("HH:mm", Locale.getDefault()) }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(palette.bgSecondary)
            .border(1.dp, palette.borderSubtle, RoundedCornerShape(10.dp))
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            modifier = Modifier
                .weight(1f)
                .padding(end = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = triggerIcon,
                contentDescription = null,
                tint = if (automation.enabled) palette.accent else palette.textTertiary,
                modifier = Modifier.size(18.dp)
            )
            Spacer(modifier = Modifier.width(10.dp))
            Column {
                Text(
                    text = automation.name,
                    color = palette.text,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium
                )
                Text(
                    text = automation.description.ifBlank {
                        "Déclencheur : ${automation.trigger.type.frenchLabel}"
                    },
                    color = palette.textSecondary,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 11.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (automation.lastRun != null) {
                    Text(
                        text = "Dernière exécution : ${sdf.format(Date(automation.lastRun))} (${automation.runCount} fois)",
                        color = palette.accent,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 10.sp
                    )
                }
            }
        }

        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(
                onClick = onTest,
                modifier = Modifier.size(28.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.PlayArrow,
                    contentDescription = "Tester",
                    tint = palette.accent,
                    modifier = Modifier.size(16.dp)
                )
            }

            Switch(
                checked = automation.enabled,
                onCheckedChange = onToggle,
                colors = SwitchDefaults.colors(
                    checkedThumbColor = Color.White,
                    checkedTrackColor = palette.accent,
                    uncheckedThumbColor = palette.textSecondary,
                    uncheckedTrackColor = palette.bgTertiary,
                    uncheckedBorderColor = palette.border
                ),
                modifier = Modifier.size(width = 44.dp, height = 26.dp)
            )

            if (!automation.isSystem) {
                Spacer(modifier = Modifier.width(4.dp))
                IconButton(
                    onClick = onDelete,
                    modifier = Modifier.size(28.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Delete,
                        contentDescription = "Supprimer",
                        tint = palette.error,
                        modifier = Modifier.size(15.dp)
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CreateAutomationDialog(
    onDismiss: () -> Unit,
    onCreate: (Automation) -> Unit
) {
    val palette = OpenJarvisThemeColors.current
    var name by remember { mutableStateOf("") }
    var triggerType by remember { mutableStateOf(TriggerType.TIME_TRIGGER) }
    var timeOfDay by remember { mutableStateOf("08:00") }
    var batteryThreshold by remember { mutableStateOf("20") }
    var actionType by remember { mutableStateOf(ActionType.SPEAK) }
    var spokenMessage by remember { mutableStateOf("") }
    var notificationTitle by remember { mutableStateOf("Assistant") }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = palette.accent,
        unfocusedBorderColor = palette.inputBorder,
        focusedContainerColor = palette.inputBg,
        unfocusedContainerColor = palette.inputBg,
        focusedTextColor = palette.text,
        unfocusedTextColor = palette.text,
        cursorColor = palette.accent
    )

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.surface,
        title = {
            Text(
                text = "Créer une automatisation",
                color = palette.text,
                fontFamily = FontFamily.SansSerif,
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold
            )
        },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Nom de la routine", fontSize = 11.sp) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    colors = fieldColors
                )

                Text(
                    text = "Déclencheur :",
                    color = palette.text,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    listOf(
                        TriggerType.TIME_TRIGGER to "Heure",
                        TriggerType.BATTERY_TRIGGER to "Batterie",
                        TriggerType.CHARGING_TRIGGER to "Charge"
                    ).forEach { (type, label) ->
                        val selected = triggerType == type
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (selected) palette.accentSubtle else palette.bgSecondary)
                                .border(1.dp, if (selected) palette.accent else palette.border, RoundedCornerShape(8.dp))
                                .clickable { triggerType = type }
                                .padding(horizontal = 10.dp, vertical = 5.dp)
                        ) {
                            Text(
                                text = label,
                                color = if (selected) palette.accent else palette.textSecondary,
                                fontSize = 11.sp,
                                fontFamily = FontFamily.SansSerif
                            )
                        }
                    }
                }

                if (triggerType == TriggerType.TIME_TRIGGER) {
                    OutlinedTextField(
                        value = timeOfDay,
                        onValueChange = { timeOfDay = it },
                        label = { Text("Heure (HH:mm)", fontSize = 11.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        colors = fieldColors
                    )
                } else if (triggerType == TriggerType.BATTERY_TRIGGER) {
                    OutlinedTextField(
                        value = batteryThreshold,
                        onValueChange = { batteryThreshold = it },
                        label = { Text("Seuil batterie (%)", fontSize = 11.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        colors = fieldColors
                    )
                }

                Text(
                    text = "Action :",
                    color = palette.text,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    listOf(
                        ActionType.SPEAK to "Message vocal",
                        ActionType.START_BRIEFING to "Briefing",
                        ActionType.SHOW_NOTIFICATION to "Notification"
                    ).forEach { (type, label) ->
                        val selected = actionType == type
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (selected) palette.accentSubtle else palette.bgSecondary)
                                .border(1.dp, if (selected) palette.accent else palette.border, RoundedCornerShape(8.dp))
                                .clickable { actionType = type }
                                .padding(horizontal = 10.dp, vertical = 5.dp)
                        ) {
                            Text(
                                text = label,
                                color = if (selected) palette.accent else palette.textSecondary,
                                fontSize = 11.sp,
                                fontFamily = FontFamily.SansSerif
                            )
                        }
                    }
                }

                if (actionType == ActionType.SPEAK) {
                    OutlinedTextField(
                        value = spokenMessage,
                        onValueChange = { spokenMessage = it },
                        label = { Text("Message vocal à synthétiser", fontSize = 11.sp) },
                        modifier = Modifier.fillMaxWidth(),
                        colors = fieldColors
                    )
                } else if (actionType == ActionType.SHOW_NOTIFICATION) {
                    OutlinedTextField(
                        value = notificationTitle,
                        onValueChange = { notificationTitle = it },
                        label = { Text("Titre de la notification", fontSize = 11.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        colors = fieldColors
                    )
                    OutlinedTextField(
                        value = spokenMessage,
                        onValueChange = { spokenMessage = it },
                        label = { Text("Corps de la notification", fontSize = 11.sp) },
                        modifier = Modifier.fillMaxWidth(),
                        colors = fieldColors
                    )
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val trigger = when (triggerType) {
                        TriggerType.TIME_TRIGGER -> AutomationTrigger(
                            type = TriggerType.TIME_TRIGGER,
                            timeOfDay = timeOfDay,
                            repeatPattern = RepeatPattern.DAILY
                        )
                        TriggerType.BATTERY_TRIGGER -> AutomationTrigger(
                            type = TriggerType.BATTERY_TRIGGER,
                            batteryThreshold = batteryThreshold.toIntOrNull() ?: 20,
                            batteryTriggerBelow = true
                        )
                        TriggerType.CHARGING_TRIGGER -> AutomationTrigger(
                            type = TriggerType.CHARGING_TRIGGER,
                            isCharging = true
                        )
                        else -> AutomationTrigger(type = TriggerType.MANUAL_TRIGGER)
                    }

                    val action = AutomationAction(
                        type = actionType,
                        message = spokenMessage.ifBlank { null },
                        notificationTitle = notificationTitle.ifBlank { "Assistant" },
                        notificationBody = spokenMessage.ifBlank { "Rappel de routine" }
                    )

                    val auto = Automation(
                        name = name.ifBlank { "Routine personnalisée" },
                        description = "Déclenché par ${triggerType.frenchLabel}",
                        enabled = true,
                        trigger = trigger,
                        actions = listOf(action)
                    )
                    onCreate(auto)
                },
                colors = ButtonDefaults.buttonColors(
                    containerColor = palette.accent,
                    contentColor = palette.onAccent
                )
            ) {
                Text("Enregistrer", fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Annuler", color = palette.textSecondary)
            }
        }
    )
}

@Composable
fun AutomationHistoryDialog(
    history: List<ExecutionResult>,
    onDismiss: () -> Unit,
    onClear: () -> Unit
) {
    val palette = OpenJarvisThemeColors.current
    val sdf = remember { SimpleDateFormat("dd/MM HH:mm:ss", Locale.getDefault()) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.surface,
        title = {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "Journal d'exécution",
                    color = palette.text,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold
                )
                if (history.isNotEmpty()) {
                    TextButton(onClick = onClear) {
                        Text("Effacer", color = palette.error, fontSize = 11.sp)
                    }
                }
            }
        },
        text = {
            if (history.isEmpty()) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(120.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "Aucune exécution enregistrée.",
                        color = palette.textSecondary,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 12.sp
                    )
                }
            } else {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(280.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    items(history) { item ->
                        val statusColor = when (item.status) {
                            ExecutionStatus.SUCCESS -> palette.success
                            ExecutionStatus.SKIPPED -> palette.warning
                            ExecutionStatus.PENDING_CONFIRMATION -> palette.accent
                            else -> palette.error
                        }

                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(palette.bgSecondary)
                                .border(1.dp, palette.borderSubtle, RoundedCornerShape(8.dp))
                                .padding(10.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = item.automationName,
                                    color = palette.text,
                                    fontFamily = FontFamily.SansSerif,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium
                                )
                                Text(
                                    text = item.status.frenchLabel,
                                    color = statusColor,
                                    fontFamily = FontFamily.SansSerif,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            Spacer(modifier = Modifier.height(2.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(
                                    text = "Déclencheur : ${item.trigger.frenchLabel}",
                                    color = palette.textSecondary,
                                    fontSize = 10.sp
                                )
                                Text(
                                    text = "${sdf.format(Date(item.timestamp))} (${item.durationMs}ms)",
                                    color = palette.textTertiary,
                                    fontSize = 10.sp
                                )
                            }
                            if (!item.spokenMessage.isNullOrBlank()) {
                                Spacer(modifier = Modifier.height(3.dp))
                                Text(
                                    text = "« ${item.spokenMessage} »",
                                    color = palette.accent,
                                    fontSize = 10.sp
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = onDismiss,
                colors = ButtonDefaults.buttonColors(
                    containerColor = palette.accent,
                    contentColor = palette.onAccent
                )
            ) {
                Text("Fermer", fontWeight = FontWeight.Medium)
            }
        }
    )
}
