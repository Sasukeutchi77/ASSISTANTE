package com.openjarvis.android.ui.components

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openjarvis.android.ui.theme.JarvisAmber400
import com.openjarvis.android.ui.theme.JarvisBlue400
import com.openjarvis.android.ui.theme.JarvisBlue500
import com.openjarvis.android.ui.theme.JarvisCyan300
import com.openjarvis.android.ui.theme.JarvisCyan400
import com.openjarvis.android.ui.theme.JarvisCyan500
import com.openjarvis.android.ui.theme.JarvisEmerald400
import com.openjarvis.android.ui.theme.JarvisRose400
import com.openjarvis.android.ui.theme.JarvisSky400
import com.openjarvis.android.ui.theme.JarvisSlate950
import com.openjarvis.android.voice.VoiceState
import kotlin.math.PI
import kotlin.math.acos
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random

private enum class HoloParticleColor { CYAN, BLUE, BRIGHT, WHITE }

private class HoloParticle(
    var theta: Float,
    var phi: Float,
    val baseRadius: Float,
    var radius: Float,
    val speedTheta: Float,
    val speedPhi: Float,
    val size: Float,
    val alpha: Float,
    val pulsePhase: Float,
    val colorType: HoloParticleColor
)

private class ProjectedHoloPoint(
    var px: Float = 0f,
    var py: Float = 0f,
    var pz: Float = 0f,
    var scale: Float = 1f,
    var size: Float = 2f,
    var color: Color = Color.Cyan
)

/**
 * 60 FPS Compose Canvas port of `JarvisHologramCanvas.tsx`:
 * - Projector base with rotating dashed ellipses, emitter lens & 4 quadrant dots
 * - Volumetric projection cone with vertical scanlines & ascending light pulse
 * - 3D Fibonacci-sphere particle constellation + orbital equatorial ring + polar gyro ring
 * - Glowing plasma fusion core + acoustic shockwave ripples
 * - Bottom `ÉTAT X : ...` glass status pill
 */
@Composable
fun JarvisHologramCanvas(
    voiceState: VoiceState,
    audioLevel: Float,
    modifier: Modifier = Modifier,
    height: Dp = 300.dp,
    onCoreClick: () -> Unit = {}
) {
    // Frame clock driving smooth 60 FPS animation
    var frameNanos by remember { mutableLongStateOf(0L) }
    LaunchedEffect(Unit) {
        while (true) {
            withFrameNanos { nanos ->
                frameNanos = nanos
            }
        }
    }

    // Persistent 3D Fibonacci-sphere particles (160 particles for crisp 60 FPS on Android)
    val particles = remember {
        val rng = Random(42)
        val count = 160
        List(count) { i ->
            val phi = acos(1.0 - (2.0 * (i + 0.5)) / count).toFloat() - (PI / 2.0).toFloat()
            val theta = (PI * (1.0 + sqrt(5.0)) * i).toFloat()
            val baseR = 85f + (rng.nextFloat() * 24f - 12f)
            val colorType = when (rng.nextInt(5)) {
                0, 1 -> HoloParticleColor.CYAN
                2 -> HoloParticleColor.BLUE
                3 -> HoloParticleColor.BRIGHT
                else -> HoloParticleColor.WHITE
            }
            HoloParticle(
                theta = theta,
                phi = phi,
                baseRadius = baseR,
                radius = baseR,
                speedTheta = (rng.nextFloat() * 0.008f + 0.003f) * if (rng.nextBoolean()) 1f else -1f,
                speedPhi = (rng.nextFloat() * 0.004f + 0.001f) * if (rng.nextBoolean()) 1f else -1f,
                size = rng.nextFloat() * 2.2f + 1.2f,
                alpha = rng.nextFloat() * 0.55f + 0.35f,
                pulsePhase = rng.nextFloat() * (PI * 2f).toFloat(),
                colorType = colorType
            )
        }
    }

    val projectedPool = remember { List(particles.size) { ProjectedHoloPoint() } }
    val ringPath = remember { Path() }
    val polarPath = remember { Path() }
    val beamPath = remember { Path() }

    val animState = remember {
        object {
            var lastNanos: Long = 0L
            var globalTime: Float = 0f
            var angleY: Float = 0f
        }
    }

    val normalizedAudio = (audioLevel / 100f).coerceIn(0f, 1f)

    // Dot pulse for active states
    val dotPulseTransition = rememberInfiniteTransition(label = "holoDot")
    val dotAlpha by dotPulseTransition.animateFloat(
        initialValue = 0.45f,
        targetValue = 1.0f,
        animationSpec = infiniteRepeatable(tween(750), RepeatMode.Reverse),
        label = "dotAlpha"
    )

    val badgeInfo = when (voiceState) {
        VoiceState.WAKE_WORD_DETECTED -> Triple(JarvisAmber400, "ÉTAT 1 : APPARITION", true)
        VoiceState.LISTENING_COMMAND -> Triple(JarvisCyan400, "ÉTAT 3 : ÉCOUTE ACTIVE", true)
        VoiceState.PROCESSING -> Triple(JarvisAmber400, "ÉTAT 4 : RÉFLEXION NEURONALE", true)
        VoiceState.SPEAKING -> Triple(JarvisBlue400, "ÉTAT 5 : PAROLE AUDIO-RÉACTIVE", true)
        VoiceState.STOPPED -> Triple(JarvisRose400, "ÉTAT 6 : DÉSACTIVATION", false)
        VoiceState.ERROR -> Triple(JarvisRose400, "ERREUR SYSTÈME AUDIO", true)
        VoiceState.IDLE,
        VoiceState.LISTENING_FOR_WAKE_WORD,
        VoiceState.PAUSED -> Triple(JarvisEmerald400, "ÉTAT 2 : VEILLE HOLOGRAPHIQUE", false)
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(height)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onCoreClick
            ),
        contentAlignment = Alignment.Center
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            // Read frameNanos so Canvas invalidates each frame
            val now = frameNanos
            val delta = if (animState.lastNanos == 0L || now <= animState.lastNanos) {
                0.016f
            } else {
                ((now - animState.lastNanos) / 1_000_000_000f).coerceIn(0.001f, 0.08f)
            }
            animState.lastNanos = now
            animState.globalTime += delta
            val t = animState.globalTime

            val w = size.width
            val h = size.height
            val scaleFactor = (h / 320f).coerceIn(0.75f, 1.35f)
            val centerX = w * 0.5f
            val centerY = h * 0.42f
            val baseY = h * 0.86f

            val isListening = voiceState == VoiceState.LISTENING_COMMAND || voiceState == VoiceState.WAKE_WORD_DETECTED
            val isThinking = voiceState == VoiceState.PROCESSING
            val isSpeaking = voiceState == VoiceState.SPEAKING
            val isStopped = voiceState == VoiceState.STOPPED

            val condensation = if (isStopped) 0.45f else 1.0f
            val intensity = when {
                isSpeaking -> 1.15f + normalizedAudio * 0.35f
                isListening -> 1.10f + normalizedAudio * 0.25f
                isThinking -> 1.15f
                isStopped -> 0.5f
                else -> 1.0f
            }

            val rotSpeed = when {
                isThinking -> 4.6f
                isListening -> 1.6f + normalizedAudio * 1.8f
                isSpeaking -> 1.8f + normalizedAudio * 2.8f
                else -> 0.65f
            }
            animState.angleY += rotSpeed * delta * 0.6f
            val angleY = animState.angleY
            val angleX = 0.22f
            val angleZ = sin(t * 0.8f) * 0.08f

            // ----------------------------------------------------
            // 1. PROJECTEUR HOLOGRAPHIQUE À LA BASE
            // ----------------------------------------------------
            val baseRadiusX = (112f + if (isSpeaking) normalizedAudio * 22f else 0f) * scaleFactor * condensation
            val baseRadiusY = (30f + if (isSpeaking) normalizedAudio * 7f else 0f) * scaleFactor * condensation

            // Ground Glow Aura
            drawOval(
                brush = Brush.radialGradient(
                    colors = listOf(
                        JarvisCyan500.copy(alpha = 0.42f * intensity.coerceAtMost(1.2f)),
                        Color(0xFF0284C7).copy(alpha = 0.18f),
                        Color.Transparent
                    ),
                    center = Offset(centerX, baseY),
                    radius = baseRadiusX * 1.45f
                ),
                topLeft = Offset(centerX - baseRadiusX * 1.45f, baseY - baseRadiusY * 1.45f),
                size = Size(baseRadiusX * 2.9f, baseRadiusY * 2.9f)
            )

            // Outer Dashed Cyan Ellipse
            rotate(degrees = (-t * 24f) % 360f, pivot = Offset(centerX, baseY)) {
                drawOval(
                    color = JarvisCyan500.copy(alpha = 0.72f * condensation),
                    topLeft = Offset(centerX - baseRadiusX, baseY - baseRadiusY),
                    size = Size(baseRadiusX * 2f, baseRadiusY * 2f),
                    style = Stroke(
                        width = 1.8.dp.toPx(),
                        pathEffect = PathEffect.dashPathEffect(floatArrayOf(28f, 16f, 8f, 16f), 0f)
                    )
                )
            }

            // Inner Counter-Rotating Blue Ellipse
            rotate(degrees = (t * 42f) % 360f, pivot = Offset(centerX, baseY)) {
                val innerRX = baseRadiusX * 0.72f
                val innerRY = baseRadiusY * 0.72f
                drawOval(
                    color = JarvisBlue500.copy(alpha = 0.85f * condensation),
                    topLeft = Offset(centerX - innerRX, baseY - innerRY),
                    size = Size(innerRX * 2f, innerRY * 2f),
                    style = Stroke(
                        width = 1.4.dp.toPx(),
                        pathEffect = PathEffect.dashPathEffect(floatArrayOf(14f, 14f), 0f)
                    )
                )
            }

            // Emitter Lens + White Outline
            val lensRX = baseRadiusX * 0.35f
            val lensRY = baseRadiusY * 0.35f
            drawOval(
                color = JarvisCyan500.copy(alpha = 0.38f * condensation),
                topLeft = Offset(centerX - lensRX, baseY - lensRY),
                size = Size(lensRX * 2f, lensRY * 2f)
            )
            drawOval(
                color = Color.White.copy(alpha = 0.92f * condensation),
                topLeft = Offset(centerX - lensRX, baseY - lensRY),
                size = Size(lensRX * 2f, lensRY * 2f),
                style = Stroke(width = 1.5.dp.toPx())
            )

            // 4 Quadrant Marker Dots
            for (q in 0 until 4) {
                val qa = (q * PI / 2.0).toFloat() + t * 0.25f
                val qx = centerX + cos(qa) * (baseRadiusX + 14f * scaleFactor)
                val qy = baseY + sin(qa) * (baseRadiusY + 5f * scaleFactor)
                drawCircle(
                    color = JarvisSky400.copy(alpha = 0.9f * condensation),
                    radius = 2.2.dp.toPx(),
                    center = Offset(qx, qy)
                )
            }

            // ----------------------------------------------------
            // 2. FAISCEAU VOLUMÉTRIQUE VERTICAL
            // ----------------------------------------------------
            val beamTop = (centerY - 98f * scaleFactor).coerceAtLeast(6f)
            val coneSpread = (104f + if (isSpeaking) normalizedAudio * 20f else 0f) * scaleFactor * condensation

            beamPath.reset()
            beamPath.moveTo(centerX - baseRadiusX * 0.74f, baseY)
            beamPath.lineTo(centerX - coneSpread, beamTop)
            beamPath.lineTo(centerX + coneSpread, beamTop)
            beamPath.lineTo(centerX + baseRadiusX * 0.74f, baseY)
            beamPath.close()

            val beamBottomAlpha = (if (isSpeaking) 0.36f + normalizedAudio * 0.28f else 0.38f) * condensation
            drawPath(
                path = beamPath,
                brush = Brush.verticalGradient(
                    0.0f to Color.Transparent,
                    0.22f to JarvisCyan500.copy(alpha = 0.12f * condensation),
                    0.62f to JarvisBlue500.copy(alpha = 0.22f * condensation),
                    1.0f to JarvisCyan500.copy(alpha = beamBottomAlpha),
                    startY = beamTop,
                    endY = baseY
                )
            )

            // Vertical Holographic Scanlines
            val strandCount = 8
            for (s in 0 until strandCount) {
                val frac = (s - strandCount / 2f) / (strandCount / 2f)
                val xOff = frac * (baseRadiusX * 0.62f)
                val topXOff = xOff * 0.92f
                val strandAlpha = (0.22f + 0.18f * sin(t * 4f + s)) * condensation
                drawLine(
                    color = JarvisSky400.copy(alpha = strandAlpha.coerceIn(0.05f, 0.55f)),
                    start = Offset(centerX + xOff, baseY),
                    end = Offset(centerX + topXOff, beamTop),
                    strokeWidth = 1.dp.toPx()
                )
            }

            // Ascending Light Sweep Pulse along Beam
            val beamSpan = baseY - beamTop
            if (beamSpan > 20f) {
                val pulseSpeed = if (isSpeaking) 230f else 155f
                val pulseY = baseY - ((t * pulseSpeed) % beamSpan)
                drawLine(
                    color = Color.White.copy(alpha = 0.65f * condensation),
                    start = Offset(centerX - 62f * scaleFactor, pulseY),
                    end = Offset(centerX + 62f * scaleFactor, pulseY),
                    strokeWidth = 1.6.dp.toPx(),
                    cap = StrokeCap.Round
                )
            }

            // ----------------------------------------------------
            // 3. SPHÈRE 3D & NUAGE DE PARTICULES
            // ----------------------------------------------------
            val cameraDist = 320f * scaleFactor
            val cosY = cos(angleY)
            val sinY = sin(angleY)
            val cosX = cos(angleX)
            val sinX = sin(angleX)
            val cosZ = cos(angleZ)
            val sinZ = sin(angleZ)

            fun project3DX(x: Float, y: Float, z: Float): Triple<Float, Float, Float> {
                val x1 = x * cosY + z * sinY
                val z1 = -x * sinY + z * cosY
                val y2 = y * cosX - z1 * sinX
                val z2 = y * sinX + z1 * cosX
                val x3 = x1 * cosZ - y2 * sinZ
                val y3 = x1 * sinZ + y2 * cosZ
                val persp = cameraDist / (cameraDist + z2)
                return Triple(centerX + x3 * persp, centerY + y3 * persp, z2)
            }

            var sphereBaseRadius = 86f * scaleFactor * condensation
            if (isListening) {
                sphereBaseRadius += normalizedAudio * 18f * scaleFactor
            } else if (isSpeaking) {
                sphereBaseRadius += normalizedAudio * 22f * scaleFactor
            } else if (isThinking) {
                sphereBaseRadius = (78f + sin(t * 12f) * 5f) * scaleFactor
            }

            val radiusRatio = sphereBaseRadius / 86f

            for (i in particles.indices) {
                val p = particles[i]
                when {
                    isThinking -> {
                        p.theta += p.speedTheta * 4.5f
                        p.phi += p.speedPhi * 2.5f
                        p.radius = p.baseRadius * (0.76f + 0.24f * sin(t * 4f + i))
                    }
                    isListening -> {
                        p.theta += p.speedTheta * (1.5f + normalizedAudio * 2.0f)
                        p.radius = p.baseRadius + sin(t * 6f + i) * (normalizedAudio * 15f)
                    }
                    isSpeaking -> {
                        p.theta += p.speedTheta * (1.6f + normalizedAudio * 2.4f)
                        p.phi += p.speedPhi * (1.2f + normalizedAudio)
                        p.radius = p.baseRadius + sin(t * 11f + p.phi * 5f) * (6f + normalizedAudio * 14f)
                    }
                    else -> {
                        p.theta += p.speedTheta
                        p.phi += p.speedPhi
                        p.radius = p.baseRadius + sin(t * 1.5f + p.pulsePhase) * 4f
                    }
                }

                val r = p.radius * radiusRatio
                val cosPhi = cos(p.phi)
                val x3d = r * cosPhi * sin(p.theta)
                val y3d = r * sin(p.phi)
                val z3d = r * cosPhi * cos(p.theta)

                val (px, py, pz) = project3DX(x3d, y3d, z3d)
                val persp = (cameraDist / (cameraDist + pz)).coerceIn(0.4f, 1.8f)
                val depthAlpha = ((pz + 110f * scaleFactor) / (210f * scaleFactor)).coerceIn(0.18f, 1f)
                val finalAlpha = (p.alpha * depthAlpha * condensation).coerceIn(0.08f, 0.95f)

                val baseColor = when (p.colorType) {
                    HoloParticleColor.WHITE -> Color.White
                    HoloParticleColor.BRIGHT -> JarvisSky400
                    HoloParticleColor.BLUE -> JarvisBlue500
                    HoloParticleColor.CYAN -> JarvisCyan500
                }

                val pt = projectedPool[i]
                pt.px = px
                pt.py = py
                pt.pz = pz
                pt.scale = persp
                pt.size = p.size * scaleFactor * persp
                pt.color = baseColor.copy(alpha = finalAlpha)
            }

            // ----------------------------------------------------
            // 4. ANNEAUX ORBITAUX & LIGNES CONSTELLATION
            // ----------------------------------------------------
            val ringSegments = 44
            ringPath.reset()
            for (s in 0..ringSegments) {
                val rad = (s.toFloat() / ringSegments) * (2f * PI.toFloat())
                val rx = (sphereBaseRadius + 14f * scaleFactor) * cos(rad)
                val rz = (sphereBaseRadius + 14f * scaleFactor) * sin(rad)
                val ry = if (isSpeaking) {
                    sin(rad * 4f + t * 8f) * (5f + normalizedAudio * 18f) * scaleFactor
                } else {
                    sin(rad * 3f + t * 4f) * 2.5f * scaleFactor
                }
                val (px, py, _) = project3DX(rx, ry, rz)
                if (s == 0) ringPath.moveTo(px, py) else ringPath.lineTo(px, py)
            }
            ringPath.close()
            drawPath(
                path = ringPath,
                color = JarvisCyan500.copy(alpha = (0.52f + if (isSpeaking) normalizedAudio * 0.3f else 0f) * condensation),
                style = Stroke(width = 1.2.dp.toPx())
            )

            // Polar Meridian Gyro Ring
            polarPath.reset()
            for (s in 0..ringSegments) {
                val rad = (s.toFloat() / ringSegments) * (2f * PI.toFloat())
                val rx = (sphereBaseRadius + 8f * scaleFactor) * sin(rad) * cos(t * 0.6f)
                val ry = (sphereBaseRadius + 8f * scaleFactor) * cos(rad)
                val rz = (sphereBaseRadius + 8f * scaleFactor) * sin(rad) * sin(t * 0.6f)
                val (px, py, _) = project3DX(rx, ry, rz)
                if (s == 0) polarPath.moveTo(px, py) else polarPath.lineTo(px, py)
            }
            drawPath(
                path = polarPath,
                color = JarvisBlue500.copy(alpha = 0.45f * condensation),
                style = Stroke(
                    width = 1.dp.toPx(),
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 12f), 0f)
                )
            )

            // Constellation Inter-particle Links
            val maxLinkDist = (if (isThinking) 42f else 34f) * scaleFactor
            val maxLinkDistSq = maxLinkDist * maxLinkDist
            val linkStep = if (isThinking) 1 else 2
            var idx = 0
            while (idx < projectedPool.size) {
                val p1 = projectedPool[idx]
                val endJ = minOf(idx + 7, projectedPool.size - 1)
                for (j in (idx + 1)..endJ) {
                    val p2 = projectedPool[j]
                    val dx = p1.px - p2.px
                    val dy = p1.py - p2.py
                    val distSq = dx * dx + dy * dy
                    if (distSq < maxLinkDistSq) {
                        val linkAlpha = (1f - sqrt(distSq) / maxLinkDist) * 0.32f * condensation
                        drawLine(
                            color = JarvisCyan500.copy(alpha = linkAlpha.coerceIn(0.02f, 0.4f)),
                            start = Offset(p1.px, p1.py),
                            end = Offset(p2.px, p2.py),
                            strokeWidth = 0.8.dp.toPx()
                        )
                    }
                }
                idx += linkStep
            }

            // Draw Particles
            for (pt in projectedPool) {
                drawCircle(
                    color = pt.color,
                    radius = pt.size.coerceAtLeast(1.1f),
                    center = Offset(pt.px, pt.py)
                )
            }

            // ----------------------------------------------------
            // 5. NOYAU PLASMA LUMINEUX (ARC FUSION CORE)
            // ----------------------------------------------------
            val (coreX, coreY, _) = project3DX(0f, 0f, 0f)
            var coreRadius = 24f * scaleFactor * condensation
            coreRadius += when {
                isSpeaking -> 5f + sin(t * 10f) * 4f + normalizedAudio * 14f * scaleFactor
                isListening -> 3f + normalizedAudio * 10f * scaleFactor
                isThinking -> 5f + sin(t * 14f) * 4f * scaleFactor
                else -> sin(t * 2f) * 2.5f * scaleFactor
            }
            coreRadius = coreRadius.coerceAtLeast(8f)

            // Outer Soft Halo
            val outerAuraRadius = coreRadius * (2.8f + if (isSpeaking) normalizedAudio * 0.9f else 0.35f)
            drawCircle(
                brush = Brush.radialGradient(
                    0.0f to JarvisCyan500.copy(alpha = 0.65f * condensation),
                    0.45f to JarvisBlue500.copy(alpha = 0.32f * condensation),
                    1.0f to Color.Transparent,
                    center = Offset(coreX, coreY),
                    radius = outerAuraRadius
                ),
                radius = outerAuraRadius,
                center = Offset(coreX, coreY)
            )

            // Plasma Core Sphere
            drawCircle(
                brush = Brush.radialGradient(
                    0.0f to Color.White,
                    0.35f to JarvisSky400,
                    0.75f to Color(0xFF0284C7),
                    1.0f to JarvisCyan500.copy(alpha = 0.25f),
                    center = Offset(coreX - coreRadius * 0.18f, coreY - coreRadius * 0.18f),
                    radius = coreRadius
                ),
                radius = coreRadius,
                center = Offset(coreX, coreY)
            )

            // Crisp White Concentric Core Ring (prominent in Web Preview screenshot)
            drawCircle(
                color = Color.White.copy(alpha = 0.92f * condensation),
                radius = coreRadius * 1.18f,
                center = Offset(coreX, coreY),
                style = Stroke(width = 1.6.dp.toPx())
            )

            // Expanding Shockwave Ripples when Speaking / Listening
            if ((isSpeaking || isListening) && (normalizedAudio > 0.08f || isSpeaking)) {
                val rippleSpeed = 68f * scaleFactor
                for (rIdx in 0..1) {
                    val rippleRad = coreRadius + ((t * rippleSpeed + rIdx * 32f * scaleFactor) % (76f * scaleFactor))
                    val rippleAlpha = (1f - (rippleRad - coreRadius) / (76f * scaleFactor)).coerceIn(0f, 1f) * 0.65f
                    drawCircle(
                        color = JarvisSky400.copy(alpha = rippleAlpha),
                        radius = rippleRad,
                        center = Offset(coreX, coreY),
                        style = Stroke(width = 1.4.dp.toPx())
                    )
                }
            }
        }

        // Bottom Floating State Badge (`● ÉTAT 2 : VEILLE HOLOGRAPHIQUE`)
        Row(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 8.dp)
                .clip(RoundedCornerShape(50))
                .background(JarvisSlate950.copy(alpha = 0.88f))
                .border(1.dp, JarvisCyan500.copy(alpha = 0.45f), RoundedCornerShape(50))
                .padding(horizontal = 14.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .alpha(if (badgeInfo.third) dotAlpha else 1f)
                    .clip(CircleShape)
                    .background(badgeInfo.first)
            )
            Text(
                text = badgeInfo.second,
                color = JarvisCyan300,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold,
                fontSize = 10.sp,
                letterSpacing = 1.3.sp,
                maxLines = 1
            )
        }
    }
}
