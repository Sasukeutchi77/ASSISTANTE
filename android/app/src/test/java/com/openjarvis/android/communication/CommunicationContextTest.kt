package com.openjarvis.android.communication

import com.openjarvis.android.communication.context.CommunicationContext
import com.openjarvis.android.communication.model.ActiveNotification
import com.openjarvis.android.communication.model.CommunicationSourceType
import com.openjarvis.android.communication.model.ContactRecord
import com.openjarvis.android.communication.model.NotificationCategory
import com.openjarvis.android.communication.model.PendingSmsDraft
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class CommunicationContextTest {

    private lateinit var context: CommunicationContext

    @Before
    fun setUp() {
        context = CommunicationContext()
    }

    @Test
    fun testUpdateSenderContext() {
        val notif = ActiveNotification(
            id = "n1",
            notificationKey = "key_123",
            notificationId = 1,
            packageName = "com.whatsapp",
            appName = "WhatsApp",
            sourceType = CommunicationSourceType.WHATSAPP,
            sender = "Alice",
            title = "Alice",
            content = "Salut !",
            timestamp = 1000L,
            category = NotificationCategory.MESSAGES
        )
        context.updateFromNotification(notif)

        assertEquals("Alice", context.lastSender.value)
        assertEquals("WhatsApp", context.lastApplication.value)
        assertEquals("key_123", context.lastNotificationKey.value)
        assertFalse(context.isExpired())
        assertEquals("Alice", context.getEffectiveSender())
    }

    @Test
    fun testActiveBatchNavigation() {
        val notifs = listOf(
            ActiveNotification("1", "key_1", 1, "com.whatsapp", "WhatsApp", CommunicationSourceType.WHATSAPP, "Alice", "Alice", "Salut !", 1000L, NotificationCategory.MESSAGES),
            ActiveNotification("2", "key_2", 2, "org.telegram.messenger", "Telegram", CommunicationSourceType.TELEGRAM, "Bob", "Bob", "Hello JARVIS", 1001L, NotificationCategory.MESSAGES),
            ActiveNotification("3", "key_3", 3, "com.google.android.apps.messaging", "Messages", CommunicationSourceType.SMS, "Charlie", "Charlie", "RDV à 14h", 1002L, NotificationCategory.MESSAGES)
        )

        context.setNotificationList(notifs)
        val first = context.getCurrentNotification()
        assertNotNull(first)
        assertEquals("Alice", first?.sender)

        val second = context.getNextNotification()
        assertNotNull(second)
        assertEquals("Bob", second?.sender)

        val third = context.getNextNotification()
        assertNotNull(third)
        assertEquals("Charlie", third?.sender)

        assertNull(context.getNextNotification())
    }

    @Test
    fun testPendingSmsDraft() {
        val draft = PendingSmsDraft(
            id = "draft_1",
            recipientQuery = "Paul",
            targetName = "Paul",
            phoneNumber = "+33612345678",
            messageBody = "Je suis en route."
        )

        context.setPendingSmsDraft(draft)
        val retrieved = context.getPendingSmsDraft()
        assertNotNull(retrieved)
        assertEquals("Paul", retrieved?.targetName)
        assertEquals("Je suis en route.", retrieved?.messageBody)

        context.clearPendingSmsDraft()
        assertNull(context.getPendingSmsDraft())
    }

    @Test
    fun testPendingHomonyms() {
        val homonyms = listOf(
            ContactRecord("1", "Paul Martin", "+33600000001"),
            ContactRecord("2", "Paul Dupont", "+33600000002")
        )

        context.setPendingHomonyms("Paul", homonyms)
        val retrieved = context.getPendingHomonyms()
        assertEquals(2, retrieved.size)
        assertEquals("Paul Martin", retrieved[0].displayName)
        assertEquals("Paul", context.getPendingHomonymQuery())

        context.clearPendingHomonyms()
        assertTrue(context.getPendingHomonyms().isEmpty())
    }
}
