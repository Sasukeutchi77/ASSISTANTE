import { type FC, useEffect, useRef } from 'react';
import type { HologramState } from '../../lib/core/types';
import { hologramEngine } from '../../lib/core/hologram-engine';

interface Props {
  state?: HologramState;
  audioLevel?: number; // 0 à 100
  intensity?: number;
  ecoMode?: boolean;
  width?: number;
  height?: number;
  interactive?: boolean;
  className?: string;
  onCoreClick?: () => void;
}

const TAU = Math.PI * 2;
const LABELS: Record<HologramState, string> = {
  hidden: 'En veille',
  appearing: 'Activation',
  idle: 'Prêt',
  listening: 'Je vous écoute',
  thinking: 'Réflexion',
  speaking: 'Je réponds',
  disappearing: 'Mise en veille',
};

// Géométrie de l'icosaèdre filaire précalculée une seule fois au chargement du module.
const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_INV_LEN = 1 / Math.hypot(1, PHI);
const ICO_VERTS: readonly [number, number, number][] = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
].map(([x, y, z]) => [x * ICO_INV_LEN, y * ICO_INV_LEN, z * ICO_INV_LEN] as [number, number, number]);

const ICO_EDGES: readonly [number, number][] = (() => {
  const list: [number, number][] = [];
  for (let i = 0; i < ICO_VERTS.length; i++) {
    const a = ICO_VERTS[i];
    for (let j = i + 1; j < ICO_VERTS.length; j++) {
      const b = ICO_VERTS[j];
      if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1.1) {
        list.push([i, j]);
      }
    }
  }
  return list;
})();

const GYRO_RINGS: readonly [number, number, number][] = [
  [1.32, 0.3, 0.7],
  [1.52, -0.45, -0.45],
  [1.72, 0.12, 0.28],
];

function detectLowEndDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const cores = navigator.hardwareConcurrency || 8;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return cores <= 4 || (typeof mem === 'number' && mem <= 3);
}

function createScanlinePattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (typeof document === 'undefined') return null;
  const tile = document.createElement('canvas');
  tile.width = 1;
  tile.height = 4;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;
  tctx.fillStyle = 'rgba(0,0,0,0.16)';
  tctx.fillRect(0, 0, 1, 1);
  return ctx.createPattern(tile, 'repeat');
}

export const JarvisHologramCanvas: FC<Props> = ({
  state,
  audioLevel = 0,
  intensity = 1,
  ecoMode = false,
  width,
  height = 320,
  interactive = true,
  className = '',
  onCoreClick,
}) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (state && state !== hologramEngine.state) hologramEngine.setState(state);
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
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let prefersReduced = motionQuery.matches;
    const lowEndDevice = detectLowEndDevice();

    // Nuage de Fibonacci préalloué (adapté dynamiquement sans réallocation).
    const N_MAX = ecoMode ? 220 : lowEndDevice ? 400 : 600;
    const points = new Float32Array(N_MAX * 3);
    for (let i = 0; i < N_MAX; i++) {
      const y = 1 - (2 * (i + 0.5)) / N_MAX;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const a = i * 2.3999632;
      const base = i * 3;
      points[base] = Math.cos(a) * r;
      points[base + 1] = y;
      points[base + 2] = Math.sin(a) * r;
    }

    // Tampon réutilisé pour la projection de l'icosaèdre (zéro allocation par frame).
    const icoProjX = new Float32Array(ICO_VERTS.length);
    const icoProjY = new Float32Array(ICO_VERTS.length);

    // Motif de lignes de balayage mis en cache (1 fillRect au lieu de ~100 passes destination-out).
    const scanPattern = ecoMode ? null : createScanlinePattern(ctx);

    let raf = 0;
    let isRunning = false;
    let isInViewport = true;
    let isDocVisible = !document.hidden;
    let w = 0;
    let h = 0;
    let dpr = 1;
    let last = performance.now();
    let lastDrawn = 0;
    let fpsWindowStart = performance.now();
    let fpsFrames = 0;
    let spin = 0;
    let t = 0;
    let level = 0;
    let power = hologramEngine.telemetry.state === 'hidden' ? 0.12 : 1;
    let px = 0;
    let py = 0;
    let pedestalGrad: CanvasGradient | null = null;
    let lastPedestalCx = -1;
    let lastPedestalBw = -1;

    const getEffectiveLowPower = () => ecoMode || hologramEngine.telemetry.autoDegraded;

    const applyCanvasSize = () => {
      const nextW = canvas.clientWidth;
      const nextH = canvas.clientHeight;
      if (nextW <= 0 || nextH <= 0) {
        w = 0;
        h = 0;
        return;
      }
      const nextDpr = ecoMode
        ? 1
        : hologramEngine.telemetry.autoDegraded || lowEndDevice
        ? Math.min(window.devicePixelRatio || 1, 1.25)
        : Math.min(window.devicePixelRatio || 1, 1.75);

      if (nextW === w && nextH === h && nextDpr === dpr) return;
      w = nextW;
      h = nextH;
      dpr = nextDpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      pedestalGrad = null;
    };

    const ellipse = (x: number, y: number, rx: number, ry: number, from = 0, to = TAU) => {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, from, to);
      ctx.stroke();
    };

    const renderFrame = (now: number, forceStatic = false) => {
      if (w <= 0 || h <= 0) return;

      const tel = hologramEngine.telemetry;
      const s = tel.state;
      const lowPower = ecoMode || tel.autoDegraded;

      // Limitation douce ~30 FPS en mode économique ou dégradé pour ménager la batterie Android.
      if (!forceStatic && !prefersReduced && lowPower && now - lastDrawn < 31) {
        return;
      }
      lastDrawn = now;

      const dt = Math.min(Math.max((now - last) / 1000, 0), 0.05);
      last = now;

      // Fenêtre glissante de mesure FPS (évite les pics aberrants image par image).
      if (!forceStatic && !prefersReduced) {
        fpsFrames++;
        const elapsed = now - fpsWindowStart;
        if (elapsed >= 600) {
          hologramEngine.reportFps((fpsFrames * 1000) / elapsed);
          fpsFrames = 0;
          fpsWindowStart = now;
        }
      }

      const off = s === 'hidden' || s === 'disappearing';
      const move = prefersReduced || s === 'hidden' ? 0 : 1;

      power += ((off ? 0.12 : 1) - power) * (forceStatic ? 1 : Math.min(1, dt * 3));
      level += (tel.audioLevel / 100 - level) * (forceStatic ? 1 : Math.min(1, dt * 14));
      t += dt * move;
      spin += dt * move * (s === 'thinking' ? 1.7 : s === 'listening' ? 0.6 : 0.25);

      const warm = s === 'thinking';
      const rgb = warm ? '255,190,100' : '111,227,255';
      const gain = Math.max(0.4, Math.min(1.6, tel.intensity));
      const c = (a: number) => `rgba(${rgb},${a * power * gain})`;

      const cx = w / 2;
      const R = Math.min(w * 0.3, h * 0.27);
      const cy = h * 0.43 + (move ? Math.sin(t * 1.3) * 4 : 0);
      const base = h * 0.86;
      const bw = R * 1.25;

      // Accessibilité : met à jour le libellé d'état sur le canvas sans re-render React.
      canvas.setAttribute('aria-label', `Hologramme Jarvis — ${LABELS[s]}`);

      ctx.clearRect(0, 0, w, h);

      // Si totalement masqué, libère le GPU après avoir effacé le canvas.
      if (s === 'hidden') {
        return;
      }

      // Socle métallique du projecteur (dégradé mis en cache tant que la taille ne change pas).
      if (!pedestalGrad || lastPedestalCx !== cx || lastPedestalBw !== bw) {
        const g = ctx.createLinearGradient(cx - bw, 0, cx + bw, 0);
        g.addColorStop(0, '#080d14');
        g.addColorStop(0.35, '#3a4b60');
        g.addColorStop(0.55, '#1a2635');
        g.addColorStop(1, '#05080d');
        pedestalGrad = g;
        lastPedestalCx = cx;
        lastPedestalBw = bw;
      }

      ctx.fillStyle = pedestalGrad;
      for (let k = 2; k >= 0; k--) {
        ctx.beginPath();
        ctx.ellipse(cx, base + k * 5, bw, bw * 0.2, 0, 0, TAU);
        ctx.fill();
      }
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = c(0.8);
      ellipse(cx, base, bw * 0.62, bw * 0.12);
      ctx.strokeStyle = c(0.25);
      ellipse(cx, base, bw * 0.86, bw * 0.17);

      ctx.globalCompositeOperation = 'lighter';

      // Cône de lumière
      const cone = ctx.createLinearGradient(0, base, 0, cy - R);
      cone.addColorStop(0, c(0.24));
      cone.addColorStop(1, c(0));
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(cx - bw * 0.55, base);
      ctx.lineTo(cx - R * 1.2, cy - R);
      ctx.lineTo(cx + R * 1.2, cy - R);
      ctx.lineTo(cx + bw * 0.55, base);
      ctx.fill();

      // Noyau lumineux
      const pulse = 1 + level * 0.45 + (move ? Math.sin(t * 2.2) * 0.04 : 0);
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.75 * pulse);
      core.addColorStop(0, `rgba(255,255,255,${0.9 * power})`);
      core.addColorStop(0.16, c(0.75));
      core.addColorStop(1, c(0));
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.75 * pulse, 0, TAU);
      ctx.fill();

      // Cadran HUD : graduations et arcs segmentés (densité réduite en mode éco/dégradé)
      const dial = Math.min(R * 1.62, w / 2 - 8);
      if (dial > 24) {
        const tickCount = lowPower ? 45 : 90;
        ctx.lineWidth = 1;
        for (let i = 0; i < tickCount; i++) {
          const a = (i / tickCount) * TAU + spin * 0.15;
          const isMajor = lowPower ? i % 5 === 0 : i % 9 === 0;
          ctx.strokeStyle = c(isMajor ? 0.7 : 0.22);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * (dial - (isMajor ? 9 : 4)), cy + Math.sin(a) * (dial - (isMajor ? 9 : 4)));
          ctx.lineTo(cx + Math.cos(a) * dial, cy + Math.sin(a) * dial);
          ctx.stroke();
        }
        for (let i = 0; i < 3; i++) {
          const a = -spin * 0.6 + (i * TAU) / 3;
          ctx.lineWidth = 5;
          ctx.strokeStyle = c(0.3);
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(4, dial - 15), a, a + 0.8);
          ctx.stroke();
          if (!lowPower) {
            ctx.lineWidth = 1;
            ctx.strokeStyle = c(0.6);
            ctx.beginPath();
            ctx.arc(cx, cy, Math.max(4, dial - 22), a + 0.3, a + 1.6);
            ctx.stroke();
          }
        }
      }

      // Flux de données montant du socle
      const streamCount = lowPower ? 10 : lowEndDevice ? 20 : 32;
      const beamSpan = base - cy + R;
      for (let i = 0; i < streamCount; i++) {
        const q = (i * 0.618 + t * (0.12 + (i % 5) * 0.025)) % 1;
        const x = cx + Math.sin(i * 12.9) * bw * 0.55 * (1 + q * 0.6);
        ctx.fillStyle = c((1 - q) * 0.7);
        ctx.fillRect(x, base - q * beamSpan, 1.5, 4 + (i % 4) * 3);
      }

      // Noyau géométrique (icosaèdre filaire) en contre-rotation
      const turn = -spin * 1.6;
      const cTurn = Math.cos(turn);
      const sTurn = Math.sin(turn);
      const cHalf = Math.cos(turn * 0.5);
      const sHalf = Math.sin(turn * 0.5);
      const icoScale = R * 0.46 * (1 + level * 0.3);
      for (let i = 0; i < ICO_VERTS.length; i++) {
        const [vx, vy, vz] = ICO_VERTS[i];
        const x1 = vx * cTurn + vz * sTurn;
        const z1 = vz * cTurn - vx * sTurn;
        const y1 = vy * cHalf - z1 * sHalf;
        icoProjX[i] = cx + x1 * icoScale;
        icoProjY[i] = cy + y1 * icoScale;
      }
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = c(0.65);
      ctx.beginPath();
      for (let i = 0; i < ICO_EDGES.length; i++) {
        const [a, b] = ICO_EDGES[i];
        ctx.moveTo(icoProjX[a], icoProjY[a]);
        ctx.lineTo(icoProjX[b], icoProjY[b]);
      }
      ctx.stroke();
      ctx.fillStyle = c(1);
      for (let i = 0; i < ICO_VERTS.length; i++) {
        ctx.fillRect(icoProjX[i] - 1.5, icoProjY[i] - 1.5, 3, 3);
      }

      // Satellites avec traînée (simplifiés en mode éco/dégradé)
      const satCount = lowPower ? 2 : 4;
      const trailLen = lowPower ? 6 : 12;
      for (let i = 0; i < satCount; i++) {
        const head = t * (0.7 + i * 0.2) + i * 1.7;
        const tilt = i * 0.8 - 1.1;
        const cTilt = Math.cos(tilt);
        const sTilt = Math.sin(tilt);
        for (let k = 0; k < trailLen; k++) {
          const a = head - k * 0.055;
          const sx = Math.cos(a) * R * 1.38;
          const sy = Math.sin(a) * R * 0.42;
          ctx.fillStyle = c((1 - k / trailLen) * 0.9);
          ctx.beginPath();
          ctx.arc(
            cx + sx * cTilt - sy * sTilt,
            cy + sx * sTilt + sy * cTilt,
            2.4 * (1 - k / (trailLen + 4)),
            0,
            TAU,
          );
          ctx.fill();
        }
      }

      // Globe de points : rotation, inclinaison, perspective, onde vocale (trigonométrie sortie de la boucle).
      const cp = Math.cos(spin + px);
      const sp = Math.sin(spin + px);
      const ct = Math.cos(0.38 + py * 0.7);
      const st = Math.sin(0.38 + py * 0.7);
      const step = lowPower && N_MAX > 220 ? 2 : 1;
      const glitch = tel.glitchFactor;
      const scanY = Math.sin(t * 0.9);
      const hasAudioWave = level > 0.01;

      for (let i = 0; i < N_MAX; i += step) {
        const idx = i * 3;
        const x = points[idx];
        const y = points[idx + 1];
        const z = points[idx + 2];

        const x1 = x * cp + z * sp;
        const z1 = z * cp - x * sp;
        const y2 = y * ct - z1 * st;
        const z2 = y * st + z1 * ct;

        const wave = 1 + (hasAudioWave ? level * 0.28 * Math.sin(y * 9 - t * 9) : 0) + (glitch > 0 ? glitch * Math.sin(y * 40) * 2 : 0);
        const p = (3.2 / (3.2 - z2)) * R * wave;
        const front = (z2 + 1) * 0.5;
        const scan = Math.max(0, 1 - Math.abs(y2 - scanY) * 7);
        const size = 0.7 + front * 1.4 + scan;
        ctx.fillStyle = c(0.1 + front * 0.65 + scan * 0.3);
        ctx.fillRect(cx + x1 * p, cy + y2 * p, size, size);
      }

      // Anneaux gyroscopiques
      for (let i = 0; i < GYRO_RINGS.length; i++) {
        const [k, tilt, speed] = GYRO_RINGS[i];
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(tilt + (move ? Math.sin(t * 0.3 + i) * 0.08 : 0));
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = c(0.22);
        ellipse(0, 0, R * k, R * k * 0.3);
        const a = spin * speed * 4 + i * 2;
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = c(0.85);
        ellipse(0, 0, R * k, R * k * 0.3, a, a + 0.9);
        ctx.restore();
      }

      // Couronne audio
      if (s === 'listening' || s === 'speaking') {
        const barCount = lowPower ? 48 : 72;
        ctx.lineWidth = 2;
        ctx.strokeStyle = c(0.7);
        for (let i = 0; i < barCount; i++) {
          const a = (i / barCount) * TAU;
          const len = 3 + level * 24 * Math.abs(Math.sin(i * 0.7 + t * 11));
          const r = R * 1.14;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          ctx.lineTo(cx + Math.cos(a) * (r + len), cy + Math.sin(a) * (r + len));
          ctx.stroke();
        }
      }

      // Lignes de balayage optimisées via motif 1x4 précalculé (désactivées en mode éco/dégradé).
      if (scanPattern && !lowPower) {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.save();
        const offsetY = move ? (t * 14) % 4 : 0;
        ctx.translate(0, offsetY);
        ctx.fillStyle = scanPattern;
        ctx.fillRect(0, -offsetY, w, Math.max(0, base - R * 0.3));
        ctx.restore();
      }

      ctx.globalCompositeOperation = 'source-over';

      // Effet glitch périodique léger (uniquement sur appareils non limités et hors réduction d'animation).
      if (move && !lowPower && !lowEndDevice && t % 5 < 0.14 && canvas.width > 0 && canvas.height > 0) {
        const gy = Math.max(0, Math.min(h - 12, cy - R + (((Math.floor(t) * 37) % 100) / 50) * R));
        const scaleY = canvas.height / h;
        const srcY = Math.round(gy * scaleY);
        const srcH = Math.max(1, Math.min(canvas.height - srcY, Math.round(10 * scaleY)));
        if (srcH > 0) {
          ctx.drawImage(canvas, 0, srcY, canvas.width, srcH, 8, gy, w, 10);
        }
      }

      // Libellé d'état discret
      ctx.fillStyle = '#dff7ff';
      ctx.font = '600 14px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(LABELS[s], cx, h - 8);
    };

    const shouldAnimate = () =>
      isDocVisible && isInViewport && !prefersReduced && hologramEngine.telemetry.state !== 'hidden';

    const stopLoop = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      isRunning = false;
    };

    const tick = (now: number) => {
      if (!shouldAnimate()) {
        stopLoop();
        if (isDocVisible && isInViewport) {
          renderFrame(now, true);
        }
        return;
      }
      renderFrame(now, false);
      raf = requestAnimationFrame(tick);
    };

    const syncLoop = () => {
      applyCanvasSize();
      if (shouldAnimate()) {
        if (!isRunning) {
          isRunning = true;
          last = performance.now();
          fpsWindowStart = last;
          fpsFrames = 0;
          raf = requestAnimationFrame(tick);
        }
      } else {
        stopLoop();
        if (isDocVisible && isInViewport) {
          renderFrame(performance.now(), true);
        }
      }
    };

    const ro = new ResizeObserver(() => {
      applyCanvasSize();
      if (!isRunning && isDocVisible && isInViewport) {
        renderFrame(performance.now(), true);
      }
    });
    ro.observe(canvas);

    // Suspend réellement l'animation quand le canvas sort de l'écran.
    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          isInViewport = entry ? entry.isIntersecting : true;
          syncLoop();
        },
        { threshold: 0.02 },
      );
      io.observe(canvas);
    }

    const onVisibilityChange = () => {
      isDocVisible = !document.hidden;
      syncLoop();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const onMotionChange = (e: MediaQueryListEvent) => {
      prefersReduced = e.matches;
      syncLoop();
    };
    motionQuery.addEventListener('change', onMotionChange);

    // Réveille automatiquement le rendu si l'état quitte 'hidden' ou si l'audio/éco change.
    const unsubEngine = hologramEngine.subscribe(() => {
      applyCanvasSize();
      if (getEffectiveLowPower()) {
        px = 0;
        py = 0;
      }
      if (!isRunning && isDocVisible && isInViewport && (prefersReduced || hologramEngine.telemetry.state === 'hidden')) {
        renderFrame(performance.now(), true);
      } else {
        syncLoop();
      }
    });

    // Parallaxe 3D uniquement quand interactif et hors mode éco / réduction de mouvement.
    const move3d = (e: PointerEvent) => {
      if (prefersReduced || getEffectiveLowPower()) return;
      const b = canvas.getBoundingClientRect();
      if (b.width <= 0 || b.height <= 0) return;
      px = (e.clientX - b.left) / b.width - 0.5;
      py = (e.clientY - b.top) / b.height - 0.5;
    };
    const resetParallax = () => {
      px = 0;
      py = 0;
    };
    if (interactive) {
      canvas.addEventListener('pointermove', move3d, { passive: true });
      canvas.addEventListener('pointerleave', resetParallax, { passive: true });
    }

    applyCanvasSize();
    syncLoop();

    return () => {
      stopLoop();
      unsubEngine();
      ro.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      motionQuery.removeEventListener('change', onMotionChange);
      if (interactive) {
        canvas.removeEventListener('pointermove', move3d);
        canvas.removeEventListener('pointerleave', resetParallax);
      }
    };
  }, [ecoMode, interactive]);

  return (
    <canvas
      ref={ref}
      className={`block max-w-full ${interactive ? 'cursor-pointer' : ''} ${className}`}
      style={{ width: width ?? '100%', height, touchAction: 'manipulation' }}
      role={interactive ? 'button' : 'img'}
      tabIndex={interactive ? 0 : -1}
      aria-label="Hologramme Jarvis, activer la voix"
      onClick={interactive ? onCoreClick : undefined}
      onKeyDown={(e) => {
        if (interactive && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onCoreClick?.();
        }
      }}
    />
  );
};
