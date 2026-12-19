package com.openjarvis.android.storage.database

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import com.openjarvis.android.automation.storage.AutomationDao
import com.openjarvis.android.automation.storage.AutomationEntity
import com.openjarvis.android.automation.storage.AutomationExecutionEntity
import com.openjarvis.android.storage.database.dao.ConversationDao
import com.openjarvis.android.storage.database.dao.JarvisMemoryDao
import com.openjarvis.android.storage.database.dao.MemoryDao
import com.openjarvis.android.storage.database.entity.ConversationMessageEntity
import com.openjarvis.android.storage.database.entity.DocumentEntity
import com.openjarvis.android.storage.database.entity.DocumentFtsEntity
import com.openjarvis.android.storage.database.entity.MemoryEntity
import com.openjarvis.android.storage.database.entity.MemoryFtsEntity
import com.openjarvis.android.storage.database.entity.TraceEntity

@Database(
    entities = [
        DocumentEntity::class,
        DocumentFtsEntity::class,
        TraceEntity::class,
        MemoryEntity::class,
        MemoryFtsEntity::class,
        AutomationEntity::class,
        AutomationExecutionEntity::class,
        ConversationMessageEntity::class
    ],
    version = 4,
    exportSchema = false
)
abstract class JarvisDatabase : RoomDatabase() {

    abstract fun memoryDao(): MemoryDao
    abstract fun jarvisMemoryDao(): JarvisMemoryDao
    abstract fun automationDao(): AutomationDao
    abstract fun conversationDao(): ConversationDao

    companion object {
        @Volatile
        private var INSTANCE: JarvisDatabase? = null

        val MIGRATION_3_4 = object : Migration(3, 4) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `conversation_messages` (
                        `id` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                        `sessionId` TEXT NOT NULL,
                        `role` TEXT NOT NULL,
                        `content` TEXT NOT NULL,
                        `providerUsed` TEXT,
                        `modelUsed` TEXT,
                        `isEncrypted` INTEGER NOT NULL,
                        `createdAt` INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_conversation_messages_sessionId_createdAt` ON `conversation_messages` (`sessionId`, `createdAt`)"
                )
            }
        }

        fun getInstance(context: Context): JarvisDatabase {
            return INSTANCE ?: synchronized(this) {
                val instance = Room.databaseBuilder(
                    context.applicationContext,
                    JarvisDatabase::class.java,
                    "jarvis_memory.db"
                )
                    .addMigrations(MIGRATION_3_4)
                    .fallbackToDestructiveMigration(dropAllTables = true)
                    .build()
                INSTANCE = instance
                instance
            }
        }
    }
}
