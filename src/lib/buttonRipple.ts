let initialized = false;

const BUTTON_SELECTOR =
  'button:not(:disabled), [role="button"]:not([aria-disabled="true"]), a.btn-tactile';

let reducedMotionCached: boolean | null = null;
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return true;
  if (reducedMotionCached === null) {
    reducedMotionCached = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  return reducedMotionCached;
}

function spawnRippleDeferred(btn: HTMLElement, clientX?: number, clientY?: number) {
  if (prefersReducedMotion()) return;

  // Defer DOM read/write to next animation frame so click/pointerdown state updates fire at 0ms
  requestAnimationFrame(() => {
    if (!btn.isConnected) return;
    const rect = btn.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const x = typeof clientX === 'number' ? clientX - rect.left : rect.width / 2;
    const y = typeof clientY === 'number' ? clientY - rect.top : rect.height / 2;

    const maxDistX = Math.max(x, rect.width - x);
    const maxDistY = Math.max(y, rect.height - y);
    const diameter = Math.ceil(Math.hypot(maxDistX, maxDistY) * 2);

    const existing = btn.querySelectorAll('.tactile-ripple');
    if (existing.length >= 1) {
      existing[0].remove();
    }

    const ripple = document.createElement('span');
    ripple.className = 'tactile-ripple';
    ripple.setAttribute('aria-hidden', 'true');
    ripple.style.setProperty('--ripple-x', `${x}px`);
    ripple.style.setProperty('--ripple-y', `${y}px`);
    ripple.style.setProperty('--ripple-size', `${diameter}px`);

    btn.appendChild(ripple);

    const cleanup = () => {
      ripple.remove();
    };
    ripple.addEventListener('animationend', cleanup, { once: true });
    window.setTimeout(cleanup, 180);
  });
}

function triggerHapticPress(btn: HTMLElement) {
  if (prefersReducedMotion()) return;
  btn.classList.add('tactile-pressing');

  let cleared = false;
  const clear = () => {
    if (cleared) return;
    cleared = true;
    btn.classList.remove('tactile-pressing');
  };

  window.addEventListener('pointerup', clear, { once: true, passive: true });
  window.addEventListener('pointercancel', clear, { once: true, passive: true });
  window.setTimeout(clear, 95);
}

export function initGlobalTactileButtons() {
  if (initialized || typeof document === 'undefined') return;
  initialized = true;

  document.addEventListener(
    'pointerdown',
    (event: PointerEvent) => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      const target = event.target as HTMLElement | null;
      const btn = target?.closest<HTMLElement>(BUTTON_SELECTOR);
      if (!btn) return;

      triggerHapticPress(btn);
      spawnRippleDeferred(btn, event.clientX, event.clientY);
    },
    { passive: true },
  );

  document.addEventListener(
    'keydown',
    (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const target = event.target as HTMLElement | null;
      const btn = target?.closest<HTMLElement>(BUTTON_SELECTOR);
      if (!btn) return;

      triggerHapticPress(btn);
      spawnRippleDeferred(btn);
    },
    { passive: true },
  );
}
