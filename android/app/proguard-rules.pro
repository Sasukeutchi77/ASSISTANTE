# OpenJarvis Android ProGuard & R8 Optimization Rules
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable

# Application, Activities, Services & Receivers
-keep class com.openjarvis.android.JarvisApplication { *; }
-keep class com.openjarvis.android.MainActivity { *; }
-keep class * extends android.app.Service
-keep class * extends android.content.BroadcastReceiver
-keep class * extends android.app.admin.DeviceAdminReceiver
-keep class * extends android.accessibilityservice.AccessibilityService
-keep class * extends android.service.notification.NotificationListenerService
-keep class * extends android.service.voice.VoiceInteractionService
-keep class * extends android.service.voice.VoiceInteractionSessionService
-keep class * extends android.speech.RecognitionService

# Room Database, DAOs, Entities & FTS5
-keep class * extends androidx.room.RoomDatabase
-dontwarn androidx.room.paging.**
-keepclassmembers class * {
    @androidx.room.* <methods>;
}
-keep class com.openjarvis.android.storage.database.entity.** { *; }
-keep class com.openjarvis.android.automation.storage.** { *; }

# AndroidX Security Crypto & Tink
-keepclassmembers class androidx.security.crypto.** { *; }
-keep class com.google.crypto.tink.** { *; }
-dontwarn com.google.crypto.tink.**
-dontwarn com.google.errorprone.annotations.**

# OkHttp3, Okio & SSE Client
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-keep class okhttp3.** { *; }

# ML Kit Text Recognition (On-device OCR)
-keep class com.google.mlkit.** { *; }
-dontwarn com.google.mlkit.**
-dontwarn com.google.android.gms.**

# Kotlin Coroutines & JSON
-keepnames class kotlinx.coroutines.internal.MainDispatcherFactory {}
-keepnames class kotlinx.coroutines.CoroutineExceptionHandler {}
-keep class org.json.** { *; }

# OpenJarvis Engines, Config, Vision & Device Models
-keep class com.openjarvis.android.config.** { *; }
-keep class com.openjarvis.android.core.engine.** { *; }
-keep class com.openjarvis.android.device.model.** { *; }
-keep class com.openjarvis.android.vision.** { *; }

# Compose Runtime
-dontwarn androidx.compose.**
