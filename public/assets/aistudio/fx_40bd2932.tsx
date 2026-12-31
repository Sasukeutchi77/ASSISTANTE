// Retour tactile global : onde lumineuse et vibration, sans toucher au DOM de React.
export function installFx() {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  document.addEventListener('pointerdown', (e) => {
    const el = (e.target as Element).closest?.('button, [role="button"], a[href]');
    if (!el || el.tagName === 'CANVAS' || (el as HTMLButtonElement).disabled || still.matches) return;
    const r = el.getBoundingClientRect();
    const box = document.createElement('div');
    box.className = 'fx-box';
    box.setAttribute('aria-hidden', 'true');
    Object.assign(box.style, {
      left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
      borderRadius: getComputedStyle(el).borderRadius,
    });
    const wave = document.createElement('i');
    const d = Math.hypot(r.width, r.height) * 2;
    Object.assign(wave.style, {
      width: `${d}px`, height: `${d}px`,
      left: `${e.clientX - r.left - d / 2}px`, top: `${e.clientY - r.top - d / 2}px`,
    });
    box.appendChild(wave);
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 500);
    if (e.pointerType === 'touch') navigator.vibrate?.(8);
  }, { passive: true });
}
