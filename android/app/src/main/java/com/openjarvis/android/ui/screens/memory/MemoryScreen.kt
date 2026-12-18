package com.openjarvis.android.ui.screens.memory

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.DeleteSweep
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Security
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FloatingActionButton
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.storage.database.entity.DocumentEntity
import com.openjarvis.android.storage.database.entity.MemoryCategory
import com.openjarvis.android.ui.components.jarvisHudBackdrop
import com.openjarvis.android.ui.theme.OpenJarvisThemeColors
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun MemoryScreen() {
    val palette = OpenJarvisThemeColors.current
    val memoryManager = JarvisApplication.instance.personalMemoryManager
    val configManager = JarvisApplication.instance.configManager

    val appConfig by configManager.config.collectAsState()
    val isMemoryActive = appConfig.memoryEnabled

    val allMemories by memoryManager.observeAllMemories().collectAsState(initial = emptyList())
    val memoryCount by memoryManager.observeMemoryCount().collectAsState(initial = 0)

    val scope = rememberCoroutineScope()

    var searchQuery by remember { mutableStateOf("") }
    var selectedCategoryFilter by remember { mutableStateOf<MemoryCategory?>(null) }

    var showAddDialog by remember { mutableStateOf(false) }
    var editingDocument by remember { mutableStateOf<DocumentEntity?>(null) }
    var showClearAllConfirmDialog by remember { mutableStateOf(false) }

    val filteredMemories = allMemories.filter { doc ->
        val matchesCategory = selectedCategoryFilter == null || doc.category == selectedCategoryFilter?.name
        val matchesSearch = if (searchQuery.isBlank()) true else {
            doc.content.contains(searchQuery, ignoreCase = true) ||
                doc.source.contains(searchQuery, ignoreCase = true) ||
                doc.category.contains(searchQuery, ignoreCase = true)
        }
        matchesCategory && matchesSearch
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .jarvisHudBackdrop(palette.bgPrimary)
            .navigationBarsPadding()
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(16.dp)
        ) {
            // Header Card matching Web MemoryPage.tsx
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = palette.surface),
                border = BorderStroke(1.dp, palette.border)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .padding(end = 8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .size(40.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(palette.bgSecondary)
                                .border(1.dp, palette.border, RoundedCornerShape(10.dp)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Default.Psychology,
                                contentDescription = null,
                                tint = palette.accent
                            )
                        }
                        Spacer(modifier = Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Mémoire contextuelle",
                                color = palette.text,
                                fontFamily = FontFamily.SansSerif,
                                fontSize = 16.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = if (isMemoryActive) "$memoryCount souvenir(s) enregistré(s) sur l'appareil" else "Mémoire en pause",
                                color = if (isMemoryActive) palette.textSecondary else palette.error,
                                fontFamily = FontFamily.SansSerif,
                                fontSize = 12.sp
                            )
                        }
                    }

                    Switch(
                        checked = isMemoryActive,
                        onCheckedChange = { active ->
                            scope.launch {
                                memoryManager.setMemoryEnabled(active)
                            }
                        },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = Color.White,
                            checkedTrackColor = palette.accent,
                            uncheckedThumbColor = palette.textSecondary,
                            uncheckedTrackColor = palette.bgTertiary,
                            uncheckedBorderColor = palette.border
                        )
                    )
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            // Search Bar & Wipe Action
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = { searchQuery = it },
                    placeholder = { Text("Rechercher dans les souvenirs...", fontSize = 13.sp) },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = "Rechercher", tint = palette.textTertiary) },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = palette.accent,
                        unfocusedBorderColor = palette.inputBorder,
                        focusedContainerColor = palette.inputBg,
                        unfocusedContainerColor = palette.inputBg,
                        focusedTextColor = palette.text,
                        unfocusedTextColor = palette.text,
                        cursorColor = palette.accent
                    ),
                    singleLine = true
                )

                Spacer(modifier = Modifier.width(8.dp))

                IconButton(
                    onClick = { showClearAllConfirmDialog = true },
                    modifier = Modifier
                        .size(48.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(palette.error.copy(alpha = 0.12f))
                        .border(1.dp, palette.error.copy(alpha = 0.3f), RoundedCornerShape(12.dp))
                ) {
                    Icon(
                        imageVector = Icons.Default.DeleteSweep,
                        contentDescription = "Tout effacer",
                        tint = palette.error
                    )
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            // Category Filter Chips
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                item {
                    CategoryChip(
                        label = "Tous",
                        isSelected = selectedCategoryFilter == null,
                        onClick = { selectedCategoryFilter = null }
                    )
                }
                items(MemoryCategory.values()) { cat ->
                    val label = when (cat) {
                        MemoryCategory.PREFERENCE -> "Préférences"
                        MemoryCategory.HABIT -> "Habitudes"
                        MemoryCategory.IMPORTANT_FACT -> "Faits importants"
                        MemoryCategory.USER_PROFILE -> "Profil"
                        MemoryCategory.CONVERSATION_CONTEXT -> "Contexte"
                        MemoryCategory.AUTOMATION_NOTE -> "Routines"
                    }
                    CategoryChip(
                        label = label,
                        isSelected = selectedCategoryFilter == cat,
                        onClick = {
                            selectedCategoryFilter = if (selectedCategoryFilter == cat) null else cat
                        }
                    )
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            // List of Memories
            if (filteredMemories.isEmpty()) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentAlignment = Alignment.Center
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(
                            imageVector = Icons.Default.Psychology,
                            contentDescription = null,
                            tint = palette.textTertiary,
                            modifier = Modifier.size(44.dp)
                        )
                        Spacer(modifier = Modifier.height(8.dp))
                        Text(
                            text = if (searchQuery.isNotBlank()) "Aucun souvenir trouvé pour cette recherche" else "Aucun souvenir enregistré",
                            color = palette.textSecondary,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 13.sp
                        )
                    }
                }
            } else {
                LazyColumn(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    items(filteredMemories, key = { it.id }) { doc ->
                        MemoryItemCard(
                            document = doc,
                            onEdit = { editingDocument = doc },
                            onDelete = {
                                scope.launch {
                                    memoryManager.deleteMemory(doc.id)
                                }
                            }
                        )
                    }
                }
            }
        }

        // Floating Action Button
        FloatingActionButton(
            onClick = { showAddDialog = true },
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(20.dp),
            containerColor = palette.accent,
            contentColor = palette.onAccent
        ) {
            Icon(Icons.Default.Add, contentDescription = "Ajouter un souvenir")
        }
    }

    if (showAddDialog) {
        MemoryEditDialog(
            title = "Nouveau souvenir",
            initialContent = "",
            initialCategory = MemoryCategory.IMPORTANT_FACT,
            onDismiss = { showAddDialog = false },
            onConfirm = { content, category, isSensitive ->
                scope.launch {
                    memoryManager.recordMemory(
                        content = content,
                        source = "Entrée Manuelle Utilisateur",
                        category = category,
                        isSensitive = isSensitive
                    )
                    showAddDialog = false
                }
            }
        )
    }

    editingDocument?.let { doc ->
        val currentCategory = try {
            MemoryCategory.valueOf(doc.category)
        } catch (_: Exception) {
            MemoryCategory.IMPORTANT_FACT
        }

        MemoryEditDialog(
            title = "Modifier le souvenir",
            initialContent = doc.content,
            initialCategory = currentCategory,
            isEditing = true,
            onDismiss = { editingDocument = null },
            onConfirm = { newContent, newCategory, _ ->
                scope.launch {
                    memoryManager.updateMemory(
                        id = doc.id,
                        content = newContent,
                        category = newCategory
                    )
                    editingDocument = null
                }
            }
        )
    }

    if (showClearAllConfirmDialog) {
        AlertDialog(
            onDismissRequest = { showClearAllConfirmDialog = false },
            title = {
                Text(
                    text = "Effacer toute la mémoire ?",
                    color = palette.text,
                    fontFamily = FontFamily.SansSerif,
                    fontWeight = FontWeight.SemiBold
                )
            },
            text = {
                Text(
                    "Cette action supprimera définitivement tous les souvenirs, préférences et contextes enregistrés sur l'appareil. Êtes-vous certain ?",
                    color = palette.textSecondary,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 13.sp
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        scope.launch {
                            memoryManager.clearAllMemory()
                            showClearAllConfirmDialog = false
                        }
                    }
                ) {
                    Text("Tout effacer", color = palette.error, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showClearAllConfirmDialog = false }) {
                    Text("Annuler", color = palette.accent)
                }
            },
            containerColor = palette.surface
        )
    }
}

@Composable
fun CategoryChip(
    label: String,
    isSelected: Boolean,
    onClick: () -> Unit
) {
    val palette = OpenJarvisThemeColors.current
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (isSelected) palette.accentSubtle else palette.surface)
            .border(
                1.dp,
                if (isSelected) palette.accent else palette.border,
                RoundedCornerShape(8.dp)
            )
            .clickable { onClick() }
            .padding(horizontal = 12.dp, vertical = 6.dp)
    ) {
        Text(
            text = label,
            fontFamily = FontFamily.SansSerif,
            fontSize = 12.sp,
            fontWeight = if (isSelected) FontWeight.Medium else FontWeight.Normal,
            color = if (isSelected) palette.accent else palette.textSecondary
        )
    }
}

@Composable
fun MemoryItemCard(
    document: DocumentEntity,
    onEdit: () -> Unit,
    onDelete: () -> Unit
) {
    val palette = OpenJarvisThemeColors.current
    val dateFormatted = remember(document.updatedAt) {
        SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.FRENCH).format(Date(document.updatedAt))
    }

    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = palette.surface),
        border = BorderStroke(1.dp, palette.border)
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .padding(end = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(palette.accentSubtle)
                            .border(1.dp, palette.border, RoundedCornerShape(6.dp))
                            .padding(horizontal = 7.dp, vertical = 3.dp)
                    ) {
                        Text(
                            text = document.category.replace("_", " "),
                            color = palette.accent,
                            fontFamily = FontFamily.SansSerif,
                            fontSize = 10.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                    if (document.isEncrypted) {
                        Spacer(modifier = Modifier.width(6.dp))
                        Icon(
                            imageVector = Icons.Default.Security,
                            contentDescription = "Chiffré",
                            tint = palette.success,
                            modifier = Modifier.size(13.dp)
                        )
                    }
                }

                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = dateFormatted,
                        color = palette.textTertiary,
                        fontFamily = FontFamily.SansSerif,
                        fontSize = 10.sp
                    )
                    Spacer(modifier = Modifier.width(4.dp))
                    IconButton(
                        onClick = onEdit,
                        modifier = Modifier.size(32.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Edit,
                            contentDescription = "Modifier",
                            tint = palette.textSecondary,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                    IconButton(
                        onClick = onDelete,
                        modifier = Modifier.size(32.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Delete,
                            contentDescription = "Supprimer",
                            tint = palette.error,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(8.dp))

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(palette.bgSecondary)
                    .border(1.dp, palette.borderSubtle, RoundedCornerShape(8.dp))
                    .padding(10.dp)
            ) {
                Text(
                    text = document.content,
                    color = palette.text,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 13.sp,
                    lineHeight = 19.sp
                )
            }

            Spacer(modifier = Modifier.height(6.dp))

            Text(
                text = "Source : ${document.source}",
                color = palette.textTertiary,
                fontFamily = FontFamily.SansSerif,
                fontSize = 10.sp
            )
        }
    }
}

@Composable
fun MemoryEditDialog(
    title: String,
    initialContent: String,
    initialCategory: MemoryCategory,
    isEditing: Boolean = false,
    onDismiss: () -> Unit,
    onConfirm: (content: String, category: MemoryCategory, isSensitive: Boolean) -> Unit
) {
    val palette = OpenJarvisThemeColors.current
    var content by remember { mutableStateOf(initialContent) }
    var selectedCategory by remember { mutableStateOf(initialCategory) }
    var isSensitive by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Text(
                text = title,
                color = palette.text,
                fontFamily = FontFamily.SansSerif,
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold
            )
        },
        text = {
            Column {
                Text(
                    text = "Catégorie :",
                    color = palette.textSecondary,
                    fontFamily = FontFamily.SansSerif,
                    fontSize = 11.sp
                )
                Spacer(modifier = Modifier.height(6.dp))
                LazyRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    items(MemoryCategory.values()) { cat ->
                        val isSel = selectedCategory == cat
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (isSel) palette.accentSubtle else palette.bgSecondary)
                                .border(1.dp, if (isSel) palette.accent else palette.border, RoundedCornerShape(8.dp))
                                .clickable { selectedCategory = cat }
                                .padding(horizontal = 8.dp, vertical = 5.dp)
                        ) {
                            Text(
                                text = cat.name.replace("_", " "),
                                fontSize = 10.sp,
                                fontFamily = FontFamily.SansSerif,
                                color = if (isSel) palette.accent else palette.textSecondary
                            )
                        }
                    }
                }

                Spacer(modifier = Modifier.height(12.dp))

                OutlinedTextField(
                    value = content,
                    onValueChange = { content = it },
                    placeholder = { Text("Contenu du souvenir ou fait à mémoriser...", fontSize = 12.sp) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(120.dp),
                    shape = RoundedCornerShape(10.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = palette.accent,
                        unfocusedBorderColor = palette.inputBorder,
                        focusedContainerColor = palette.inputBg,
                        unfocusedContainerColor = palette.inputBg,
                        focusedTextColor = palette.text,
                        unfocusedTextColor = palette.text,
                        cursorColor = palette.accent
                    ),
                    maxLines = 5
                )

                if (!isEditing) {
                    Spacer(modifier = Modifier.height(10.dp))
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Switch(
                            checked = isSensitive,
                            onCheckedChange = { isSensitive = it },
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = Color.White,
                                checkedTrackColor = palette.accent,
                                uncheckedThumbColor = palette.textSecondary,
                                uncheckedTrackColor = palette.bgTertiary,
                                uncheckedBorderColor = palette.border
                            )
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = "Donnée confidentielle (chiffrée)",
                            fontSize = 11.sp,
                            fontFamily = FontFamily.SansSerif,
                            color = palette.textSecondary
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    if (content.isNotBlank()) {
                        onConfirm(content.trim(), selectedCategory, isSensitive)
                    }
                }
            ) {
                Text("Enregistrer", color = palette.accent, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Annuler", color = palette.textSecondary)
            }
        },
        containerColor = palette.surface
    )
}
