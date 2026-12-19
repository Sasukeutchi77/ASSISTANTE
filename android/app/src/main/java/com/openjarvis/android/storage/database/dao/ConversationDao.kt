package com.openjarvis.android.storage.database.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import com.openjarvis.android.storage.database.entity.ConversationMessageEntity

@Dao
interface ConversationDao {

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertMessage(message: ConversationMessageEntity): Long

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertMessages(messages: List<ConversationMessageEntity>): List<Long>

    @Query(
        """
        SELECT * FROM conversation_messages
        WHERE sessionId = :sessionId
        ORDER BY createdAt DESC, id DESC
        LIMIT :limit
        """
    )
    suspend fun getRecentMessagesDescending(sessionId: String, limit: Int): List<ConversationMessageEntity>

    @Query(
        """
        SELECT * FROM conversation_messages
        WHERE sessionId = :sessionId
        ORDER BY createdAt ASC, id ASC
        """
    )
    suspend fun getAllMessagesAscending(sessionId: String): List<ConversationMessageEntity>

    @Query(
        """
        DELETE FROM conversation_messages
        WHERE sessionId = :sessionId
          AND id NOT IN (
              SELECT id FROM conversation_messages
              WHERE sessionId = :sessionId
              ORDER BY createdAt DESC, id DESC
              LIMIT :keepCount
          )
        """
    )
    suspend fun trimOldMessages(sessionId: String, keepCount: Int)

    @Query("DELETE FROM conversation_messages WHERE sessionId = :sessionId")
    suspend fun clearSession(sessionId: String)

    @Query("SELECT COUNT(*) FROM conversation_messages WHERE sessionId = :sessionId")
    suspend fun countSession(sessionId: String): Int
}
