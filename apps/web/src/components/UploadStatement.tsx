// Bring in a statement from any bank in any country: a CSV/OFX export, or text copied out of a PDF.
// It's read in the browser first (so you see what was found and in which currency), then saved.
import { useEffect, useRef, useState } from 'react';
import { CircleAlert, FileUp, ClipboardPaste } from 'lucide-react';
import { api, keys, useAct } from '../api';
import type { UploadResult } from '../api/types';
import { CURRENCY_OPTIONS } from '../lib/currency';
import { shortDate } from '../lib/format';
import { cn } from '../lib/cn';
import { Button, Field, Input } from './ui';
import { Select } from './Select';

interface Preview { count: number; from: string; to: string; currency: string | null; warnings: string[] }
const MAX = 6_000_000;

export function UploadStatement({ defaultCurrency, defaultName = '', connectionId, onDone, onBack }: {
  defaultCurrency: string; defaultName?: string; connectionId?: string;
  onDone: (r: UploadResult, name: string) => void; onBack?: () => void;
}) {
  const [name, setName] = useState(defaultName);
  const [text, setText] = useState('');
  const [filename, setFilename] = useState('');
  const [paste, setPaste] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [currency, setCurrency] = useState(defaultCurrency);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const upload = useAct(() => api.uploadStatement({ text, filename, name: name.trim(), currency, ...(connectionId ? { connectionId } : {}) }), [keys.connections, keys.insights]);

  // Read it right here first: how many transactions, which dates, which currency.
  useEffect(() => {
    if (!text.trim()) { setPreview(null); return; }
    let live = true;
    const t = setTimeout(async () => {
      const { parseStatement } = await import('@pushback/core');
      const r = parseStatement(text, filename);
      if (!live) return;
      const dates = r.transactions.map((x) => x.date).sort();
      setPreview({ count: r.transactions.length, from: dates[0], to: dates[dates.length - 1], currency: r.currency, warnings: r.warnings ?? [] });
      if (r.currency) setCurrency(r.currency);
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [text, filename]);

  const pick = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (/\.pdf$/i.test(f.name)) { setError('PDFs can’t be read directly yet. Open the PDF, select all the text, copy it, and use “Paste text” instead. Or download a CSV.'); return; }
    if (/\.xlsx?$/i.test(f.name)) { setError('Excel files can’t be read directly. In Excel or Numbers, save it as CSV first.'); return; }
    if (f.size > MAX) { setError('That file is too big (6 MB at most). Pick a shorter date range.'); return; }
    setFilename(f.name);
    if (!name.trim()) setName(f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').slice(0, 60));
    setText(await f.text());
  };

  const ready = !!preview?.count && name.trim().length > 0;
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      if (!ready) return;
      setError(null);
      upload.mutate(undefined, { onSuccess: (r) => onDone(r, name.trim()), onError: (err) => setError((err as Error).message) });
    }}>
      {!connectionId && (
        <Field label="Account name" hint="What you call it, e.g. “HDFC savings” or “Amex Gold”.">{(id) => (
          <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="My bank account" required />
        )}</Field>
      )}
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[13px] font-medium text-ink-2">Statement</span>
          <button type="button" className="text-[13px] text-muted underline-offset-2 hover:underline" onClick={() => { setPaste((p) => !p); setText(''); setFilename(''); setError(null); }}>
            {paste ? 'Choose a file instead' : 'Paste text instead'}
          </button>
        </div>
        {paste ? (
          <textarea
            value={text} onChange={(e) => setText(e.target.value.slice(0, MAX))} rows={7} autoFocus
            placeholder={'Paste rows from your online banking or a PDF statement, e.g.\n05/11/2026  NETFLIX.COM  649.00\n07/11/2026  SPOTIFY AB  10.99'}
            className="mono w-full resize-y rounded-[10px] bg-surface px-3 py-2.5 text-[12px] leading-relaxed shadow-card outline-none hairline focus-visible:shadow-[inset_0_0_0_1.5px_var(--ink)]"
          />
        ) : (
          <button type="button" onClick={() => file.current?.click()}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pick(e.dataTransfer.files[0]); }}
            className={cn('flex w-full flex-col items-center gap-2 rounded-xl border border-dashed border-line-2 px-4 py-7 text-center transition-colors hover:bg-sunken', filename && 'border-solid bg-sunken')}>
            <FileUp className="size-5 text-muted" />
            <span className="text-sm font-medium">{filename || 'Choose or drop a file'}</span>
            <span className="text-[12px] text-muted">CSV, OFX, QFX or TXT from your online banking</span>
          </button>
        )}
        <input ref={file} type="file" accept=".csv,.tsv,.txt,.ofx,.qfx,.pdf,.xls,.xlsx,text/csv,text/plain" className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
      </div>

      {preview && (
        preview.count ? (
          <div className="grid grid-cols-[1fr_auto] items-end gap-3 rounded-xl bg-sunken px-4 py-3">
            <div className="text-sm">
              <p className="font-medium">{preview.count} transactions</p>
              <p className="text-[13px] text-muted">{shortDate(preview.from)} – {shortDate(preview.to)}{preview.currency ? ` · looks like ${preview.currency}` : ''}</p>
            </div>
            <div className="w-36"><Select label="Currency" value={currency} onChange={setCurrency} options={CURRENCY_OPTIONS} /></div>
          </div>
        ) : (
          <p className="flex gap-2 rounded-lg bg-neg-bg px-3 py-2 text-[13px] text-neg"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{preview.warnings[0] || 'No transactions found. Each row needs a date, a description and an amount.'}</p>
        )
      )}
      {error && <p className="flex gap-2 rounded-lg bg-neg-bg px-3 py-2 text-[13px] text-neg" role="alert"><CircleAlert className="mt-0.5 size-3.5 shrink-0" /><span>{error}</span></p>}

      {!preview && (
        <p className="flex gap-2 text-[13px] leading-relaxed text-muted"><ClipboardPaste className="mt-0.5 size-3.5 shrink-0" />
          In online banking, look for “Download”, “Export” or “Statements”, pick CSV and the longest range (12 months catches yearly renewals). Re-upload any time: overlapping rows are only kept once.</p>
      )}
      <div className="flex gap-2">
        {onBack && <Button type="button" variant="ghost" onClick={onBack}>Back</Button>}
        <Button type="submit" variant="primary" className="flex-1" loading={upload.isPending} disabled={!ready}>
          {preview?.count ? `Add ${preview.count} transactions` : 'Add statement'}
        </Button>
      </div>
    </form>
  );
}
