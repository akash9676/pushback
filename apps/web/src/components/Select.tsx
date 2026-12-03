// A small listbox that looks like the rest of the app instead of the operating system's menu.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '../lib/cn';
import { ease } from './ui';
import { Layer, useAnchored } from './Floating';

export function Select<T extends string>({ id, value, onChange, options, className, label }: {
  id?: string; label?: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; className?: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const pos = useAnchored(root, open);
  const current = options.find((o) => o.value === value) ?? options[0];

  // On open: highlight the current choice, and close when the pointer goes down anywhere else.
  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    const away = (e: PointerEvent) => { const t = e.target as Node; if (!root.current?.contains(t) && !list.current?.contains(t)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- only on open

  const choose = (i: number) => { onChange(options[i].value); setOpen(false); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { setOpen(true); return; }
      setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
    } else if ((e.key === 'Enter' || e.key === ' ') && open) { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === 'Tab') setOpen(false);
  };

  return (
    <div ref={root} className={cn('relative', className)}>
      <button
        type="button" id={id} aria-label={label} role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onClick={() => setOpen((o) => !o)} onKeyDown={onKey}
        className="flex h-10 w-full items-center justify-between gap-2 rounded-[10px] bg-surface px-3 text-left text-sm shadow-card outline-none hairline transition-shadow focus-visible:shadow-[inset_0_0_0_1.5px_var(--ink)]"
      >
        <span className="truncate">{current?.label}</span>
        <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} />
      </button>
      <Layer><AnimatePresence>
        {open && pos && (
          <m.ul
            ref={list} id={listId} role="listbox" style={pos}
            initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.14, ease }}
            className="overflow-y-auto rounded-xl bg-raised p-1 shadow-pop hairline"
          >
            {options.map((o, i) => (
              <li key={o.value} id={`${listId}-${i}`} role="option" aria-selected={o.value === value}
                onMouseDown={(e) => { e.preventDefault(); choose(i); }} onMouseMove={() => setActive(i)}
                className={cn('flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm', i === active && 'bg-sunken')}
              >
                {o.label}
                {o.value === value && <Check className="size-3.5 text-muted" />}
              </li>
            ))}
          </m.ul>
        )}
      </AnimatePresence></Layer>
    </div>
  );
}
