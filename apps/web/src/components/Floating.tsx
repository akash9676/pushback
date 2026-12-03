// Dropdown lists render in a portal above everything, so a dialog's scroll area can't clip them.
// They stay pinned to their field, and open upward when there isn't room below.
import { useLayoutEffect, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

const GAP = 6;

export function useAnchored(anchor: RefObject<HTMLElement | null>, open: boolean, maxHeight = 264) {
  const [style, setStyle] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const below = window.innerHeight - r.bottom - GAP - 8;
      const above = r.top - GAP - 8;
      const up = below < Math.min(maxHeight, 180) && above > below;
      setStyle({
        position: 'fixed', left: r.left, width: r.width, zIndex: 70,
        maxHeight: Math.max(120, Math.min(maxHeight, up ? above : below)),
        ...(up ? { bottom: window.innerHeight - r.top + GAP } : { top: r.bottom + GAP }),
      });
    };
    place();
    // Capture phase: also follows scrolling inside the dialog, not just the page.
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [anchor, open, maxHeight]);
  return open ? style : null;
}

export function Layer({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}
