// A typeahead for the service name: suggestions styled like the rest of the app, with keyboard
// support. Free text always works; picking a known name also brings its cancel guide.
import { forwardRef, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Check } from 'lucide-react';
import { cn } from '../lib/cn';
import { Input, Monogram, ease } from './ui';
import { Layer, useAnchored } from './Floating';

const SERVICES: [name: string, kind: string][] = [
  ['Netflix', 'Streaming'], ['Spotify', 'Music'], ['Claude', 'AI'], ['ChatGPT', 'AI'], ['YouTube Premium', 'Streaming'],
  ['Disney+', 'Streaming'], ['Amazon Prime', 'Shopping'], ['Apple One', 'Apple'], ['iCloud+', 'Cloud storage'], ['Apple TV+', 'Streaming'],
  ['Apple Music', 'Music'], ['Google One', 'Cloud storage'], ['Microsoft 365', 'Software'], ['Adobe Creative Cloud', 'Software'],
  ['Cursor', 'AI'], ['GitHub Copilot', 'AI'], ['Gemini', 'AI'], ['Perplexity', 'AI'], ['Notion', 'Software'], ['Duolingo', 'Learning'],
  ['Audible', 'Books'], ['Kindle Unlimited', 'Books'], ['Xbox Game Pass', 'Gaming'], ['PlayStation Plus', 'Gaming'], ['Nintendo Switch Online', 'Gaming'],
  ['Dropbox', 'Cloud storage'], ['DAZN', 'Sports'], ['WOW', 'Streaming'], ['RTL+', 'Streaming'], ['Paramount+', 'Streaming'],
  ['Crunchyroll', 'Streaming'], ['Deutschlandticket', 'Transport'], ['Urban Sports Club', 'Fitness'], ['McFit', 'Fitness'],
  ['Spiegel+', 'News'], ['Zeit Online', 'News'], ['The New York Times', 'News'], ['NordVPN', 'Security'], ['1Password', 'Security'],
  ['LinkedIn Premium', 'Career'], ['Tinder', 'Dating'], ['Headspace', 'Health'], ['Strava', 'Fitness'], ['Canva', 'Software'],
];

const MAX = 6;

export const ServicePicker = forwardRef<HTMLInputElement, { id: string; value: string; onChange: (v: string) => void; onPicked?: () => void }>(
  function ServicePicker({ id, value, onChange, onPicked }, ref) {
    const listId = useId();
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(-1);
    const q = value.trim().toLowerCase();
    const matches = useMemo(() => {
      if (!q) return SERVICES.slice(0, MAX);
      const starts = SERVICES.filter(([n]) => n.toLowerCase().startsWith(q));
      const has = SERVICES.filter(([n]) => !n.toLowerCase().startsWith(q) && n.toLowerCase().includes(q));
      return [...starts, ...has].slice(0, MAX);
    }, [q]);
    // Nothing to suggest once the name is complete.
    const exact = matches.length === 1 && matches[0][0].toLowerCase() === q;
    const show = open && matches.length > 0 && !exact;
    const box = useRef<HTMLDivElement>(null);
    const pos = useAnchored(box, show);

    const pick = (name: string) => { onChange(name); setOpen(false); setActive(-1); onPicked?.(); };
    const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, matches.length - 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, -1)); }
      else if (e.key === 'Enter' && show && active >= 0) { e.preventDefault(); pick(matches[active][0]); }
      // Close the list, not the dialog.
      else if (e.key === 'Escape' && show) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
      else if (e.key === 'Tab') setOpen(false);
    };

    return (
      <div ref={box} className="relative">
        <Input
          ref={ref} id={id} required maxLength={80} autoComplete="off" placeholder="Search or type any name"
          role="combobox" aria-expanded={show} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={show && active >= 0 ? `${listId}-${active}` : undefined}
          value={value}
          onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1); }}
          onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKey}
        />
        <Layer><AnimatePresence>
          {show && pos && (
            <m.ul
              id={listId} role="listbox" style={pos}
              initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.14, ease }}
              className="overflow-y-auto rounded-xl bg-raised p-1 shadow-pop hairline"
            >
              {matches.map(([name, kind], i) => (
                <li key={name} id={`${listId}-${i}`} role="option" aria-selected={i === active}
                  // mousedown, not click: the input keeps focus, so the list doesn't close first.
                  onMouseDown={(e) => { e.preventDefault(); pick(name); }}
                  onMouseMove={() => setActive(i)}
                  className={cn('flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm', i === active && 'bg-sunken')}
                >
                  <Monogram name={name} size={26} />
                  <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
                  <span className="text-[12px] text-muted">{kind}</span>
                  {name.toLowerCase() === q && <Check className="size-3.5 text-muted" />}
                </li>
              ))}
            </m.ul>
          )}
        </AnimatePresence></Layer>
      </div>
    );
  },
);
