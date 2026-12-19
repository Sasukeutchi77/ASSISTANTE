package com.openjarvis.android.storage.database.entity

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(
    tableName = "conversation_messages",
    indices = [Index(value = ["sessionId", "createdAt"])]
)
data class ConversationMessageEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val sessionId: String = DEFAULT_SESSION_ID,
    val role: String,
    val content: String,
    val providerUsed: String? = null,
    val modelUsed: String? = null,
    val isEncrypted: Boolean = false,
    val createdAt: Long = System.currentTimeMillis()
) {
    companion object {
        const val DEFAULT_SESSION_ID = "default_conversation"
    }
}
