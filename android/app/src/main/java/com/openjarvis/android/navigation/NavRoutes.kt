package com.openjarvis.android.navigation

sealed class Screen(val route: String, val title: String) {
    object VoiceHud : Screen("voice_hud", "Assistant")
    object Chat : Screen("chat", "Discussion")
    object Communications : Screen("communications", "Messages & Appels")
    object ScreenVision : Screen("screen_vision", "Screen Vision")
    object Automations : Screen("automations", "Routines & Tâches")
    object Memory : Screen("memory", "Mémoire")
    object DeviceHub : Screen("device_hub", "Téléphone")
    object Settings : Screen("settings", "Paramètres")
}
