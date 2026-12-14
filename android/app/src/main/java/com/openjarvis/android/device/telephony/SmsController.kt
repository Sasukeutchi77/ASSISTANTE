package com.openjarvis.android.device.telephony

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Telephony
import android.telephony.SmsManager
import androidx.core.content.ContextCompat
import com.openjarvis.android.device.contacts.ContactsController
import com.openjarvis.android.device.model.ActionResultStatus
import com.openjarvis.android.device.model.DeviceActionResult
import com.openjarvis.android.device.model.DeviceActionType
import com.openjarvis.android.logging.JarvisLogger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Controller for SMS preparation, message composition, and safe confirmed transmission.
 */
class SmsController(
    private val context: Context,
    private val contactsController: ContactsController
) {

    fun hasSmsHardware(): Boolean {
        return context.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY)
    }

    fun hasSendSmsPermission(): Boolean {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED
    }

    /**
     * Open default SMS application.
     */
    fun openSmsApp(): DeviceActionResult {
        return try {
            val intent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_DEFAULT)
                type = "vnd.android-dir/mms-sms"
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (intent.resolveActivity(context.packageManager) != null) {
                context.startActivity(intent)
            } else {
                val sendIntent = Intent(Intent.ACTION_SENDTO).apply {
                    data = Uri.parse("smsto:")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(sendIntent)
            }
            JarvisLogger.i("SmsController", "Opened default SMS application")
            DeviceActionResult(
                status = ActionResultStatus.SUCCESS,
                spokenMessage = "J'ouvre votre application de messagerie.",
                actionType = DeviceActionType.SMS
            )
        } catch (e: Exception) {
            JarvisLogger.e("SmsController", "Failed to open SMS app", e)
            DeviceActionResult(
                status = ActionResultStatus.FAILED,
                spokenMessage = "Impossible d'ouvrir l'application SMS : ${e.message}",
                actionType = DeviceActionType.SMS,
                error = e.message
            )
        }
    }

    /**
     * Prepare an SMS for a recipient with message content.
     */
    suspend fun prepareSms(recipientQuery: String, messageBody: String, autoSendIfConfirmed: Boolean = true): DeviceActionResult {
        if (!hasSmsHardware()) {
            return DeviceActionResult(
                status = ActionResultStatus.NOT_SUPPORTED,
                spokenMessage = "Cet appareil ne supporte pas l'envoi de SMS.",
                actionType = DeviceActionType.SMS,
                error = "No telephony feature"
            )
        }

        val cleanedRecipient = recipientQuery.trim()
        val isRawNumber = cleanedRecipient.replace(" ", "").replace("-", "").matches(Regex("^\\+?[0-9]{3,15}$"))
        val targetNumber: String
        val targetName: String

        if (isRawNumber) {
            targetNumber = cleanedRecipient.replace(" ", "")
            targetName = targetNumber
        } else {
            val matches = contactsController.searchContacts(cleanedRecipient)
            if (matches.isEmpty()) {
                return DeviceActionResult(
                    status = ActionResultStatus.NOT_SUPPORTED,
                    spokenMessage = "Je n'ai pas trouvé le contact \"$cleanedRecipient\" dans votre répertoire.",
                    actionType = DeviceActionType.SMS,
                    error = "Contact not found"
                )
            }

            val distinctNames = matches.map { it.displayName }.distinct()
            val normRecipient = contactsController.normalize(cleanedRecipient)
            val exactMatch = matches.firstOrNull { contactsController.normalize(it.displayName) == normRecipient }

            val contact = if (exactMatch != null) {
                exactMatch
            } else if (distinctNames.size > 1) {
                val choices = distinctNames.take(3).joinToString(", ")
                return DeviceActionResult(
                    status = ActionResultStatus.FAILED,
                    spokenMessage = "J'ai trouvé plusieurs contacts : $choices. À quel contact souhaitez-vous envoyer ce SMS ?",
                    actionType = DeviceActionType.SMS,
                    details = mapOf("multipleMatches" to distinctNames)
                )
            } else {
                matches.first()
            }

            targetNumber = contact.phoneNumber
            targetName = contact.displayName
        }

        if (autoSendIfConfirmed && hasSendSmsPermission()) {
            return DeviceActionResult(
                status = ActionResultStatus.REQUIRES_CONFIRMATION,
                spokenMessage = "Je vais envoyer le SMS suivant à $targetName : \"$messageBody\". Confirmer ?",
                actionType = DeviceActionType.SMS,
                details = mapOf(
                    "recipientName" to targetName,
                    "phoneNumber" to targetNumber,
                    "messageBody" to messageBody
                )
            )
        } else {
            // Open pre-filled SMS app composer safely
            return openSmsComposer(targetNumber, targetName, messageBody)
        }
    }

    /**
     * Open system SMS Composer pre-filled.
     */
    fun openSmsComposer(phoneNumber: String, recipientName: String, messageBody: String): DeviceActionResult {
        return try {
            val intent = Intent(Intent.ACTION_SENDTO).apply {
                data = Uri.parse("smsto:$phoneNumber")
                putExtra("sms_body", messageBody)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            JarvisLogger.i("SmsController", "Opened SMS composer for $recipientName ($phoneNumber)")
            DeviceActionResult(
                status = ActionResultStatus.SUCCESS,
                spokenMessage = "J'ai préparé votre SMS pour $recipientName dans votre application de messagerie.",
                actionType = DeviceActionType.SMS,
                details = mapOf("recipient" to recipientName, "phoneNumber" to phoneNumber, "body" to messageBody)
            )
        } catch (e: Exception) {
            JarvisLogger.e("SmsController", "Error opening SMS composer", e)
            DeviceActionResult(
                status = ActionResultStatus.FAILED,
                spokenMessage = "Erreur lors de la préparation du SMS : ${e.message}",
                actionType = DeviceActionType.SMS,
                error = e.message
            )
        }
    }

    /**
     * Send SMS directly after explicit user confirmation.
     */
    fun sendConfirmedSms(phoneNumber: String, recipientName: String, messageBody: String): DeviceActionResult {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            return openSmsComposer(phoneNumber, recipientName, messageBody)
        }

        return try {
            val smsManager: SmsManager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                context.getSystemService(SmsManager::class.java)
            } else {
                @Suppress("DEPRECATION")
                SmsManager.getDefault()
            }

            val parts = smsManager.divideMessage(messageBody)
            if (parts.size > 1) {
                smsManager.sendMultipartTextMessage(phoneNumber, null, parts, null, null)
            } else {
                smsManager.sendTextMessage(phoneNumber, null, messageBody, null, null)
            }

            JarvisLogger.i("SmsController", "Successfully sent SMS to $recipientName ($phoneNumber)")
            DeviceActionResult(
                status = ActionResultStatus.SUCCESS,
                spokenMessage = "Le SMS a été envoyé avec succès à $recipientName.",
                actionType = DeviceActionType.SMS,
                details = mapOf("recipient" to recipientName, "phoneNumber" to phoneNumber)
            )
        } catch (e: Exception) {
            JarvisLogger.e("SmsController", "Failed to transmit direct SMS", e)
            openSmsComposer(phoneNumber, recipientName, messageBody)
        }
    }

    fun hasReadSmsPermission(): Boolean {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED
    }

    /**
     * Read recent SMS inbox messages for spoken playback.
     */
    fun readInboxMessages(unreadOnly: Boolean = false, limit: Int = 5): DeviceActionResult {
        if (!hasReadSmsPermission()) {
            return DeviceActionResult(
                status = ActionResultStatus.PERMISSION_REQUIRED,
                spokenMessage = "L'autorisation de lecture des SMS (READ_SMS) est requise pour lire vos messages.",
                actionType = DeviceActionType.READ_SMS,
                requiredPermission = Manifest.permission.READ_SMS,
                error = "READ_SMS missing"
            )
        }

        return try {
            val selection = if (unreadOnly) "${Telephony.Sms.READ} = 0" else null
            val cursor = context.contentResolver.query(
                Telephony.Sms.Inbox.CONTENT_URI,
                arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE),
                selection,
                null,
                "${Telephony.Sms.DATE} DESC"
            )
            val messages = mutableListOf<Map<String, String>>()
            cursor?.use { c ->
                val addrIdx = c.getColumnIndex(Telephony.Sms.ADDRESS)
                val bodyIdx = c.getColumnIndex(Telephony.Sms.BODY)
                while (c.moveToNext() && messages.size < limit) {
                    val sender = if (addrIdx >= 0) c.getString(addrIdx) ?: "Inconnu" else "Inconnu"
                    val body = if (bodyIdx >= 0) c.getString(bodyIdx) ?: "" else ""
                    if (body.isNotBlank()) {
                        messages.add(mapOf("sender" to sender, "body" to body))
                    }
                }
            }

            if (messages.isEmpty()) {
                DeviceActionResult(
                    status = ActionResultStatus.SUCCESS,
                    spokenMessage = "Vous n'avez aucun nouveau SMS dans votre boîte de réception.",
                    actionType = DeviceActionType.READ_SMS
                )
            } else {
                val spoken = messages.joinToString(". ") { "De ${it["sender"]} : ${it["body"]}" }
                DeviceActionResult(
                    status = ActionResultStatus.SUCCESS,
                    spokenMessage = "Voici vos ${messages.size} derniers SMS : $spoken",
                    actionType = DeviceActionType.READ_SMS,
                    details = mapOf("count" to messages.size, "messages" to messages)
                )
            }
        } catch (e: Exception) {
            JarvisLogger.e("SmsController", "Failed to read SMS inbox", e)
            DeviceActionResult(
                status = ActionResultStatus.FAILED,
                spokenMessage = "Impossible de lire les SMS : ${e.message}",
                actionType = DeviceActionType.READ_SMS,
                error = e.message
            )
        }
    }

    /**
     * Prepare a scheduled SMS and request confirmation before arming timer.
     */
    suspend fun prepareScheduledSms(
        recipientQuery: String,
        messageBody: String,
        delayMinutes: Long
    ): DeviceActionResult {
        val base = prepareSms(recipientQuery, messageBody, autoSendIfConfirmed = true)
        if (base.status == ActionResultStatus.REQUIRES_CONFIRMATION) {
            val targetName = base.details["recipientName"] as? String ?: recipientQuery
            return DeviceActionResult(
                status = ActionResultStatus.REQUIRES_CONFIRMATION,
                spokenMessage = "Je programme l'envoi du SMS à $targetName dans $delayMinutes minutes : \"$messageBody\". Confirmer ?",
                actionType = DeviceActionType.SCHEDULED_SMS,
                details = base.details + mapOf("delayMinutes" to delayMinutes)
            )
        }
        return base
    }

    /**
     * Schedule confirmed SMS execution after delayMinutes.
     */
    fun scheduleConfirmedSms(
        phoneNumber: String,
        recipientName: String,
        messageBody: String,
        delayMinutes: Long
    ): DeviceActionResult {
        val safeDelayMs = delayMinutes.coerceAtLeast(1L) * 60_000L
        CoroutineScope(Dispatchers.IO).launch {
            delay(safeDelayMs)
            withContext(Dispatchers.Main) {
                sendConfirmedSms(phoneNumber, recipientName, messageBody)
            }
        }
        return DeviceActionResult(
            status = ActionResultStatus.SUCCESS,
            spokenMessage = "Parfait, le SMS pour $recipientName est programmé et partira dans $delayMinutes minutes.",
            actionType = DeviceActionType.SCHEDULED_SMS,
            details = mapOf("recipient" to recipientName, "phoneNumber" to phoneNumber, "delayMinutes" to delayMinutes)
        )
    }
}
