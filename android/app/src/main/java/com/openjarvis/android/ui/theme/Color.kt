package com.openjarvis.android.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

@Immutable
data class OpenJarvisPalette(
    val isDark: Boolean,
    val bgPrimary: Color,
    val bgSecondary: Color,
    val bgTertiary: Color,
    val sidebar: Color,
    val surface: Color,
    val surfaceElevated: Color,
    val border: Color,
    val borderSubtle: Color,
    val text: Color,
    val textSecondary: Color,
    val textTertiary: Color,
    val accent: Color,
    val accentHover: Color,
    val accentSubtle: Color,
    val onAccent: Color,
    val success: Color,
    val warning: Color,
    val error: Color,
    val inputBg: Color,
    val inputBorder: Color,
    val userBubble: Color,
    val hologramBackdrop: Color
)

/** 1:1 parity with Web `:root` Obsidian Dark Theme (`src/index.css`) */
val ObsidianDarkPalette = OpenJarvisPalette(
    isDark = true,
    bgPrimary = Color(0xFF0B0E14),
    bgSecondary = Color(0xFF151A24),
    bgTertiary = Color(0xFF1C2330),
    sidebar = Color(0xFF0E1219),
    surface = Color(0xFF121720),
    surfaceElevated = Color(0xFF171D28),
    border = Color(0xFF232B3A),
    borderSubtle = Color(0xFF1A212E),
    text = Color(0xFFF1F5F9),
    textSecondary = Color(0xFF94A3B8),
    textTertiary = Color(0xFF64748B),
    accent = Color(0xFF0EA5E9),
    accentHover = Color(0xFF38BDF8),
    accentSubtle = Color(0xFF0EA5E9).copy(alpha = 0.12f),
    onAccent = Color.White,
    success = Color(0xFF10B981),
    warning = Color(0xFFF59E0B),
    error = Color(0xFFEF4444),
    inputBg = Color(0xFF121720),
    inputBorder = Color(0xFF283244),
    userBubble = Color(0xFF0284C7),
    hologramBackdrop = Color(0xFF090D14)
)

/** 1:1 parity with Web `html.light` Crisp Mineral Light Theme (`src/index.css`) */
val MineralLightPalette = OpenJarvisPalette(
    isDark = false,
    bgPrimary = Color(0xFFF6F7F9),
    bgSecondary = Color(0xFFEEF1F5),
    bgTertiary = Color(0xFFE3E7EE),
    sidebar = Color(0xFFFFFFFF),
    surface = Color(0xFFFFFFFF),
    surfaceElevated = Color(0xFFFFFFFF),
    border = Color(0xFFE1E5ED),
    borderSubtle = Color(0xFFEDF0F5),
    text = Color(0xFF0F172A),
    textSecondary = Color(0xFF475569),
    textTertiary = Color(0xFF64748B),
    accent = Color(0xFF0284C7),
    accentHover = Color(0xFF0369A1),
    accentSubtle = Color(0xFF0284C7).copy(alpha = 0.09f),
    onAccent = Color.White,
    success = Color(0xFF059669),
    warning = Color(0xFFD97706),
    error = Color(0xFFDC2626),
    inputBg = Color(0xFFFFFFFF),
    inputBorder = Color(0xFFD4DCE6),
    userBubble = Color(0xFF0284C7),
    hologramBackdrop = Color(0xFF090D14)
)

// Core & Hologram accents (shared by 60fps Hologram canvas & legacy callers)
val JarvisBlack = Color(0xFF0B0E14)
val JarvisSlate950 = Color(0xFF0B0E14)
val JarvisSlate900 = Color(0xFF151A24)
val JarvisSlate800 = Color(0xFF232B3A)
val JarvisSlate700 = Color(0xFF334155)
val JarvisSidebarBg = Color(0xFF0E1219)

val JarvisCyan500 = Color(0xFF0EA5E9)
val JarvisCyan400 = Color(0xFF38BDF8)
val JarvisCyan300 = Color(0xFF7DD3FC)
val JarvisCyan950 = Color(0xFF082F49)
val JarvisSky400 = Color(0xFF38BDF8)
val JarvisBlue400 = Color(0xFF60A5FA)
val JarvisBlue500 = Color(0xFF3B82F6)

val JarvisEmerald400 = Color(0xFF10B981)
val JarvisAmber400 = Color(0xFFF59E0B)
val JarvisOrange400 = Color(0xFFF97316)
val JarvisRose400 = Color(0xFFEF4444)

// Preserved legacy symbol names
val JarvisCyan = Color(0xFF0EA5E9)
val JarvisCyanLight = Color(0xFF38BDF8)
val JarvisDarkBg = Color(0xFF0B0E14)
val JarvisSurfaceDark = Color(0xFF121720)
val JarvisCardDark = Color(0xFF151A24)
val JarvisTextPrimary = Color(0xFFF1F5F9)
val JarvisTextSecondary = Color(0xFF94A3B8)
val JarvisTextMuted = Color(0xFF64748B)
val JarvisGreen = Color(0xFF10B981)
val JarvisAmber = Color(0xFFF59E0B)
val JarvisRed = Color(0xFFEF4444)
