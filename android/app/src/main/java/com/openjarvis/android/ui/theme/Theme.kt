package com.openjarvis.android.ui.theme

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat

val LocalOpenJarvisColors = staticCompositionLocalOf { ObsidianDarkPalette }

object OpenJarvisThemeColors {
    val current: OpenJarvisPalette
        @Composable
        @ReadOnlyComposable
        get() = LocalOpenJarvisColors.current
}

private val DarkColorScheme = darkColorScheme(
    primary = ObsidianDarkPalette.accent,
    onPrimary = ObsidianDarkPalette.onAccent,
    primaryContainer = ObsidianDarkPalette.accentSubtle,
    onPrimaryContainer = ObsidianDarkPalette.text,
    secondary = ObsidianDarkPalette.accentHover,
    onSecondary = ObsidianDarkPalette.onAccent,
    background = ObsidianDarkPalette.bgPrimary,
    onBackground = ObsidianDarkPalette.text,
    surface = ObsidianDarkPalette.surface,
    onSurface = ObsidianDarkPalette.text,
    surfaceVariant = ObsidianDarkPalette.bgSecondary,
    onSurfaceVariant = ObsidianDarkPalette.textSecondary,
    outline = ObsidianDarkPalette.border,
    error = ObsidianDarkPalette.error
)

private val LightColorScheme = lightColorScheme(
    primary = MineralLightPalette.accent,
    onPrimary = MineralLightPalette.onAccent,
    primaryContainer = MineralLightPalette.accentSubtle,
    onPrimaryContainer = MineralLightPalette.text,
    secondary = MineralLightPalette.accentHover,
    onSecondary = MineralLightPalette.onAccent,
    background = MineralLightPalette.bgPrimary,
    onBackground = MineralLightPalette.text,
    surface = MineralLightPalette.surface,
    onSurface = MineralLightPalette.text,
    surfaceVariant = MineralLightPalette.bgSecondary,
    onSurfaceVariant = MineralLightPalette.textSecondary,
    outline = MineralLightPalette.border,
    error = MineralLightPalette.error
)

// Clean SansSerif typography matching Web Plus Jakarta Sans / DM Sans aesthetic
val JarvisTypography = Typography(
    headlineMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 20.sp,
        lineHeight = 26.sp,
        letterSpacing = (-0.2).sp
    ),
    titleLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 18.sp,
        lineHeight = 24.sp
    ),
    titleMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 15.sp,
        lineHeight = 20.sp
    ),
    titleSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 13.sp,
        lineHeight = 18.sp
    ),
    bodyLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 21.sp
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 13.sp,
        lineHeight = 19.sp
    ),
    bodySmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 12.sp,
        lineHeight = 17.sp
    ),
    labelMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp
    ),
    labelSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 11.sp,
        lineHeight = 15.sp
    )
)

@Composable
fun OpenJarvisTheme(
    themeMode: String = "dark",
    content: @Composable () -> Unit
) {
    val systemDark = isSystemInDarkTheme()
    val useDark = when (themeMode.lowercase()) {
        "light" -> false
        "system" -> systemDark
        else -> true
    }

    val palette = if (useDark) ObsidianDarkPalette else MineralLightPalette
    val colorScheme = if (useDark) DarkColorScheme else LightColorScheme

    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window
            if (window != null) {
                val controller = WindowCompat.getInsetsController(window, view)
                controller.isAppearanceLightStatusBars = !useDark
                controller.isAppearanceLightNavigationBars = !useDark
            }
        }
    }

    CompositionLocalProvider(LocalOpenJarvisColors provides palette) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = JarvisTypography,
            content = content
        )
    }
}
