'use client';
import { useEffect } from 'react';

/** Match the visible viewport in Safari and standalone mode, including the software keyboard. */
export function useMobileViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    let frame = 0;
    let baselineHeight = window.innerHeight;
    let lastWidth = window.innerWidth;

    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if ((viewport?.scale || 1) > 1.05) return;
        const mobile = window.matchMedia('(max-width:1023px)').matches;
        // Real orientation changes alter innerWidth; opening a software keyboard only shrinks height.
        if (Math.abs(window.innerWidth - lastWidth) > 50) {
          lastWidth = window.innerWidth;
          baselineHeight = window.innerHeight;
        }
        const height = mobile ? viewport?.height || window.innerHeight : window.innerHeight;
        const editing = Boolean(document.activeElement?.matches('input,textarea,[contenteditable=true]'));
        if (!editing && window.innerHeight > baselineHeight) {
          baselineHeight = window.innerHeight;
        }
        const visualDelta = window.innerHeight - height;
        const layoutDelta = baselineHeight - height;
        const keyboardOpen = mobile && editing && (visualDelta > 120 || layoutDelta > 120);
        root.dataset.keyboardOpen = keyboardOpen ? 'true' : 'false';

        // On iOS standalone PWA with viewport-fit=cover, visualViewport.height shrinks while
        // window.innerHeight stays full height, so lock explicit visualViewport height/top.
        // On Android Chrome PWA, window.innerHeight often resizes with the keyboard (visualDelta ~ 0),
        // so keeping native 100dvh while exposing data-keyboard-open="true" avoids double offsets.
        if (keyboardOpen && visualDelta > 120) {
          root.style.setProperty('--app-viewport-height', height + 'px');
          root.style.setProperty('--app-viewport-top', (viewport?.offsetTop || 0) + 'px');
        } else {
          root.style.removeProperty('--app-viewport-height');
          root.style.removeProperty('--app-viewport-top');
        }
      });
    };

    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    update();

    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
      root.style.removeProperty('--app-viewport-height');
      root.style.removeProperty('--app-viewport-top');
      delete root.dataset.keyboardOpen;
    };
  }, []);
}
