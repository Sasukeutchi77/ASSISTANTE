import { useEffect, useRef } from 'react';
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
  hidden: 'En veille', appearing: 'Activation', idle: 'Prêt', listening: 'Je vous écoute',
  thinking: 'Réflexion', speaking: 'Je réponds', disappearing: 'Mise en veille',
};

export const JarvisHologramCanvas: React.FC<Props> = ({
  state, audioLevel = 0, intensity = 1, ecoMode = false,
  width, height = 320, interactive = true, className = '', onCoreClick,
}) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => { if (state && state !== hologramEngine.state) hologramEngine.setState(state); }, [state]);
  useEffect(() => { hologramEngine.setAudioLevel(audioLevel); }, [audioLevel]);
  useEffect(() => { hologramEngine.setIntensity(intensity); }, [intensity]);
  useEffect(() => { hologramEngine.setEcoMode(ecoMode); }, [ecoMode]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const N = ecoMode ? 260 : 700;
    const points = Array.from({ length: N }, (_, i) => {
      const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), a = i * 2.39996;
      return [Math.cos(a) * r, y, Math.sin(a) * r];
    });
    let raf = 0, w = 0, h = 0, last = performance.now(), spin = 0, t = 0, level = 0, power = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, ecoMode ? 1 : 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const ellipse = (x: number, y: number, rx: number, ry: number, from = 0, to = TAU) => {
      ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, from, to); ctx.stroke();
    };

    const draw = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (dt > 0) hologramEngine.reportFps(1 / dt);
      const tel = hologramEngine.telemetry;
      const s = tel.state;
      const off = s === 'hidden' || s === 'disappearing';
      power += ((off ? 0.12 : 1) - power) * Math.min(1, dt * 3);
      level += (tel.audioLevel / 100 - level) * Math.min(1, dt * 14);
      const move = still ? 0 : 1;
      t += dt * move;
      spin += dt * move * (s === 'thinking' ? 1.7 : s === 'listening' ? 0.6 : 0.25);
      const warm = s === 'thinking';
      const rgb = warm ? '255,190,100' : '111,227,255';
      const gain = Math.max(0.4, Math.min(1.6, tel.intensity));
      const c = (a: number) => `rgba(${rgb},${a * power * gain})`;

      const cx = w / 2, R = Math.min(w * 0.3, h * 0.27), cy = h * 0.43 + Math.sin(t * 1.3) * 4;
      const base = h * 0.86, bw = R * 1.25;
      ctx.clearRect(0, 0, w, h);

      // Socle métallique du projecteur
      for (let k = 2; k >= 0; k--) {
        const g = ctx.createLinearGradient(cx - bw, 0, cx + bw, 0);
        g.addColorStop(0, '#080d14'); g.addColorStop(0.35, '#3a4b60'); g.addColorStop(0.55, '#1a2635'); g.addColorStop(1, '#05080d');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.ellipse(cx, base + k * 5, bw, bw * 0.2, 0, 0, TAU); ctx.fill();
      }
      ctx.lineWidth = 1.5; ctx.strokeStyle = c(0.8); ellipse(cx, base, bw * 0.62, bw * 0.12);
      ctx.strokeStyle = c(0.25); ellipse(cx, base, bw * 0.86, bw * 0.17);

      ctx.globalCompositeOperation = 'lighter';

      // Cône de lumière
      const cone = ctx.createLinearGradient(0, base, 0, cy - R);
      cone.addColorStop(0, c(0.24)); cone.addColorStop(1, c(0));
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(cx - bw * 0.55, base); ctx.lineTo(cx - R * 1.2, cy - R);
      ctx.lineTo(cx + R * 1.2, cy - R); ctx.lineTo(cx + bw * 0.55, base); ctx.fill();

      // Noyau
      const pulse = 1 + level * 0.45 + Math.sin(t * 2.2) * 0.04;
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.75 * pulse);
      core.addColorStop(0, `rgba(255,255,255,${0.9 * power})`);
      core.addColorStop(0.16, c(0.75)); core.addColorStop(1, c(0));
      ctx.fillStyle = core;
      ctx.beginPath(); ctx.arc(cx, cy, R * 0.75 * pulse, 0, TAU); ctx.fill();

      // Globe de points : rotation, inclinaison, perspective, onde vocale
      const cs = Math.cos(spin), sn = Math.sin(spin), ct = Math.cos(0.38), st = Math.sin(0.38);
      for (const [x, y, z] of points) {
        const x1 = x * cs + z * sn, z1 = z * cs - x * sn;
        const y2 = y * ct - z1 * st, z2 = y * st + z1 * ct;
        const wave = 1 + level * 0.28 * Math.sin(y * 9 - t * 9) + tel.glitchFactor * Math.sin(y * 40) * 2;
        const p = (3.2 / (3.2 - z2)) * R * wave;
        const front = (z2 + 1) / 2;
        const scan = Math.max(0, 1 - Math.abs(y2 - Math.sin(t * 0.9)) * 7);
        ctx.fillStyle = c(0.1 + front * 0.65 + scan * 0.3);
        const size = 0.7 + front * 1.4 + scan;
        ctx.fillRect(cx + x1 * p, cy + y2 * p, size, size);
      }

      // Anneaux gyroscopiques
      [[1.32, 0.3, 0.7], [1.52, -0.45, -0.45], [1.72, 0.12, 0.28]].forEach(([k, tilt, speed], i) => {
        ctx.save();
        ctx.translate(cx, cy); ctx.rotate(tilt + Math.sin(t * 0.3 + i) * 0.08);
        ctx.lineWidth = 0.8; ctx.strokeStyle = c(0.22); ellipse(0, 0, R * k, R * k * 0.3);
        const a = spin * speed * 4 + i * 2;
        ctx.lineWidth = 2.2; ctx.strokeStyle = c(0.85); ellipse(0, 0, R * k, R * k * 0.3, a, a + 0.9);
        ctx.restore();
      });

      // Couronne audio
      if (s === 'listening' || s === 'speaking') {
        ctx.lineWidth = 2; ctx.strokeStyle = c(0.7);
        for (let i = 0; i < 72; i++) {
          const a = (i / 72) * TAU;
          const len = 3 + level * 24 * Math.abs(Math.sin(i * 0.7 + t * 11));
          const r = R * 1.14;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          ctx.lineTo(cx + Math.cos(a) * (r + len), cy + Math.sin(a) * (r + len));
          ctx.stroke();
        }
      }

      // Lignes de balayage sur le faisceau
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,.18)';
      for (let y = (t * 14) % 4; y < base - R * 0.3; y += 4) ctx.fillRect(0, y, w, 1);
      ctx.globalCompositeOperation = 'source-over';

      ctx.fillStyle = '#dff7ff';
      ctx.font = '600 14px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(LABELS[s], cx, h - 8);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [ecoMode]);

  return (
    <canvas
      ref={ref}
      className={`block max-w-full ${interactive ? 'cursor-pointer' : ''} ${className}`}
      style={{ width: width ?? '100%', height }}
      role={interactive ? 'button' : 'img'}
      tabIndex={interactive ? 0 : -1}
      aria-label="Hologramme Jarvis, activer la voix"
      onClick={interactive ? onCoreClick : undefined}
      onKeyDown={(e) => {
        if (interactive && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onCoreClick?.(); }
      }}
    />
  );
};
