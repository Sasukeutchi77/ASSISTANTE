package com.openjarvis.android.ui.components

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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openjarvis.android.ui.theme.JarvisBlue500
import com.openjarvis.android.ui.theme.JarvisCyan500
import com.openjarvis.android.ui.theme.JarvisSky400
import com.openjarvis.android.ui.theme.OpenJarvisThemeColors
import com.openjarvis.android.voice.VoiceState
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

private enum class HoloParticleColor { CYAN, INDIGO, BRIGHT, WHITE }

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
    var prevPx: Float = 0f,
    var prevPy: Float = 0f,
    var scale: Float = 1f,
    var size: Float = 2f,
    var alpha: Float = 0.6f,
    var colorType: HoloParticleColor = HoloParticleColor.CYAN
)

private class RingPoint(
    var px: Float = 0f,
    var py: Float = 0f,
    var pz: Float = 0f
)

private class BeamMote(
    val phase: Float,
    val offsetFrac: Float,
    val speed: Float,
    val size: Float
)

/**
 * 60 FPS Compose Canvas port of `JarvisHologramCanvas.tsx`:
 * - Optical reticle & volumetric radial atmospheric vignette
 * - Triple-tier isometric projector pedestal with degree ticks & Fresnel emitter lens
 * - Dual-layer volumetric projection cone with ascending light motes
 * - 3D depth-sorted Fibonacci particle shell + inner geodesic meridian lattice
 * - 3-axis precessing gyroscopic gimbal rings with back/front occlusion around core
 * - Arc Reactor fusion core with 8-blade turbine iris & 32 radial vocal equalizer petals
 * - Restrained Obsidian bottom caption
 */
@Composable
fun JarvisHologramCanvas(
    voiceState: VoiceState,
    audioLevel: Float,
    modifier: Modifier = Modifier,
    height: Dp = 260.dp,
    ecoMode: Boolean = false,
    onCoreClick: () -> Unit = {}
) {
    val palette = OpenJarvisThemeColors.current

    var frameNanos by remember { mutableLongStateOf(0L) }
    LaunchedEffect(ecoMode) {
        while (true) {
            withFrameNanos { nanos ->
                frameNanos = nanos
            }
        }
    }

    val maxParticles = 168
    val particles = remember {
        List(maxParticles) { i ->
            val phi = acos(1.0 - (2.0 * (i + 0.5)) / maxParticles).toFloat() - (PI / 2.0).toFloat()
            val theta = (PI * (1.0 + sqrt(5.0)) * i).toFloat()
            val baseR = 84f + ((i * 7 % 26) - 13).toFloat()
            val colorType = when (i % 7) {
                0 -> HoloParticleColor.WHITE
                1, 2 -> HoloParticleColor.BRIGHT
                3 -> HoloParticleColor.INDIGO
                else -> HoloParticleColor.CYAN
            }
            HoloParticle(
                theta = theta,
                phi = phi,
                baseRadius = baseR,
                radius = baseR,
                speedTheta = (0.003f + (i % 5) * 0.0014f) * if (i % 2 == 0) 1f else -1f,
                speedPhi = (0.0012f + (i % 4) * 0.0008f) * if (i % 3 == 0) 1f else -1f,
                size = 1.15f + (i % 4) * 0.48f,
                alpha = 0.38f + (i % 5) * 0.11f,
                pulsePhase = ((i * 0.618034f) % (2f * PI.toFloat())),
                colorType = colorType
            )
        }
    }

    val beamMotes = remember {
        List(16) { i ->
            BeamMote(
                phase = i / 16f,
                offsetFrac = ((i * 0.381966f) % 1f) * 2f - 1f,
                speed = 0.24f + (i % 5) * 0.06f,
                size = 1.1f + (i % 3) * 0.45f
            )
        }
    }

    val ringMaxSeg = 52
    val projectedPool = remember { List(maxParticles) { ProjectedHoloPoint() } }
    val sortedIndices = remember { IntArray(maxParticles) { it } }
    val eqRingPts = remember { List(ringMaxSeg + 1) { RingPoint() } }
    val gyroRing1Pts = remember { List(ringMaxSeg + 1) { RingPoint() } }
    val gyroRing2Pts = remember { List(ringMaxSeg + 1) { RingPoint() } }

    val splitPath = remember { Path() }
    val latticePath = remember { Path() }
    val beamPath = remember { Path() }
    val innerBeamPath = remember { Path() }

    val reticleDashEffect = remember { PathEffect.dashPathEffect(floatArrayOf(6f, 14f), 0f) }
    val outerBaseDashEffect = remember { PathEffect.dashPathEffect(floatArrayOf(28f, 16f, 8f, 16f), 0f) }
    val innerBaseDashEffect = remember { PathEffect.dashPathEffect(floatArrayOf(14f, 14f), 0f) }
    val backGyro1Dash = remember { PathEffect.dashPathEffect(floatArrayOf(18f, 12f), 0f) }
    val backGyro2Dash = remember { PathEffect.dashPathEffect(floatArrayOf(8f, 12f), 0f) }
    val frontGyro1Dash = remember { PathEffect.dashPathEffect(floatArrayOf(26f, 14f), 0f) }
    val frontGyro2Dash = remember { PathEffect.dashPathEffect(floatArrayOf(10f, 14f), 0f) }

    val animState = remember {
        object {
            var lastNanos: Long = 0L
            var globalTime: Float = 0f
            var angleY: Float = 0f
        }
    }

    val normalizedAudio = (audioLevel / 100f).coerceIn(0f, 1f)

    val statusCaption = when (voiceState) {
        VoiceState.WAKE_WORD_DETECTED -> "Initialisation"
        VoiceState.LISTENING_COMMAND -> "Écoute active"
        VoiceState.PROCESSING -> "Analyse en cours"
        VoiceState.SPEAKING -> "Synthèse vocale"
        VoiceState.STOPPED -> "Inactif"
        VoiceState.ERROR -> "Erreur audio"
        VoiceState.IDLE,
        VoiceState.LISTENING_FOR_WAKE_WORD,
        VoiceState.PAUSED -> "En veille"
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(height)
            .clip(RoundedCornerShape(16.dp))
            .background(palette.hologramBackdrop)
            .border(1.dp, palette.border, RoundedCornerShape(16.dp))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onCoreClick
            ),
        contentAlignment = Alignment.Center
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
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
            val scaleFactor = min(w / 320f, h / 285f).coerceIn(0.68f, 1.35f)
            val centerX = w * 0.5f
            val centerY = h * 0.43f
            val baseY = h * 0.87f

            val isListening = voiceState == VoiceState.LISTENING_COMMAND || voiceState == VoiceState.WAKE_WORD_DETECTED
            val isThinking = voiceState == VoiceState.PROCESSING
            val isSpeaking = voiceState == VoiceState.SPEAKING
            val isStopped = voiceState == VoiceState.STOPPED
            val isError = voiceState == VoiceState.ERROR

            val condensation = if (isStopped) 0.48f else 1.0f
            val intensity = when {
                isSpeaking -> 1.15f + normalizedAudio * 0.35f
                isListening -> 1.10f + normalizedAudio * 0.25f
                isThinking -> 1.18f
                isError -> 1.1f
                isStopped -> 0.5f
                else -> 1.0f
            }

            val rotSpeed = when {
                isThinking -> 3.8f
                isListening -> 1.4f + normalizedAudio * 1.9f
                isSpeaking -> 1.6f + normalizedAudio * 2.5f
                else -> 0.65f
            }
            animState.angleY += rotSpeed * delta * 0.58f
            val angleY = animState.angleY
            val angleX = 0.24f
            val angleZ = sin(t * 0.65f) * 0.065f

            val primaryColor = if (isError) Color(0xFFEF4444) else JarvisCyan500
            val brightColor = if (isError) Color(0xFFFB923C) else JarvisSky400
            val indigoColor = if (isError) Color(0xFFDC2626) else Color(0xFF6366F1)
            val blueColor = if (isError) Color(0xFFF87171) else JarvisBlue500
            val iceWhite = if (isError) Color(0xFFFEE2E2) else Color(0xFFE0F2FE)

            val activeCount = if (ecoMode) 76 else maxParticles

            // ----------------------------------------------------
            // 0. DEEP ATMOSPHERIC VIGNETTE & OPTICAL RETICLE
            // ----------------------------------------------------
            val ambientR = 165f * scaleFactor
            drawCircle(
                brush = Brush.radialGradient(
                    0.0f to primaryColor.copy(alpha = 0.14f * condensation),
                    0.55f to indigoColor.copy(alpha = 0.06f * condensation),
                    1.0f to Color.Transparent,
                    center = Offset(centerX, centerY),
                    radius = ambientR
                ),
                radius = ambientR,
                center = Offset(centerX, centerY)
            )

            if (!ecoMode && condensation > 0.3f) {
                val reticleR = 112f * scaleFactor * condensation
                drawCircle(
                    color = brightColor.copy(alpha = 0.075f),
                    radius = reticleR,
                    center = Offset(centerX, centerY),
                    style = Stroke(width = 0.9.dp.toPx())
                )
                drawCircle(
                    color = brightColor.copy(alpha = 0.07f),
                    radius = reticleR * 0.78f,
                    center = Offset(centerX, centerY),
                    style = Stroke(width = 0.8.dp.toPx(), pathEffect = reticleDashEffect)
                )

                for (tIdx in 0 until 24) {
                    val a = (tIdx / 24f) * (2f * PI.toFloat()) + t * 0.05f
                    val rIn = reticleR - (if (tIdx % 6 == 0) 7f else 3.5f) * scaleFactor
                    val rOut = reticleR + (if (tIdx % 6 == 0) 3.5f else 1.5f) * scaleFactor
                    drawLine(
                        color = brightColor.copy(alpha = 0.08f),
                        start = Offset(centerX + cos(a) * rIn, centerY + sin(a) * rIn),
                        end = Offset(centerX + cos(a) * rOut, centerY + sin(a) * rOut),
                        strokeWidth = 0.9.dp.toPx()
                    )
                }

                // Delicate side crosshairs
                drawLine(
                    color = brightColor.copy(alpha = 0.06f),
                    start = Offset(centerX - reticleR - 12f * scaleFactor, centerY),
                    end = Offset(centerX - reticleR + 7f * scaleFactor, centerY),
                    strokeWidth = 0.9.dp.toPx()
                )
                drawLine(
                    color = brightColor.copy(alpha = 0.06f),
                    start = Offset(centerX + reticleR - 7f * scaleFactor, centerY),
                    end = Offset(centerX + reticleR + 12f * scaleFactor, centerY),
                    strokeWidth = 0.9.dp.toPx()
                )
            }

            // ----------------------------------------------------
            // 1. TRIPLE-TIER ISOMETRIC PROJECTOR PEDESTAL
            // ----------------------------------------------------
            val baseRadiusX = (108f + if (isSpeaking) normalizedAudio * 18f else normalizedAudio * 6f) * scaleFactor * condensation
            val baseRadiusY = (27f + if (isSpeaking) normalizedAudio * 5f else normalizedAudio * 2f) * scaleFactor * condensation

            // Ground specular reflection pool
            drawOval(
                brush = Brush.radialGradient(
                    0.0f to brightColor.copy(alpha = 0.40f * intensity.coerceAtMost(1.25f) * condensation),
                    0.42f to primaryColor.copy(alpha = 0.18f * condensation),
                    0.76f to indigoColor.copy(alpha = 0.08f * condensation),
                    1.0f to Color.Transparent,
                    center = Offset(centerX, baseY),
                    radius = baseRadiusX * 1.45f
                ),
                topLeft = Offset(centerX - baseRadiusX * 1.45f, baseY - baseRadiusY * 1.48f),
                size = Size(baseRadiusX * 2.9f, baseRadiusY * 2.96f)
            )

            // Outer calibrated bevel ring
            drawOval(
                color = primaryColor.copy(alpha = 0.48f * condensation),
                topLeft = Offset(centerX - baseRadiusX * 1.06f, baseY - baseRadiusY * 1.06f),
                size = Size(baseRadiusX * 2.12f, baseRadiusY * 2.12f),
                style = Stroke(width = 1.dp.toPx())
            )

            if (!ecoMode) {
                val tickRot = -t * 0.28f
                val baseTicks = 28
                for (b in 0 until baseTicks) {
                    val a = (b.toFloat() / baseTicks) * (2f * PI.toFloat()) + tickRot
                    val len = if (b % 4 == 0) 1.12f else 1.085f
                    drawLine(
                        color = brightColor.copy(alpha = 0.42f * condensation),
                        start = Offset(
                            centerX + cos(a) * baseRadiusX * 1.02f,
                            baseY + sin(a) * baseRadiusY * 1.02f
                        ),
                        end = Offset(
                            centerX + cos(a) * baseRadiusX * len,
                            baseY + sin(a) * baseRadiusY * len
                        ),
                        strokeWidth = 0.9.dp.toPx()
                    )
                }
            }

            // Middle rotating dashed bezel
            rotate(degrees = (-t * 24f) % 360f, pivot = Offset(centerX, baseY)) {
                drawOval(
                    color = brightColor.copy(alpha = 0.78f * condensation),
                    topLeft = Offset(centerX - baseRadiusX * 0.88f, baseY - baseRadiusY * 0.88f),
                    size = Size(baseRadiusX * 1.76f, baseRadiusY * 1.76f),
                    style = Stroke(width = 1.7.dp.toPx(), pathEffect = outerBaseDashEffect)
                )
            }

            // Inner counter-rotating blue ring
            rotate(degrees = (t * 40f) % 360f, pivot = Offset(centerX, baseY)) {
                drawOval(
                    color = blueColor.copy(alpha = 0.84f * condensation),
                    topLeft = Offset(centerX - baseRadiusX * 0.64f, baseY - baseRadiusY * 0.64f),
                    size = Size(baseRadiusX * 1.28f, baseRadiusY * 1.28f),
                    style = Stroke(width = 1.3.dp.toPx(), pathEffect = innerBaseDashEffect)
                )
            }

            // Fresnel Emitter Lens & Mirror Bounce
            val lensRX = baseRadiusX * 0.34f
            val lensRY = baseRadiusY * 0.34f
            drawOval(
                brush = Brush.radialGradient(
                    0.0f to iceWhite.copy(alpha = 0.75f * condensation),
                    0.5f to brightColor.copy(alpha = 0.45f * condensation),
                    1.0f to primaryColor.copy(alpha = 0.1f * condensation),
                    center = Offset(centerX, baseY),
                    radius = lensRX
                ),
                topLeft = Offset(centerX - lensRX, baseY - lensRY),
                size = Size(lensRX * 2f, lensRY * 2f)
            )
            drawOval(
                color = iceWhite.copy(alpha = 0.9f * condensation),
                topLeft = Offset(centerX - lensRX, baseY - lensRY),
                size = Size(lensRX * 2f, lensRY * 2f),
                style = Stroke(width = 1.4.dp.toPx())
            )

            // 4 Orbital Anchor Pips
            for (q in 0 until 4) {
                val qa = (q * PI / 2.0).toFloat() + t * 0.35f
                val qx = centerX + cos(qa) * (baseRadiusX * 1.13f)
                val qy = baseY + sin(qa) * (baseRadiusY * 1.13f)
                drawCircle(
                    color = brightColor.copy(alpha = 0.92f * condensation),
                    radius = 2.0.dp.toPx(),
                    center = Offset(qx, qy)
                )
            }

            // ----------------------------------------------------
            // 2. VOLUMETRIC PROJECTION BEAM & ASCENDING MOTES
            // ----------------------------------------------------
            val beamTop = (centerY - 94f * scaleFactor).coerceAtLeast(6f)
            val outerSpread = (102f + if (isSpeaking) normalizedAudio * 18f else 0f) * scaleFactor * condensation

            beamPath.reset()
            beamPath.moveTo(centerX - baseRadiusX * 0.72f, baseY)
            beamPath.lineTo(centerX - outerSpread, beamTop)
            beamPath.lineTo(centerX + outerSpread, beamTop)
            beamPath.lineTo(centerX + baseRadiusX * 0.72f, baseY)
            beamPath.close()

            val beamAlpha = (if (isSpeaking) 0.24f + normalizedAudio * 0.2f else 0.24f) * condensation
            drawPath(
                path = beamPath,
                brush = Brush.verticalGradient(
                    0.0f to Color.Transparent,
                    0.22f to indigoColor.copy(alpha = 0.05f * condensation),
                    0.58f to blueColor.copy(alpha = 0.13f * condensation),
                    1.0f to primaryColor.copy(alpha = beamAlpha),
                    startY = beamTop,
                    endY = baseY
                )
            )

            // Focused Inner Core Beam
            val innerSpread = outerSpread * 0.48f
            innerBeamPath.reset()
            innerBeamPath.moveTo(centerX - baseRadiusX * 0.34f, baseY)
            innerBeamPath.lineTo(centerX - innerSpread, beamTop + 16f * scaleFactor)
            innerBeamPath.lineTo(centerX + innerSpread, beamTop + 16f * scaleFactor)
            innerBeamPath.lineTo(centerX + baseRadiusX * 0.34f, baseY)
            innerBeamPath.close()

            drawPath(
                path = innerBeamPath,
                brush = Brush.verticalGradient(
                    0.0f to Color.Transparent,
                    0.5f to brightColor.copy(alpha = 0.13f * condensation),
                    1.0f to brightColor.copy(alpha = (beamAlpha * 1.1f).coerceAtMost(0.45f)),
                    startY = beamTop + 16f * scaleFactor,
                    endY = baseY
                )
            )

            // Delicate Beam Strands
            val strandCount = if (ecoMode) 4 else 6
            for (s in 0 until strandCount) {
                val frac = (s - (strandCount - 1) / 2f) / ((strandCount - 1) / 2f)
                val xOff = frac * (baseRadiusX * 0.56f)
                val topXOff = frac * (outerSpread * 0.78f)
                val strandAlpha = (0.14f + 0.12f * sin(t * 3.2f + s * 0.9f)) * condensation
                drawLine(
                    color = brightColor.copy(alpha = strandAlpha.coerceIn(0.04f, 0.35f)),
                    start = Offset(centerX + xOff, baseY),
                    end = Offset(centerX + topXOff, beamTop + 8f * scaleFactor),
                    strokeWidth = 0.85.dp.toPx()
                )
            }

            // Ascending Holographic Beam Motes
            val beamSpan = baseY - beamTop
            if (!ecoMode && beamSpan > 20f) {
                val speedMult = if (isThinking) 1.8f else 1f
                for (m in beamMotes.indices) {
                    val mote = beamMotes[m]
                    val progress = (mote.phase + t * mote.speed * speedMult) % 1f
                    val my = baseY - progress * beamSpan
                    val halfW = (baseRadiusX * 0.65f) * (1f - progress) + outerSpread * 0.75f * progress
                    val mx = centerX + mote.offsetFrac * halfW + sin(t * 2.5f + m) * 4f * scaleFactor
                    val mAlpha = (sin(progress * PI.toFloat()) * 0.52f * condensation).coerceIn(0f, 0.7f)
                    drawCircle(
                        color = iceWhite.copy(alpha = mAlpha),
                        radius = mote.size * scaleFactor,
                        center = Offset(mx, my)
                    )
                }
            }

            // ----------------------------------------------------
            // 3. 3D PROJECTION & SPHERE GEOMETRY
            // ----------------------------------------------------
            val cameraDist = 320f * scaleFactor
            val cosY = cos(angleY)
            val sinY = sin(angleY)
            val cosX = cos(angleX)
            val sinX = sin(angleX)
            val cosZ = cos(angleZ)
            val sinZ = sin(angleZ)

            fun project3DX(x: Float, y: Float, z: Float, outPt: RingPoint) {
                val x1 = x * cosY + z * sinY
                val z1 = -x * sinY + z * cosY
                val y2 = y * cosX - z1 * sinX
                val z2 = y * sinX + z1 * cosX
                val x3 = x1 * cosZ - y2 * sinZ
                val y3 = x1 * sinZ + y2 * cosZ
                val persp = cameraDist / (cameraDist + z2)
                outPt.px = centerX + x3 * persp
                outPt.py = centerY + y3 * persp
                outPt.pz = z2
            }

            var sphereBaseRadius = 86f * scaleFactor * condensation
            if (isListening) {
                sphereBaseRadius += normalizedAudio * 17f * scaleFactor
            } else if (isSpeaking) {
                sphereBaseRadius += normalizedAudio * 22f * scaleFactor
            } else if (isThinking) {
                sphereBaseRadius = (79f + sin(t * 10f) * 4.5f) * scaleFactor * condensation
            }

            val radiusRatio = sphereBaseRadius / 86f
            val dtFrames = delta * 60f
            val scratchPt = RingPoint()
            val scratchPrev = RingPoint()

            for (i in 0 until activeCount) {
                val p = particles[i]
                val prevTheta = p.theta
                val prevPhi = p.phi

                when {
                    isThinking -> {
                        p.theta += p.speedTheta * 5.0f * dtFrames
                        p.phi += p.speedPhi * 2.8f * dtFrames
                        p.radius = p.baseRadius * (0.76f + 0.24f * sin(t * 4.5f + i))
                    }
                    isListening -> {
                        p.theta += p.speedTheta * (1.5f + normalizedAudio * 2.2f) * dtFrames
                        p.radius = p.baseRadius + sin(t * 5.5f + i) * (normalizedAudio * 14f)
                    }
                    isSpeaking -> {
                        p.theta += p.speedTheta * (1.5f + normalizedAudio * 2.4f) * dtFrames
                        p.phi += p.speedPhi * (1.2f + normalizedAudio * 1.2f) * dtFrames
                        p.radius = p.baseRadius + sin(t * 11f + p.phi * 5f) * (5f + normalizedAudio * 14f)
                    }
                    else -> {
                        p.theta += p.speedTheta * dtFrames
                        p.phi += p.speedPhi * dtFrames
                        p.radius = p.baseRadius + sin(t * 1.6f + p.pulsePhase) * 3.5f
                    }
                }

                val r = p.radius * radiusRatio
                val cosPhi = cos(p.phi)
                project3DX(
                    r * cosPhi * sin(p.theta),
                    r * sin(p.phi),
                    r * cosPhi * cos(p.theta),
                    scratchPt
                )
                val cosPrevPhi = cos(prevPhi)
                project3DX(
                    r * cosPrevPhi * sin(prevTheta),
                    r * sin(prevPhi),
                    r * cosPrevPhi * cos(prevTheta),
                    scratchPrev
                )

                val persp = (cameraDist / (cameraDist + scratchPt.pz)).coerceIn(0.45f, 1.75f)
                val depthAlpha = ((scratchPt.pz + 115f * scaleFactor) / (215f * scaleFactor)).coerceIn(0.14f, 1f)
                val finalAlpha = (p.alpha * depthAlpha * condensation).coerceIn(0.08f, 0.96f)

                val pt = projectedPool[i]
                pt.px = scratchPt.px
                pt.py = scratchPt.py
                pt.pz = scratchPt.pz
                pt.prevPx = scratchPrev.px
                pt.prevPy = scratchPrev.py
                pt.scale = persp
                pt.size = p.size * scaleFactor * persp
                pt.alpha = finalAlpha
                pt.colorType = p.colorType
            }

            // Compute 3-axis 3D Gyroscope Rings
            val ringSegs = if (ecoMode) 30 else ringMaxSeg
            val eqR = sphereBaseRadius + 15f * scaleFactor
            for (s in 0..ringSegs) {
                val rad = (s.toFloat() / ringSegs) * (2f * PI.toFloat())
                val rx = eqR * cos(rad)
                val rz = eqR * sin(rad)
                val ry = when {
                    isSpeaking -> sin(rad * 4f + t * 8f) * (5f + normalizedAudio * 17f) * scaleFactor
                    isListening -> sin(rad * 5f - t * 5f) * (2.5f + normalizedAudio * 8f) * scaleFactor
                    else -> sin(rad * 3f + t * 3.5f) * 2.2f * scaleFactor
                }
                project3DX(rx, ry, rz, eqRingPts[s])
            }

            // Gyro Ring 1 (+32 deg tilt, precessing)
            val g1R = sphereBaseRadius + 24f * scaleFactor
            val g1Tilt = 0.56f
            val g1Prec = t * (if (isThinking) 1.5f else 0.45f)
            val cosT1 = cos(g1Tilt)
            val sinT1 = sin(g1Tilt)
            val cosP1 = cos(g1Prec)
            val sinP1 = sin(g1Prec)
            for (s in 0..ringSegs) {
                val rad = (s.toFloat() / ringSegs) * (2f * PI.toFloat())
                val lx = g1R * cos(rad)
                val lz = g1R * sin(rad)
                val ty = -lz * sinT1
                val tz = lz * cosT1
                project3DX(lx * cosP1 + tz * sinP1, ty, -lx * sinP1 + tz * cosP1, gyroRing1Pts[s])
            }

            // Gyro Ring 2 (-48 deg tilt, counter-precessing)
            val g2R = sphereBaseRadius + 9f * scaleFactor
            val g2Tilt = -0.84f
            val g2Prec = -t * (if (isThinking) 2.1f else 0.68f)
            val cosT2 = cos(g2Tilt)
            val sinT2 = sin(g2Tilt)
            val cosP2 = cos(g2Prec)
            val sinP2 = sin(g2Prec)
            for (s in 0..ringSegs) {
                val rad = (s.toFloat() / ringSegs) * (2f * PI.toFloat())
                val lx = g2R * cos(rad)
                val lz = g2R * sin(rad)
                val ty = -lz * sinT2
                val tz = lz * cosT2
                project3DX(lx * cosP2 + tz * sinP2, ty, -lx * sinP2 + tz * cosP2, gyroRing2Pts[s])
            }

            // Simple insertion sort on active particle indices (zero allocation)
            for (i in 0 until activeCount) sortedIndices[i] = i
            for (i in 1 until activeCount) {
                val keyIdx = sortedIndices[i]
                val keyZ = projectedPool[keyIdx].pz
                var j = i - 1
                while (j >= 0 && projectedPool[sortedIndices[j]].pz > keyZ) {
                    sortedIndices[j + 1] = sortedIndices[j]
                    j--
                }
                sortedIndices[j + 1] = keyIdx
            }

            fun particleColor(type: HoloParticleColor, alpha: Float): Color {
                val base = when (type) {
                    HoloParticleColor.WHITE -> iceWhite
                    HoloParticleColor.BRIGHT -> brightColor
                    HoloParticleColor.INDIGO -> indigoColor
                    HoloParticleColor.CYAN -> primaryColor
                }
                return base.copy(alpha = alpha.coerceIn(0f, 1f))
            }

            fun drawSplitRing(
                pts: List<RingPoint>,
                drawFrontHalf: Boolean,
                color: Color,
                strokePx: Float,
                dashEffect: PathEffect? = null
            ) {
                splitPath.reset()
                var drawing = false
                for (s in 0..ringSegs) {
                    val rp = pts[s]
                    val isFront = rp.pz >= 0f
                    if (isFront == drawFrontHalf) {
                        if (!drawing) {
                            splitPath.moveTo(rp.px, rp.py)
                            drawing = true
                        } else {
                            splitPath.lineTo(rp.px, rp.py)
                        }
                    } else {
                        drawing = false
                    }
                }
                drawPath(
                    path = splitPath,
                    color = color,
                    style = Stroke(width = strokePx, cap = StrokeCap.Round, pathEffect = dashEffect)
                )
            }

            // ----------------------------------------------------
            // 4. BACK HEMISPHERE: RINGS, BACK PARTICLES & LATTICE
            // ----------------------------------------------------
            drawSplitRing(gyroRing1Pts, false, indigoColor.copy(alpha = 0.25f * condensation), 1.2.dp.toPx(), backGyro1Dash)
            drawSplitRing(gyroRing2Pts, false, blueColor.copy(alpha = 0.22f * condensation), 1.0.dp.toPx(), backGyro2Dash)
            drawSplitRing(eqRingPts, false, primaryColor.copy(alpha = 0.24f * condensation), 1.1.dp.toPx(), null)

            for (k in 0 until activeCount) {
                val pt = projectedPool[sortedIndices[k]]
                if (pt.pz >= 0f) break
                drawCircle(
                    color = particleColor(pt.colorType, pt.alpha * 0.72f),
                    radius = pt.size.coerceAtLeast(1.0f),
                    center = Offset(pt.px, pt.py)
                )
            }

            // Inner Geodesic Wireframe Meridian Shell (2 subtle ellipses)
            if (!ecoMode && condensation > 0.35f) {
                val latticeSegs = 28
                val latticeR = sphereBaseRadius * 0.76f
                for (m in 0 until 2) {
                    val rot = m * (PI.toFloat() / 2f) + t * 0.22f
                    latticePath.reset()
                    for (s in 0..latticeSegs) {
                        val rad = (s.toFloat() / latticeSegs) * (2f * PI.toFloat())
                        project3DX(
                            latticeR * sin(rad) * cos(rot),
                            latticeR * cos(rad),
                            latticeR * sin(rad) * sin(rot),
                            scratchPt
                        )
                        if (s == 0) latticePath.moveTo(scratchPt.px, scratchPt.py)
                        else latticePath.lineTo(scratchPt.px, scratchPt.py)
                    }
                    drawPath(
                        path = latticePath,
                        color = primaryColor.copy(alpha = 0.13f * condensation),
                        style = Stroke(width = 0.85.dp.toPx())
                    )
                }
            }

            // ----------------------------------------------------
            // 5. ARC REACTOR FUSION CORE + IRIS + SPECTRAL CROWN
            // ----------------------------------------------------
            project3DX(0f, 0f, 0f, scratchPt)
            val coreX = scratchPt.px
            val coreY = scratchPt.py

            var coreRadius = 22f * scaleFactor * condensation
            coreRadius += when {
                isSpeaking -> (4.5f + sin(t * 10f) * 3.8f + normalizedAudio * 13f) * scaleFactor
                isListening -> (3f + normalizedAudio * 9.5f) * scaleFactor
                isThinking -> (4f + sin(t * 14f) * 3.8f) * scaleFactor
                else -> sin(t * 2f) * 2.3f * scaleFactor
            }
            coreRadius = coreRadius.coerceAtLeast(8f)

            // Layer A: Outer Volumetric Aura
            val outerAuraRadius = coreRadius * (2.85f + if (isSpeaking) normalizedAudio * 0.85f else 0.35f)
            drawCircle(
                brush = Brush.radialGradient(
                    0.0f to brightColor.copy(alpha = 0.62f * condensation),
                    0.42f to blueColor.copy(alpha = 0.30f * condensation),
                    0.76f to indigoColor.copy(alpha = 0.10f * condensation),
                    1.0f to Color.Transparent,
                    center = Offset(coreX, coreY),
                    radius = outerAuraRadius
                ),
                radius = outerAuraRadius,
                center = Offset(coreX, coreY)
            )

            // Layer B: Radial Spectral Audio Crown (30 petals around core)
            val petalCount = if (ecoMode) 18 else 30
            val petalInnerR = coreRadius * 1.28f
            for (pIdx in 0 until petalCount) {
                val ang = (pIdx.toFloat() / petalCount) * (2f * PI.toFloat()) + t * 0.45f
                val waveA = sin(pIdx * 0.8f + t * (if (isSpeaking) 12f else 3.5f))
                val waveB = cos(pIdx * 1.7f - t * 7f)
                val audioAmp = when {
                    isSpeaking -> 4f + (normalizedAudio * 22f + 6f) * abs(waveA * 0.65f + waveB * 0.35f)
                    isListening -> 3f + normalizedAudio * 15f * abs(waveA)
                    isThinking -> 4f + 5.5f * abs(waveA)
                    else -> 2f + 1.8f * abs(waveA)
                }
                val pOuterR = petalInnerR + audioAmp * scaleFactor
                val pAlpha = ((if (isSpeaking || isListening) 0.62f + normalizedAudio * 0.34f else 0.34f) * condensation).coerceIn(0.1f, 0.95f)
                drawLine(
                    color = (if (pIdx % 4 == 0) iceWhite else brightColor).copy(alpha = pAlpha),
                    start = Offset(coreX + cos(ang) * petalInnerR, coreY + sin(ang) * petalInnerR),
                    end = Offset(coreX + cos(ang) * pOuterR, coreY + sin(ang) * pOuterR),
                    strokeWidth = (if (pIdx % 2 == 0) 1.5f else 1.05f).dp.toPx(),
                    cap = StrokeCap.Round
                )
            }

            // Layer C: Segmented Turbine Iris Ring (8 curved blades)
            val irisRadius = coreRadius * 1.38f
            val irisRotDeg = (t * (if (isThinking) 160f else if (isSpeaking) 80f else 32f)) % 360f
            val bladeCount = 8
            val bladeStepDeg = 360f / bladeCount
            for (b in 0 until bladeCount) {
                drawArc(
                    color = brightColor.copy(alpha = 0.88f * condensation),
                    startAngle = irisRotDeg + b * bladeStepDeg + 5f,
                    sweepAngle = bladeStepDeg * 0.58f,
                    useCenter = false,
                    topLeft = Offset(coreX - irisRadius, coreY - irisRadius),
                    size = Size(irisRadius * 2f, irisRadius * 2f),
                    style = Stroke(width = 2.0.dp.toPx(), cap = StrokeCap.Round)
                )
            }

            // Counter-rotating Outer Precision Bezel (4 arcs)
            val bezelRadius = coreRadius * 1.62f
            val bezelRotDeg = (-t * (if (isThinking) 108f else 24f)) % 360f
            for (b in 0 until 4) {
                drawArc(
                    color = indigoColor.copy(alpha = 0.65f * condensation),
                    startAngle = bezelRotDeg + b * 90f + 8f,
                    sweepAngle = 68f,
                    useCenter = false,
                    topLeft = Offset(coreX - bezelRadius, coreY - bezelRadius),
                    size = Size(bezelRadius * 2f, bezelRadius * 2f),
                    style = Stroke(width = 1.2.dp.toPx(), cap = StrokeCap.Round)
                )
            }

            // Layer D: Plasma Fusion Sphere
            drawCircle(
                brush = Brush.radialGradient(
                    0.0f to Color.White,
                    0.3f to iceWhite,
                    0.6f to brightColor,
                    0.86f to primaryColor,
                    1.0f to primaryColor.copy(alpha = 0.25f),
                    center = Offset(coreX - coreRadius * 0.2f, coreY - coreRadius * 0.2f),
                    radius = coreRadius
                ),
                radius = coreRadius,
                center = Offset(coreX, coreY)
            )

            // Crisp Specular Inner Aperture Ring
            drawCircle(
                color = Color.White.copy(alpha = 0.92f * condensation),
                radius = coreRadius * 1.12f,
                center = Offset(coreX, coreY),
                style = Stroke(width = 1.45.dp.toPx())
            )

            // Layer E: Expanding Acoustic Shockwave Ripples
            if ((isSpeaking || isListening) && (normalizedAudio > 0.08f || isSpeaking)) {
                val rippleSpeed = 66f * scaleFactor
                val maxSpan = 74f * scaleFactor
                for (rIdx in 0..1) {
                    val rippleRad = coreRadius + ((t * rippleSpeed + rIdx * 34f * scaleFactor) % maxSpan)
                    val rippleAlpha = (1f - (rippleRad - coreRadius) / maxSpan).coerceIn(0f, 1f) * 0.56f
                    drawCircle(
                        color = brightColor.copy(alpha = rippleAlpha),
                        radius = rippleRad,
                        center = Offset(coreX, coreY),
                        style = Stroke(width = 1.3.dp.toPx())
                    )
                }
            }

            // ----------------------------------------------------
            // 6. FRONT HEMISPHERE: CONSTELLATION, RINGS & PARTICLES
            // ----------------------------------------------------
            if (!ecoMode && condensation > 0.45f) {
                val maxLinkDist = (if (isThinking) 44f else 35f) * scaleFactor
                val maxLinkDistSq = maxLinkDist * maxLinkDist
                val step = if (isThinking) 1 else 2
                var a = 0
                while (a < activeCount) {
                    val p1 = projectedPool[sortedIndices[a]]
                    if (p1.pz >= -22f * scaleFactor) {
                        val endB = min(a + 8, activeCount)
                        for (b in (a + 1) until endB) {
                            val p2 = projectedPool[sortedIndices[b]]
                            val dx = p1.px - p2.px
                            val dy = p1.py - p2.py
                            val distSq = dx * dx + dy * dy
                            if (distSq < maxLinkDistSq) {
                                val linkAlpha = (1f - sqrt(distSq) / maxLinkDist) * 0.34f * condensation
                                drawLine(
                                    color = brightColor.copy(alpha = linkAlpha.coerceIn(0.02f, 0.42f)),
                                    start = Offset(p1.px, p1.py),
                                    end = Offset(p2.px, p2.py),
                                    strokeWidth = 0.75.dp.toPx()
                                )
                            }
                        }
                    }
                    a += step
                }
            }

            // Front 3D Orbital Rings (Occluding Core)
            drawSplitRing(
                eqRingPts,
                true,
                brightColor.copy(alpha = (0.60f + if (isSpeaking) normalizedAudio * 0.3f else 0f) * condensation),
                (if (isSpeaking) 1.85f + normalizedAudio * 0.6f else 1.45f).dp.toPx(),
                null
            )
            drawSplitRing(
                gyroRing1Pts,
                true,
                indigoColor.copy(alpha = 0.74f * condensation),
                1.45.dp.toPx(),
                frontGyro1Dash
            )
            drawSplitRing(
                gyroRing2Pts,
                true,
                iceWhite.copy(alpha = 0.56f * condensation),
                1.15.dp.toPx(),
                frontGyro2Dash
            )

            // Orbital Satellite Node riding on Gyro Ring 1
            val satIdx = (((t * 0.35f) % 1f) * ringSegs).toInt().coerceIn(0, ringSegs)
            val satPt = gyroRing1Pts[satIdx]
            if (satPt.pz >= -10f * scaleFactor) {
                drawCircle(
                    color = iceWhite.copy(alpha = 0.95f * condensation),
                    radius = 2.6.dp.toPx(),
                    center = Offset(satPt.px, satPt.py)
                )
            }

            // Front Particles (pz >= 0) with Bokeh & Motion Trails
            val drawTrails = !ecoMode && (isThinking || isSpeaking)
            for (k in 0 until activeCount) {
                val pt = projectedPool[sortedIndices[k]]
                if (pt.pz < 0f) continue

                val rSize = pt.size.coerceAtLeast(1.1f)
                if (!ecoMode && pt.pz > sphereBaseRadius * 0.4f && pt.colorType != HoloParticleColor.CYAN) {
                    drawCircle(
                        color = particleColor(pt.colorType, pt.alpha * 0.22f),
                        radius = rSize * 2.4f,
                        center = Offset(pt.px, pt.py)
                    )
                }

                if (drawTrails) {
                    val dx = pt.px - pt.prevPx
                    val dy = pt.py - pt.prevPy
                    if (dx * dx + dy * dy > 0.25f) {
                        drawLine(
                            color = particleColor(pt.colorType, pt.alpha * 0.45f),
                            start = Offset(pt.px, pt.py),
                            end = Offset(pt.px - dx * 2.4f, pt.py - dy * 2.4f),
                            strokeWidth = rSize * 0.85f,
                            cap = StrokeCap.Round
                        )
                    }
                }

                drawCircle(
                    color = particleColor(pt.colorType, pt.alpha),
                    radius = rSize,
                    center = Offset(pt.px, pt.py)
                )
            }
        }

        // Restrained State Caption matching Web `JarvisHologramCanvas.tsx`
        Row(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 12.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(Color(0xBF020617))
                .border(1.dp, Color(0xE61E293B), RoundedCornerShape(6.dp))
                .padding(horizontal = 12.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text(
                text = statusCaption,
                color = Color(0xFFE2E8F0),
                fontFamily = FontFamily.SansSerif,
                fontWeight = FontWeight.Medium,
                fontSize = 11.sp,
                maxLines = 1
            )
            if (ecoMode) {
                Text(
                    text = "· Éco",
                    color = Color(0xFFFCD34D),
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.sp,
                    maxLines = 1
                )
            }
        }
    }
}
