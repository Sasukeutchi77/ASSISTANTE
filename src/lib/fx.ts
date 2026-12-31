// Retour tactile global : onde lumineuse et vibration, sans toucher au DOM de React.
// Idempotent (évite les écouteurs en double en StrictMode / HMR) et respecte
// prefers-reduced-motion ainsi que le mode économique (.jarvis-eco-mode).

const MAX_ACTIVE_RIPPLES = 4;
const RIPPLE_FALLBACK_MS = 550;

let activeUninstall: (() => void) | null = null;

function removeExpiredRipples() {
  const existing = document.querySelectorAll('.fx-box');
  if (existing.length >= MAX_ACTIVE_RIPPLES) {
    existing[0]?.remove();
  }
}

export function installFx(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  // Évite les écouteurs d'événements en double si installFx() est rappelé.
  if (activeUninstall) {
    return activeUninstall;
  }

  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const pendingTimers = new Set<number>();

  const onPointerDown = (e: PointerEvent) => {
    if (document.hidden || still.matches) return;
    if (!(e.target instanceof Element)) return;

    const el = e.target.closest('button, [role="button"], a[href]');
    if (!el || el.tagName === 'CANVAS') return;
    if (el.hasAttribute('data-no-fx')) return;
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return;
    if (el.closest('.jarvis-eco-mode') || document.querySelector('.jarvis-eco-mode')) return;

    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;

    removeExpiredRipples();

    const box = document.createElement('div');
    box.className = 'fx-box';
    box.setAttribute('aria-hidden', 'true');
    Object.assign(box.style, {
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
      borderRadius: getComputedStyle(el).borderRadius,
    });

    const wave = document.createElement('i');
    const d = Math.hypot(r.width, r.height) * 2;
    Object.assign(wave.style, {
      width: `${d}px`,
      height: `${d}px`,
      left: `${e.clientX - r.left - d / 2}px`,
      top: `${e.clientY - r.top - d / 2}px`,
    });

    let removed = false;
    let timerId = 0;
    const cleanup = () => {
      if (removed) return;
      removed = true;
      if (timerId) {
        window.clearTimeout(timerId);
        pendingTimers.delete(timerId);
      }
      box.remove();
    };

    wave.addEventListener('animationend', cleanup, { once: true });
    box.appendChild(wave);
    document.body.appendChild(box);

    timerId = window.setTimeout(cleanup, RIPPLE_FALLBACK_MS);
    pendingTimers.add(timerId);

    if (e.pointerType === 'touch') {
      try {
        navigator.vibrate?.(8);
      } catch {
        // Ignoré si le navigateur / WebView bloque l'API Vibration
      }
    }
  };

  document.addEventListener('pointerdown', onPointerDown, { passive: true });

  const uninstall = () => {
    document.removeEventListener('pointerdown', onPointerDown);
    pendingTimers.forEach((id) => window.clearTimeout(id));
    pendingTimers.clear();
    document.querySelectorAll('.fx-box').forEach((node) => node.remove());
    if (activeUninstall === uninstall) {
      activeUninstall = null;
    }
  };

  activeUninstall = uninstall;
  return uninstall;
}
