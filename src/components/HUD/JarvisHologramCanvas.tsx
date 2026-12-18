import { useEffect, useRef, useState } from 'react';
import { HologramState, HologramVisualTelemetry } from '../../lib/core/types';
import { hologramEngine } from '../../lib/core/hologram-engine';

interface JarvisHologramCanvasProps {
  state?: HologramState;
  audioLevel?: number; // 0 to 100
  intensity?: number; // 0.1 to 2.5
  ecoMode?: boolean;
  width?: number;
  height?: number;
  interactive?: boolean;
  className?: string;
  onCoreClick?: () => void;
}

interface HologramParticle {
  theta: number;
  phi: number;
  baseRadius: number;
  radius: number;
  speedTheta: number;
  speedPhi: number;
  size: number;
  alpha: number;
  pulsePhase: number;
  liftY: number;
  colorType: 'cyan' | 'indigo' | 'bright' | 'white';
}

interface ProjectedPt {
  px: number;
  py: number;
  pz: number;
  prevPx: number;
  prevPy: number;
  scale: number;
  size: number;
  alpha: number;
  colorType: 'cyan' | 'indigo' | 'bright' | 'white';
  isPeak: boolean;
}

interface RingPt {
  px: number;
  py: number;
  pz: number;
}

interface BeamMote {
  phase: number;
  offsetFrac: number;
  speed: number;
  size: number;
}

export const JarvisHologramCanvas: React.FC<JarvisHologramCanvasProps> = ({
  state,
  audioLevel = 0,
  intensity = 1.0,
  ecoMode = false,
  width,
  height,
  interactive = true,
  className = '',
  onCoreClick,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [telemetry, setTelemetry] = useState<HologramVisualTelemetry>(() => hologramEngine.telemetry);

  useEffect(() => {
    const unsub = hologramEngine.subscribe((newTelem) => {
      setTelemetry(newTelem);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (state && state !== hologramEngine.state) {
      hologramEngine.setState(state);
    }
  }, [state]);

  useEffect(() => {
    hologramEngine.setAudioLevel(audioLevel);
  }, [audioLevel]);

  useEffect(() => {
    hologramEngine.setIntensity(intensity);
  }, [intensity]);

  useEffect(() => {
    hologramEngine.setEcoMode(ecoMode);
  }, [ecoMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let animationFrameId: number;
    let lastTime = performance.now();
    let frameCount = 0;
    let lastFpsUpdateTime = performance.now();

    let angleY = 0;
    const angleX = 0.24;
    let angleZ = 0;
    let globalTime = 0;

    // 3D Fibonacci Particle Shell (pre-allocated)
    const MAX_PARTICLES = 240;
    const particles: HologramParticle[] = [];
    const projectedList: ProjectedPt[] = [];

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / MAX_PARTICLES) - Math.PI / 2;
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const baseRadius = 84 + (Math.random() * 26 - 13);
      const roll = i % 7;
      const colorType: HologramParticle['colorType'] =
        roll === 0 ? 'white' : roll === 1 || roll === 2 ? 'bright' : roll === 3 ? 'indigo' : 'cyan';

      particles.push({
        theta,
        phi,
        baseRadius,
        radius: baseRadius,
        speedTheta: (0.003 + (i % 5) * 0.0014) * (i % 2 === 0 ? 1 : -1),
        speedPhi: (0.0012 + (i % 4) * 0.0008) * (i % 3 === 0 ? 1 : -1),
        size: 1.15 + (i % 4) * 0.48,
        alpha: 0.38 + (i % 5) * 0.11,
        pulsePhase: (i * 0.6180339887) % (Math.PI * 2),
        liftY: (i * 17) % 180,
        colorType,
      });

      projectedList.push({
        px: 0,
        py: 0,
        pz: 0,
        prevPx: 0,
        prevPy: 0,
        scale: 1,
        size: 1.5,
        alpha: 0.6,
        colorType,
        isPeak: false,
      });
    }

    // Pre-allocated Beam Motes
    const beamMotes: BeamMote[] = Array.from({ length: 18 }, (_, i) => ({
      phase: i / 18,
      offsetFrac: ((i * 0.381966) % 1) * 2 - 1,
      speed: 0.24 + (i % 5) * 0.06,
      size: 1.0 + (i % 3) * 0.5,
    }));

    // Pre-allocated Ring Coordinate Buffers (up to 64 segments)
    const RING_MAX_SEG = 64;
    const eqRingPts: RingPt[] = Array.from({ length: RING_MAX_SEG + 1 }, () => ({ px: 0, py: 0, pz: 0 }));
    const gyroRing1Pts: RingPt[] = Array.from({ length: RING_MAX_SEG + 1 }, () => ({ px: 0, py: 0, pz: 0 }));
    const gyroRing2Pts: RingPt[] = Array.from({ length: RING_MAX_SEG + 1 }, () => ({ px: 0, py: 0, pz: 0 }));
    const sortedIndices: number[] = Array.from({ length: MAX_PARTICLES }, (_, i) => i);

    let logicalW = width || 340;
    let logicalH = height || 400;

    const handleResize = () => {
      if (!containerRef.current || !canvas) return;
      const rect = containerRef.current.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = width || rect.width || 340;
      const h = height || rect.height || 400;
      logicalW = w;
      logicalH = h;

      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    handleResize();
    const resizeObserver = new ResizeObserver(handleResize);
    if (containerRef.current) resizeObserver.observe(containerRef.current);

    const rgbaForType = (type: HologramParticle['colorType'], alpha: number, alertMode: boolean) => {
      if (alertMode) {
        if (type === 'white') return `rgba(254, 226, 226, ${alpha})`;
        if (type === 'bright') return `rgba(251, 146, 60, ${alpha})`;
        return `rgba(248, 113, 113, ${alpha})`;
      }
      switch (type) {
        case 'white':
          return `rgba(224, 242, 254, ${alpha})`;
        case 'bright':
          return `rgba(56, 189, 248, ${alpha})`;
        case 'indigo':
          return `rgba(99, 102, 241, ${alpha})`;
        case 'cyan':
        default:
          return `rgba(6, 182, 212, ${alpha})`;
      }
    };

    const drawSplitRing = (
      pts: RingPt[],
      segCount: number,
      drawFrontHalf: boolean,
      strokeStyle: string,
      lineWidth: number,
      dash?: number[]
    ) => {
      ctx.save();
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      if (dash) ctx.setLineDash(dash);

      let drawing = false;
      ctx.beginPath();
      for (let i = 0; i <= segCount; i++) {
        const pt = pts[i];
        const isFront = pt.pz >= 0;
        if (isFront === drawFrontHalf) {
          if (!drawing) {
            ctx.moveTo(pt.px, pt.py);
            drawing = true;
          } else {
            ctx.lineTo(pt.px, pt.py);
          }
        } else {
          drawing = false;
        }
      }
      ctx.stroke();
      ctx.restore();
    };

    const render = (currentTime: number) => {
      const rawDelta = Math.min((currentTime - lastTime) / 1000, 0.08);
      const delta = prefersReducedMotion ? rawDelta * 0.25 : rawDelta;
      lastTime = currentTime;
      globalTime += delta;

      frameCount++;
      if (currentTime - lastFpsUpdateTime > 800) {
        const currentFps = (frameCount * 1000) / (currentTime - lastFpsUpdateTime);
        hologramEngine.reportFps(currentFps);
        frameCount = 0;
        lastFpsUpdateTime = currentTime;
      }

      const curTelem = hologramEngine.telemetry;
      const curState = curTelem.state;
      const curAudio = curTelem.audioLevel;
      const normAudio = Math.min(1, Math.max(0, curAudio / 100));
      const curIntensity = curTelem.intensity;
      const beamHeight = curTelem.beamHeight;
      const condensation = curTelem.coreCondensation;
      const glitch = curTelem.glitchFactor || 0;
      const isAlertPulse = glitch > 0.2;
      const isDegraded = curTelem.autoDegraded || ecoMode;

      const requestedCount = isDegraded ? 90 : Math.min(MAX_PARTICLES, curTelem.particleDensity || 200);
      const activeCount = Math.max(0, requestedCount);

      const w = logicalW;
      const h = logicalH;
      const centerX = w / 2;
      const centerY = h * 0.43;
      const baseY = h * 0.87;
      const fitScale = Math.min(1.18, Math.max(0.62, Math.min(w / 320, h / 295)));

      ctx.clearRect(0, 0, w, h);

      if (curState === 'hidden') {
        animationFrameId = requestAnimationFrame(render);
        return;
      }

      const bass = curTelem.bassEnergy || 0;
      const mid = curTelem.midEnergy || 0;
      const treble = curTelem.trebleEnergy || 0;
      const energyLevel = curTelem.energyLevel || 'SILENCE';

      let rotSpeed = curTelem.rotationSpeed;
      if (curState === 'thinking') {
        rotSpeed = 3.8;
      } else if (curState === 'listening') {
        rotSpeed = 1.4 + normAudio * 1.9;
      } else if (curState === 'speaking') {
        rotSpeed = 1.4 + mid * 2.1 + normAudio * 2.4;
      } else {
        rotSpeed = 0.65;
      }
      angleY += rotSpeed * delta * 0.58;
      angleZ = Math.sin(globalTime * 0.65) * 0.065;

      // Palette tones calibrated to Obsidian Dark
      const primaryRgb = isAlertPulse ? '239, 68, 68' : '6, 182, 212';
      const brightRgb = isAlertPulse ? '251, 146, 60' : '56, 189, 248';
      const indigoRgb = isAlertPulse ? '220, 38, 38' : '99, 102, 241';
      const blueRgb = isAlertPulse ? '248, 113, 113' : '59, 130, 246';

      // ----------------------------------------------------
      // 0. DEEP ATMOSPHERIC VIGNETTE & OPTICAL RETICLE
      // ----------------------------------------------------
      const ambientR = 170 * fitScale;
      const bgGlow = ctx.createRadialGradient(centerX, centerY, 12, centerX, centerY, ambientR);
      bgGlow.addColorStop(0, `rgba(${primaryRgb}, ${0.14 * condensation * curIntensity})`);
      bgGlow.addColorStop(0.55, `rgba(${indigoRgb}, ${0.06 * condensation * curIntensity})`);
      bgGlow.addColorStop(1, 'rgba(9, 13, 20, 0)');
      ctx.fillStyle = bgGlow;
      ctx.beginPath();
      ctx.arc(centerX, centerY, ambientR, 0, Math.PI * 2);
      ctx.fill();

      if (!isDegraded && condensation > 0.25) {
        const reticleR = 114 * fitScale * condensation;
        ctx.save();
        ctx.strokeStyle = `rgba(${brightRgb}, ${0.075 * curIntensity})`;
        ctx.lineWidth = 0.9;

        // Outer precision ring
        ctx.beginPath();
        ctx.arc(centerX, centerY, reticleR, 0, Math.PI * 2);
        ctx.stroke();

        // Inner calibration ring
        ctx.setLineDash([3, 7]);
        ctx.beginPath();
        ctx.arc(centerX, centerY, reticleR * 0.78, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // 24 subtle degree ticks
        ctx.beginPath();
        for (let tIdx = 0; tIdx < 24; tIdx++) {
          const a = (tIdx / 24) * Math.PI * 2 + globalTime * 0.05;
          const rIn = reticleR - (tIdx % 6 === 0 ? 7 : 3.5);
          const rOut = reticleR + (tIdx % 6 === 0 ? 3.5 : 1.5);
          ctx.moveTo(centerX + Math.cos(a) * rIn, centerY + Math.sin(a) * rIn);
          ctx.lineTo(centerX + Math.cos(a) * rOut, centerY + Math.sin(a) * rOut);
        }
        ctx.stroke();

        // Delicate broken optical crosshairs
        ctx.strokeStyle = `rgba(${brightRgb}, ${0.06 * curIntensity})`;
        ctx.beginPath();
        ctx.moveTo(centerX - reticleR - 14, centerY);
        ctx.lineTo(centerX - reticleR + 8, centerY);
        ctx.moveTo(centerX + reticleR - 8, centerY);
        ctx.lineTo(centerX + reticleR + 14, centerY);
        ctx.restore();
      }

      // ----------------------------------------------------
      // 1. TRIPLE-TIER ISOMETRIC PROJECTOR PEDESTAL
      // ----------------------------------------------------
      const baseRadiusX = (108 + (curState === 'speaking' ? bass * 20 + normAudio * 10 : normAudio * 6)) * condensation * fitScale;
      const baseRadiusY = (27 + (curState === 'speaking' ? bass * 6 + normAudio * 3 : normAudio * 2)) * condensation * fitScale;
      const baseGlow = Math.min(1.4, curTelem.glowIntensity * curIntensity);

      if (condensation > 0.05) {
        ctx.save();
        ctx.translate(centerX, baseY);

        // Floor specular reflection pool
        const groundGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, baseRadiusX * 1.45);
        groundGrad.addColorStop(0, `rgba(${brightRgb}, ${0.42 * baseGlow})`);
        groundGrad.addColorStop(0.42, `rgba(${primaryRgb}, ${0.18 * baseGlow})`);
        groundGrad.addColorStop(0.75, `rgba(${indigoRgb}, ${0.08 * baseGlow})`);
        groundGrad.addColorStop(1, 'rgba(9, 13, 20, 0)');
        ctx.fillStyle = groundGrad;
        ctx.beginPath();
        ctx.ellipse(0, 0, baseRadiusX * 1.45, baseRadiusY * 1.5, 0, 0, Math.PI * 2);
        ctx.fill();

        // Outer calibrated tick ellipse (rotates slowly)
        const tickRot = -globalTime * (0.28 + (curState === 'speaking' ? mid * 0.4 : 0));
        ctx.strokeStyle = `rgba(${primaryRgb}, ${0.5 * curIntensity})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.ellipse(0, 0, baseRadiusX * 1.06, baseRadiusY * 1.06, 0, 0, Math.PI * 2);
        ctx.stroke();

        if (!isDegraded) {
          ctx.beginPath();
          const baseTicks = 32;
          for (let b = 0; b < baseTicks; b++) {
            const a = (b / baseTicks) * Math.PI * 2 + tickRot;
            const len = b % 4 === 0 ? 1.12 : 1.085;
            ctx.moveTo(Math.cos(a) * baseRadiusX * 1.02, Math.sin(a) * baseRadiusY * 1.02);
            ctx.lineTo(Math.cos(a) * baseRadiusX * len, Math.sin(a) * baseRadiusY * len);
          }
          ctx.strokeStyle = `rgba(${brightRgb}, ${0.42 * curIntensity})`;
          ctx.lineWidth = 1.0;
          ctx.stroke();
        }

        // Middle rotating dashed bezel
        const midPhase = -globalTime * (0.5 + (curState === 'speaking' ? mid * 0.7 : 0));
        ctx.strokeStyle = `rgba(${brightRgb}, ${0.8 * curIntensity})`;
        ctx.lineWidth = 1.7;
        ctx.setLineDash([14 * fitScale, 8 * fitScale, 4 * fitScale, 8 * fitScale]);
        ctx.lineDashOffset = midPhase * 28;
        ctx.beginPath();
        ctx.ellipse(0, 0, baseRadiusX * 0.88, baseRadiusY * 0.88, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Inner counter-rotating blue ring
        ctx.strokeStyle = `rgba(${blueRgb}, ${0.85 * curIntensity})`;
        ctx.lineWidth = 1.3;
        ctx.setLineDash([7 * fitScale, 7 * fitScale]);
        ctx.lineDashOffset = -midPhase * 42;
        ctx.beginPath();
        ctx.ellipse(0, 0, baseRadiusX * 0.64, baseRadiusY * 0.64, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Central Fresnel Emitter Dish & Mirror Reflection Bounce
        const lensGrad = ctx.createRadialGradient(0, -1, 1, 0, 0, baseRadiusX * 0.36);
        lensGrad.addColorStop(0, `rgba(224, 242, 254, ${0.75 * condensation})`);
        lensGrad.addColorStop(0.5, `rgba(${brightRgb}, ${0.45 * condensation})`);
        lensGrad.addColorStop(1, `rgba(${primaryRgb}, 0.1)`);
        ctx.fillStyle = lensGrad;
        ctx.beginPath();
        ctx.ellipse(0, 0, baseRadiusX * 0.34, baseRadiusY * 0.34, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = `rgba(224, 242, 254, ${0.9 * condensation})`;
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // 4 Orbital Anchor Pips
        for (let q = 0; q < 4; q++) {
          const a = (q * Math.PI) / 2 + globalTime * 0.35;
          const px = Math.cos(a) * (baseRadiusX * 1.13);
          const py = Math.sin(a) * (baseRadiusY * 1.13);
          ctx.fillStyle = `rgba(${brightRgb}, ${0.95 * condensation})`;
          ctx.beginPath();
          ctx.arc(px, py, 2.0 * fitScale, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }

      // ----------------------------------------------------
      // 2. VOLUMETRIC PROJECTION BEAM & ASCENDING MOTES
      // ----------------------------------------------------
      if (beamHeight > 0.02) {
        ctx.save();
        const curBeamTop = baseY - (baseY - (centerY - 94 * fitScale)) * beamHeight;

        // Soft Wide Outer Cone
        const outerSpread = (102 + (curState === 'speaking' ? normAudio * 18 : 0)) * fitScale * condensation;
        const beamAlpha = (curState === 'speaking' ? 0.24 + mid * 0.2 + normAudio * 0.18 : 0.24) * curIntensity;
        const outerBeamGrad = ctx.createLinearGradient(centerX, baseY, centerX, curBeamTop);
        outerBeamGrad.addColorStop(0, `rgba(${primaryRgb}, ${beamAlpha})`);
        outerBeamGrad.addColorStop(0.42, `rgba(${blueRgb}, ${0.12 * curIntensity})`);
        outerBeamGrad.addColorStop(0.85, `rgba(${indigoRgb}, ${0.04 * curIntensity})`);
        outerBeamGrad.addColorStop(1, 'rgba(6, 182, 212, 0)');

        ctx.fillStyle = outerBeamGrad;
        ctx.beginPath();
        ctx.moveTo(centerX - baseRadiusX * 0.72, baseY);
        ctx.lineTo(centerX - outerSpread, curBeamTop);
        ctx.lineTo(centerX + outerSpread, curBeamTop);
        ctx.lineTo(centerX + baseRadiusX * 0.72, baseY);
        ctx.closePath();
        ctx.fill();

        // Focused Inner Core Beam
        const innerSpread = outerSpread * 0.48;
        const innerBeamGrad = ctx.createLinearGradient(centerX, baseY, centerX, curBeamTop + 18 * fitScale);
        innerBeamGrad.addColorStop(0, `rgba(${brightRgb}, ${beamAlpha * 1.15})`);
        innerBeamGrad.addColorStop(0.5, `rgba(${brightRgb}, ${0.14 * curIntensity})`);
        innerBeamGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');

        ctx.fillStyle = innerBeamGrad;
        ctx.beginPath();
        ctx.moveTo(centerX - baseRadiusX * 0.34, baseY);
        ctx.lineTo(centerX - innerSpread, curBeamTop + 18 * fitScale);
        ctx.lineTo(centerX + innerSpread, curBeamTop + 18 * fitScale);
        ctx.lineTo(centerX + baseRadiusX * 0.34, baseY);
        ctx.closePath();
        ctx.fill();

        // Delicate Perspective Beam Strands
        const strandCount = isDegraded ? 4 : 6;
        for (let s = 0; s < strandCount; s++) {
          const frac = (s - (strandCount - 1) / 2) / ((strandCount - 1) / 2);
          const xOff = frac * (baseRadiusX * 0.56);
          const topXOff = frac * (outerSpread * 0.78);
          const strandAlpha = (0.14 + 0.12 * Math.sin(globalTime * 3.2 + s * 0.9)) * curIntensity * condensation;

          ctx.strokeStyle = `rgba(${brightRgb}, ${strandAlpha})`;
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(centerX + xOff, baseY);
          ctx.lineTo(centerX + topXOff, curBeamTop + 8 * fitScale);
          ctx.stroke();
        }

        // Ascending Beam Motes
        if (!isDegraded) {
          const moteCount = beamMotes.length;
          const beamSpan = baseY - curBeamTop;
          if (beamSpan > 20) {
            for (let m = 0; m < moteCount; m++) {
              const mote = beamMotes[m];
              const progress = (mote.phase + globalTime * mote.speed * (curState === 'thinking' ? 1.8 : 1)) % 1;
              const my = baseY - progress * beamSpan;
              const halfWidthAtY = (baseRadiusX * 0.65) * (1 - progress) + outerSpread * 0.75 * progress;
              const mx = centerX + mote.offsetFrac * halfWidthAtY + Math.sin(globalTime * 2.5 + m) * 4;
              const mAlpha = Math.sin(progress * Math.PI) * 0.55 * condensation * curIntensity;

              ctx.fillStyle = `rgba(224, 242, 254, ${mAlpha})`;
              ctx.beginPath();
              ctx.arc(mx, my, mote.size * fitScale, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }

        ctx.restore();
      }

      // ----------------------------------------------------
      // 3. 3D PROJECTION HELPER & SPHERE GEOMETRY
      // ----------------------------------------------------
      const CAMERA_DIST = 320 * fitScale;
      const cosY = Math.cos(angleY);
      const sinY = Math.sin(angleY);
      const cosX = Math.cos(angleX);
      const sinX = Math.sin(angleX);
      const cosZ = Math.cos(angleZ);
      const sinZ = Math.sin(angleZ);

      const project3D = (x: number, y: number, z: number) => {
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        const y2 = y * cosX - z1 * sinX;
        const z2 = y * sinX + z1 * cosX;
        const x3 = x1 * cosZ - y2 * sinZ;
        const y3 = x1 * sinZ + y2 * cosZ;
        const scale = CAMERA_DIST / (CAMERA_DIST + z2);
        return {
          px: centerX + x3 * scale,
          py: centerY + y3 * scale,
          pz: z2,
          scale,
        };
      };

      let sphereBaseRadius = 86 * fitScale * condensation;
      if (curState === 'listening') {
        sphereBaseRadius += normAudio * 17 * fitScale;
      } else if (curState === 'speaking') {
        sphereBaseRadius += (bass * 18 + mid * 10 + normAudio * 14) * fitScale;
      } else if (curState === 'thinking') {
        sphereBaseRadius = (79 + Math.sin(globalTime * 10) * 4.5) * fitScale * condensation;
      }

      // Update & project particles (store prev position for subtle velocity streaks)
      const radiusRatio = sphereBaseRadius / 86;
      for (let i = 0; i < activeCount; i++) {
        const p = particles[i];
        const prevTheta = p.theta;
        const prevPhi = p.phi;

        if (curState === 'appearing') {
          p.liftY = Math.max(0, p.liftY - delta * 220);
        } else if (curState === 'thinking') {
          p.theta += p.speedTheta * 5.2 * (delta * 60);
          p.phi += p.speedPhi * 3.0 * (delta * 60);
          p.radius = p.baseRadius * (0.76 + 0.24 * Math.sin(globalTime * 4.5 + i));
        } else if (curState === 'listening') {
          p.theta += p.speedTheta * (1.5 + normAudio * 2.2) * (delta * 60);
          p.radius = p.baseRadius + Math.sin(globalTime * 5.5 + i) * (normAudio * 14);
        } else if (curState === 'speaking') {
          const speedMult = 1.5 + normAudio * 2.4 + treble * 1.4;
          p.theta += p.speedTheta * speedMult * (delta * 60);
          p.phi += p.speedPhi * (1.2 + mid * 1.4) * (delta * 60);
          p.radius = p.baseRadius + Math.sin(globalTime * 11 + p.phi * 5) * (bass * 14 + normAudio * 10);
        } else {
          p.theta += p.speedTheta * (delta * 60);
          p.phi += p.speedPhi * (delta * 60);
          p.radius = p.baseRadius + Math.sin(globalTime * 1.6 + p.pulsePhase) * 3.5;
        }

        const r = p.radius * radiusRatio;
        const x3d = r * Math.cos(p.phi) * Math.sin(p.theta);
        const y3d = r * Math.sin(p.phi);
        const z3d = r * Math.cos(p.phi) * Math.cos(p.theta);
        const proj = project3D(x3d, y3d, z3d);

        // Previous projected spot for comet trail
        const px3d = r * Math.cos(prevPhi) * Math.sin(prevTheta);
        const py3d = r * Math.sin(prevPhi);
        const pz3d = r * Math.cos(prevPhi) * Math.cos(prevTheta);
        const prevProj = project3D(px3d, py3d, pz3d);

        const depthAlpha = Math.max(0.14, Math.min(1.0, (proj.pz + 115 * fitScale) / (215 * fitScale)));
        const voiceBoost = curState === 'speaking' ? 0.22 * normAudio : 0;
        const finalAlpha = Math.min(1.0, (p.alpha + voiceBoost) * depthAlpha * curIntensity * condensation);

        const pt = projectedList[i];
        pt.px = proj.px;
        pt.py = proj.py;
        pt.pz = proj.pz;
        pt.prevPx = prevProj.px;
        pt.prevPy = prevProj.py;
        pt.scale = proj.scale;
        pt.size = (p.size + (curState === 'speaking' && energyLevel === 'PEAK' ? 0.7 : 0)) * fitScale * proj.scale;
        pt.alpha = finalAlpha;
        pt.colorType = p.colorType;
        pt.isPeak = curState === 'speaking' && energyLevel === 'PEAK' && i % 3 === 0;
      }

      // Compute 3-Axis Precessing 3D Gyroscope Rings
      const ringSegs = isDegraded ? 32 : 56;
      if (condensation > 0.25) {
        // Ring 1: Equatorial Harmonic Wave Ring
        const eqR = sphereBaseRadius + 15 * fitScale;
        for (let s = 0; s <= ringSegs; s++) {
          const rad = (s / ringSegs) * Math.PI * 2;
          const rx = eqR * Math.cos(rad);
          const rz = eqR * Math.sin(rad);
          const ry =
            curState === 'speaking'
              ? Math.sin(rad * 4 + globalTime * 8) * (4 + mid * 16 + normAudio * 10) * fitScale
              : curState === 'listening'
              ? Math.sin(rad * 5 - globalTime * 5) * (2.5 + normAudio * 8) * fitScale
              : Math.sin(rad * 3 + globalTime * 3.5) * 2.2 * fitScale;
          const rp = project3D(rx, ry, rz);
          eqRingPts[s].px = rp.px;
          eqRingPts[s].py = rp.py;
          eqRingPts[s].pz = rp.pz;
        }

        // Ring 2: Tilted Gyroscopic Gimbal Ring (+32° tilt, precessing)
        const g1R = sphereBaseRadius + 24 * fitScale;
        const g1Tilt = 0.56;
        const g1Prec = globalTime * (curState === 'thinking' ? 1.5 : 0.45);
        const cosT1 = Math.cos(g1Tilt);
        const sinT1 = Math.sin(g1Tilt);
        const cosP1 = Math.cos(g1Prec);
        const sinP1 = Math.sin(g1Prec);
        for (let s = 0; s <= ringSegs; s++) {
          const rad = (s / ringSegs) * Math.PI * 2;
          const lx = g1R * Math.cos(rad);
          const lz = g1R * Math.sin(rad);
          // Tilt around X then precess around Y
          const ty = -lz * sinT1;
          const tz = lz * cosT1;
          const wx = lx * cosP1 + tz * sinP1;
          const wz = -lx * sinP1 + tz * cosP1;
          const rp = project3D(wx, ty, wz);
          gyroRing1Pts[s].px = rp.px;
          gyroRing1Pts[s].py = rp.py;
          gyroRing1Pts[s].pz = rp.pz;
        }

        // Ring 3: Counter-Tilted Meridian Accelerator Ring (-48° tilt, counter-precessing)
        const g2R = sphereBaseRadius + 9 * fitScale;
        const g2Tilt = -0.84;
        const g2Prec = -globalTime * (curState === 'thinking' ? 2.1 : 0.68);
        const cosT2 = Math.cos(g2Tilt);
        const sinT2 = Math.sin(g2Tilt);
        const cosP2 = Math.cos(g2Prec);
        const sinP2 = Math.sin(g2Prec);
        for (let s = 0; s <= ringSegs; s++) {
          const rad = (s / ringSegs) * Math.PI * 2;
          const lx = g2R * Math.cos(rad);
          const lz = g2R * Math.sin(rad);
          const ty = -lz * sinT2;
          const tz = lz * cosT2;
          const wx = lx * cosP2 + tz * sinP2;
          const wz = -lx * sinP2 + tz * cosP2;
          const rp = project3D(wx, ty, wz);
          gyroRing2Pts[s].px = rp.px;
          gyroRing2Pts[s].py = rp.py;
          gyroRing2Pts[s].pz = rp.pz;
        }
      }

      // Sort indices back-to-front without mutating pool references
      const activeIndices = sortedIndices.slice(0, activeCount);
      activeIndices.sort((ia, ib) => projectedList[ia].pz - projectedList[ib].pz);

      // ----------------------------------------------------
      // 4. BACK HEMISPHERE: RINGS, PARTICLES & CONSTELLATION
      // ----------------------------------------------------
      if (condensation > 0.25) {
        drawSplitRing(gyroRing1Pts, ringSegs, false, `rgba(${indigoRgb}, ${0.26 * condensation * curIntensity})`, 1.2, [10, 6]);
        drawSplitRing(gyroRing2Pts, ringSegs, false, `rgba(${blueRgb}, ${0.22 * condensation * curIntensity})`, 1.0, [4, 6]);
        drawSplitRing(eqRingPts, ringSegs, false, `rgba(${primaryRgb}, ${0.25 * condensation * curIntensity})`, 1.1);
      }

      // Draw Back Particles (pz < 0)
      for (let k = 0; k < activeIndices.length; k++) {
        const pt = projectedList[activeIndices[k]];
        if (pt.pz >= 0) break;
        ctx.fillStyle = rgbaForType(pt.isPeak ? 'white' : pt.colorType, pt.alpha * 0.72, isAlertPulse);
        ctx.beginPath();
        ctx.arc(pt.px, pt.py, Math.max(0.6, pt.size), 0, Math.PI * 2);
        ctx.fill();
      }

      // Inner Geodesic Wireframe Meridian Shell (2 subtle ellipses)
      if (!isDegraded && condensation > 0.35) {
        ctx.save();
        ctx.strokeStyle = `rgba(${primaryRgb}, ${0.13 * condensation * curIntensity})`;
        ctx.lineWidth = 0.85;
        const latticeSegs = 32;
        const latticeR = sphereBaseRadius * 0.76;
        for (let m = 0; m < 2; m++) {
          const rot = m * (Math.PI / 2) + globalTime * 0.22;
          ctx.beginPath();
          for (let s = 0; s <= latticeSegs; s++) {
            const rad = (s / latticeSegs) * Math.PI * 2;
            const lx = latticeR * Math.sin(rad) * Math.cos(rot);
            const ly = latticeR * Math.cos(rad);
            const lz = latticeR * Math.sin(rad) * Math.sin(rot);
            const rp = project3D(lx, ly, lz);
            if (s === 0) ctx.moveTo(rp.px, rp.py);
            else ctx.lineTo(rp.px, rp.py);
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      // ----------------------------------------------------
      // 5. ARC REACTOR FUSION CORE + IRIS + SPECTRAL CROWN
      // ----------------------------------------------------
      if (condensation > 0.1) {
        ctx.save();
        const coreProj = project3D(0, 0, 0);

        let coreRadius = 22 * fitScale * condensation * Math.min(1.3, curIntensity);
        if (curState === 'idle') {
          coreRadius += Math.sin(globalTime * 2.0) * 2.5 * fitScale;
        } else if (curState === 'listening') {
          coreRadius += (3 + normAudio * 10) * fitScale;
        } else if (curState === 'thinking') {
          coreRadius += (4 + Math.sin(globalTime * 14) * 4) * fitScale;
        } else if (curState === 'speaking') {
          const speechPulse = Math.sin(globalTime * (8 + mid * 10)) * (3.5 + mid * 5);
          coreRadius += (5 + speechPulse + bass * 14 + normAudio * 11) * fitScale;
          if (energyLevel === 'PEAK') coreRadius += 6 * fitScale;
        }
        coreRadius = Math.max(4, coreRadius);

        // Layer A: Outer Volumetric Halo
        const outerAuraRad = coreRadius * (2.9 + (curState === 'speaking' ? mid * 1.1 + normAudio * 0.7 : 0.35));
        const outerGrad = ctx.createRadialGradient(
          coreProj.px, coreProj.py, coreRadius * 0.35,
          coreProj.px, coreProj.py, outerAuraRad
        );
        const glowBoost = curState === 'speaking' ? 0.62 + normAudio * 0.32 : 0.56;
        outerGrad.addColorStop(0, `rgba(${brightRgb}, ${glowBoost * curIntensity})`);
        outerGrad.addColorStop(0.42, `rgba(${blueRgb}, ${0.3 * curIntensity})`);
        outerGrad.addColorStop(0.76, `rgba(${indigoRgb}, ${0.1 * curIntensity})`);
        outerGrad.addColorStop(1, 'rgba(9, 13, 20, 0)');
        ctx.fillStyle = outerGrad;
        ctx.beginPath();
        ctx.arc(coreProj.px, coreProj.py, outerAuraRad, 0, Math.PI * 2);
        ctx.fill();

        // Layer B: Radial Spectral Audio Crown (32 plasma equalizer petals around core)
        const petalCount = isDegraded ? 18 : 32;
        const petalInnerR = coreRadius * 1.28;
        ctx.lineCap = 'round';
        for (let pIdx = 0; pIdx < petalCount; pIdx++) {
          const ang = (pIdx / petalCount) * Math.PI * 2 + globalTime * 0.45;
          const waveA = Math.sin(pIdx * 0.8 + globalTime * (curState === 'speaking' ? 12 : 3.5));
          const waveB = Math.cos(pIdx * 1.7 - globalTime * 7);
          const audioAmp =
            curState === 'speaking'
              ? 4 + (normAudio * 18 + bass * 10 + treble * 8) * Math.abs(waveA * 0.65 + waveB * 0.35)
              : curState === 'listening'
              ? 3 + normAudio * 15 * Math.abs(waveA)
              : curState === 'thinking'
              ? 4 + 5.5 * Math.abs(waveA)
              : 2 + 1.8 * Math.abs(waveA);
          const pOuterR = petalInnerR + audioAmp * fitScale;
          const pAlpha = (curState === 'idle' ? 0.32 : 0.58 + normAudio * 0.36) * condensation;
          ctx.strokeStyle =
            pIdx % 4 === 0
              ? `rgba(224, 242, 254, ${pAlpha})`
              : `rgba(${brightRgb}, ${pAlpha})`;
          ctx.lineWidth = pIdx % 2 === 0 ? 1.6 * fitScale : 1.1 * fitScale;
          ctx.beginPath();
          ctx.moveTo(coreProj.px + Math.cos(ang) * petalInnerR, coreProj.py + Math.sin(ang) * petalInnerR);
          ctx.lineTo(coreProj.px + Math.cos(ang) * pOuterR, coreProj.py + Math.sin(ang) * pOuterR);
          ctx.stroke();
        }

        // Layer C: Segmented Turbine Iris Ring (8 curved blades rotating smoothly)
        const irisRadius = coreRadius * 1.38;
        const irisRot = globalTime * (curState === 'thinking' ? 2.8 : curState === 'speaking' ? 1.4 : 0.55);
        const bladeCount = 8;
        const bladeSpan = (Math.PI * 2) / bladeCount;
        ctx.strokeStyle = `rgba(${brightRgb}, ${0.88 * condensation})`;
        ctx.lineWidth = 2.1 * fitScale;
        for (let b = 0; b < bladeCount; b++) {
          const startA = irisRot + b * bladeSpan + 0.08;
          const endA = startA + bladeSpan * 0.58;
          ctx.beginPath();
          ctx.arc(coreProj.px, coreProj.py, irisRadius, startA, endA);
          ctx.stroke();
        }

        // Counter-rotating Outer Precision Bezel (4 long technical arcs)
        const bezelRadius = coreRadius * 1.62;
        const bezelRot = -globalTime * (curState === 'thinking' ? 1.9 : 0.4);
        ctx.strokeStyle = `rgba(${indigoRgb}, ${0.65 * condensation})`;
        ctx.lineWidth = 1.2 * fitScale;
        for (let b = 0; b < 4; b++) {
          const startA = bezelRot + b * (Math.PI / 2) + 0.14;
          const endA = startA + Math.PI / 2 - 0.36;
          ctx.beginPath();
          ctx.arc(coreProj.px, coreProj.py, bezelRadius, startA, endA);
          ctx.stroke();
        }

        // Layer D: Plasma Fusion Sphere
        const coreGrad = ctx.createRadialGradient(
          coreProj.px - coreRadius * 0.22,
          coreProj.py - coreRadius * 0.22,
          0,
          coreProj.px,
          coreProj.py,
          coreRadius
        );
        if (isAlertPulse) {
          coreGrad.addColorStop(0, '#ffffff');
          coreGrad.addColorStop(0.35, '#fecaca');
          coreGrad.addColorStop(0.72, '#ef4444');
          coreGrad.addColorStop(1, 'rgba(220, 38, 38, 0.3)');
        } else if (curState === 'speaking' && energyLevel === 'PEAK') {
          coreGrad.addColorStop(0, '#ffffff');
          coreGrad.addColorStop(0.42, '#e0f2fe');
          coreGrad.addColorStop(0.8, '#38bdf8');
          coreGrad.addColorStop(1, 'rgba(6, 182, 212, 0.4)');
        } else {
          coreGrad.addColorStop(0, '#ffffff');
          coreGrad.addColorStop(0.28, '#e0f2fe');
          coreGrad.addColorStop(0.58, '#38bdf8');
          coreGrad.addColorStop(0.85, '#0284c7');
          coreGrad.addColorStop(1, 'rgba(6, 182, 212, 0.25)');
        }
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(coreProj.px, coreProj.py, coreRadius, 0, Math.PI * 2);
        ctx.fill();

        // Crisp Specular Inner Aperture Ring
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.92 * condensation})`;
        ctx.lineWidth = (curState === 'speaking' && energyLevel === 'PEAK' ? 2.1 : 1.45) * fitScale;
        ctx.beginPath();
        ctx.arc(coreProj.px, coreProj.py, coreRadius * 1.12, 0, Math.PI * 2);
        ctx.stroke();

        // Layer E: Acoustic Shockwave Ripples
        if ((curState === 'speaking' || curState === 'listening') && (curAudio > 8 || curState === 'speaking')) {
          const rippleCount = energyLevel === 'PEAK' ? 2 : 1;
          const maxRippleSpan = 74 * fitScale;
          for (let r = 0; r < rippleCount; r++) {
            const speed = (energyLevel === 'PEAK' ? 92 : 64) * fitScale;
            const rippleRad = coreRadius + ((globalTime * speed + r * 34 * fitScale) % maxRippleSpan);
            const rippleAlpha =
              Math.max(0, 1 - (rippleRad - coreRadius) / maxRippleSpan) *
              (energyLevel === 'PEAK' ? 0.8 : 0.52);
            ctx.strokeStyle =
              energyLevel === 'PEAK'
                ? `rgba(224, 242, 254, ${rippleAlpha})`
                : `rgba(${brightRgb}, ${rippleAlpha})`;
            ctx.lineWidth = (energyLevel === 'PEAK' ? 1.8 : 1.3) * fitScale;
            ctx.beginPath();
            ctx.arc(coreProj.px, coreProj.py, rippleRad, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        ctx.restore();
      }

      // ----------------------------------------------------
      // 6. FRONT HEMISPHERE: CONSTELLATION, PARTICLES & RINGS
      // ----------------------------------------------------
      // Constellation Links among front particles
      if (!isDegraded && condensation > 0.45) {
        const maxDist =
          (curState === 'thinking' ? 44 : curState === 'speaking' ? 38 + normAudio * 9 : 33) * fitScale;
        const maxDistSq = maxDist * maxDist;
        ctx.lineWidth = 0.75;
        const step = curState === 'thinking' ? 1 : 2;
        for (let a = 0; a < activeIndices.length; a += step) {
          const p1 = projectedList[activeIndices[a]];
          if (p1.pz < -24) continue;
          const endB = Math.min(a + 8, activeIndices.length);
          for (let b = a + 1; b < endB; b++) {
            const p2 = projectedList[activeIndices[b]];
            const dx = p1.px - p2.px;
            const dy = p1.py - p2.py;
            const distSq = dx * dx + dy * dy;
            if (distSq < maxDistSq) {
              const linkAlpha = (1 - Math.sqrt(distSq) / maxDist) * 0.34 * curIntensity * condensation;
              ctx.strokeStyle = `rgba(${brightRgb}, ${linkAlpha})`;
              ctx.beginPath();
              ctx.moveTo(p1.px, p1.py);
              ctx.lineTo(p2.px, p2.py);
              ctx.stroke();
            }
          }
        }
      }

      // Front 3D Orbital Rings (Occluding core cleanly)
      if (condensation > 0.25) {
        const eqAlpha = (0.58 + (curState === 'speaking' ? mid * 0.32 : 0)) * curIntensity * condensation;
        drawSplitRing(
          eqRingPts,
          ringSegs,
          true,
          `rgba(${brightRgb}, ${Math.min(1, eqAlpha)})`,
          (curState === 'speaking' ? 1.8 + mid * 0.8 : 1.45) * fitScale
        );
        drawSplitRing(
          gyroRing1Pts,
          ringSegs,
          true,
          `rgba(${indigoRgb}, ${Math.min(1, 0.72 * condensation * curIntensity)})`,
          1.45 * fitScale,
          [14 * fitScale, 7 * fitScale]
        );
        drawSplitRing(
          gyroRing2Pts,
          ringSegs,
          true,
          `rgba(224, 242, 254, ${Math.min(1, 0.56 * condensation * curIntensity)})`,
          1.15 * fitScale,
          [5 * fitScale, 7 * fitScale]
        );

        // Orbital Satellite Node riding on Ring 1
        const satIdx = Math.floor(((globalTime * 0.35) % 1) * ringSegs);
        const satPt = gyroRing1Pts[satIdx];
        if (satPt && satPt.pz >= -12) {
          ctx.fillStyle = `rgba(224, 242, 254, ${0.95 * condensation})`;
          ctx.beginPath();
          ctx.arc(satPt.px, satPt.py, 2.7 * fitScale, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Draw Front Particles (pz >= 0) with subtle motion streaks & bokeh
      const drawTrails = !isDegraded && (curState === 'thinking' || curState === 'speaking');
      for (let k = 0; k < activeIndices.length; k++) {
        const pt = projectedList[activeIndices[k]];
        if (pt.pz < 0) continue;

        const rSize = Math.max(0.75, pt.size);

        // Subtle bokeh halo on closest bright particles
        if (!isDegraded && pt.pz > sphereBaseRadius * 0.42 && pt.colorType !== 'cyan') {
          ctx.fillStyle = rgbaForType(pt.colorType, pt.alpha * 0.22, isAlertPulse);
          ctx.beginPath();
          ctx.arc(pt.px, pt.py, rSize * 2.5, 0, Math.PI * 2);
          ctx.fill();
        }

        // Velocity comet tail when thinking/speaking
        if (drawTrails) {
          const dx = pt.px - pt.prevPx;
          const dy = pt.py - pt.prevPy;
          if (dx * dx + dy * dy > 0.25) {
            ctx.strokeStyle = rgbaForType(pt.colorType, pt.alpha * 0.45, isAlertPulse);
            ctx.lineWidth = rSize * 0.85;
            ctx.beginPath();
            ctx.moveTo(pt.px, pt.py);
            ctx.lineTo(pt.px - dx * 2.4, pt.py - dy * 2.4);
            ctx.stroke();
          }
        }

        ctx.fillStyle = rgbaForType(pt.isPeak ? 'white' : pt.colorType, pt.alpha, isAlertPulse);
        ctx.beginPath();
        ctx.arc(pt.px, pt.py, rSize, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!document.hidden) {
        animationFrameId = requestAnimationFrame(render);
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        cancelAnimationFrame(animationFrameId);
      } else {
        lastTime = performance.now();
        animationFrameId = requestAnimationFrame(render);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    animationFrameId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animationFrameId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      resizeObserver.disconnect();
    };
  }, [width, height, ecoMode]);

  return (
    <div
      ref={containerRef}
      onClick={interactive ? onCoreClick : undefined}
      className={`relative flex items-center justify-center select-none overflow-hidden ${
        interactive ? 'cursor-pointer' : ''
      } ${className}`}
      style={{
        width: width ? `${width}px` : '100%',
        height: height ? `${height}px` : '400px',
      }}
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none"
      />

      {/* Restrained State Caption */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2 pointer-events-none z-10 whitespace-nowrap">
        <div className="px-3 py-1 rounded-md bg-slate-950/75 border border-slate-800/90 backdrop-blur-sm flex items-center gap-2">
          <span className="text-[11px] font-medium tracking-tight text-slate-200">
            {telemetry.state === 'appearing' && 'Initialisation'}
            {telemetry.state === 'idle' && 'En veille'}
            {telemetry.state === 'listening' && 'Écoute active'}
            {telemetry.state === 'thinking' && 'Analyse en cours'}
            {telemetry.state === 'speaking' && 'Synthèse vocale'}
            {telemetry.state === 'disappearing' && 'Mise en veille'}
            {telemetry.state === 'hidden' && 'Inactif'}
          </span>
          {telemetry.autoDegraded && (
            <span className="text-[10px] font-mono text-amber-300">
              · Éco
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
