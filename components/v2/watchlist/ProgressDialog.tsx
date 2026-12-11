'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { V2Button } from '@/components/v2/Button';
import { ApiError } from '@/lib/api';
import { getDetail } from '@/lib/catalog';
import type { WatchlistItem } from '@/lib/contentTypes';
import type { WatchlistPatch } from '@/lib/ratings';

/**
 * "Update progress" for one watchlist title.
 *
 * The fields follow what the title is: the minute reached in a film, the last
 * season and episode finished in a series, time played in a game. Every field
 * is optional, and an emptied field clears what was saved. A film's runtime is
 * taken from the saved row or, failing that, fetched from the catalogue so the
 * card can say "45 of 132 min"; without one the minute is saved on its own.
 *
 * Saving calls `onSave` with the patch; the parent owns the write, so the
 * optimistic update and its rollback live in one place.
 */
export function ProgressDialog({
  item,
  onSave,
  onClose,
}: {
  item: WatchlistItem;
  onSave: (patch: WatchlistPatch) => Promise<void>;
  onClose: () => void;
}) {
  const titleId = useId();
  const errorId = useId();
  const firstField = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  const [minute, setMinute] = useState(item.progressMinutes?.toString() ?? '');
  const [runtime, setRuntime] = useState<number | null>(item.runtimeMinutes ?? null);
  const [season, setSeason] = useState(item.progressSeason?.toString() ?? '');
  const [episode, setEpisode] = useState(item.progressEpisode?.toString() ?? '');
  const played = item.playedMinutes ?? null;
  const [hours, setHours] = useState(played != null ? Math.floor(played / 60).toString() : '');
  const [mins, setMins] = useState(played != null ? (played % 60).toString() : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // A film saved before its runtime was known: ask the catalogue once.
  useEffect(() => {
    if (item.contentType !== 'movie' || runtime != null) return;
    const ctl = new AbortController();
    getDetail('movie', item.contentId, ctl.signal)
      .then((d) => setRuntime(d.runtimeMinutes ?? null))
      .catch(() => {});
    return () => ctl.abort();
  }, [item.contentType, item.contentId, runtime]);

  // Focus the first field; Escape closes; Tab stays inside the dialog.
  useEffect(() => {
    firstField.current?.focus();
    const opener = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab' || !dialog.current) return;
      const nodes = dialog.current.querySelectorAll<HTMLElement>('input, button:not([disabled])');
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, [onClose]);

  const num = (s: string): number | null => (s.trim() === '' ? null : Number(s));

  function patch(): WatchlistPatch | string {
    const whole = (n: number | null) => n == null || (Number.isInteger(n) && n >= 0);
    switch (item.contentType) {
      case 'movie': {
        const m = num(minute);
        if (!whole(m)) return 'Enter the minute as a whole number.';
        if (m != null && runtime != null && m > runtime) return `The film is ${runtime} minutes long.`;
        return { progressMinutes: m, ...(runtime != null ? { runtimeMinutes: runtime } : {}) };
      }
      case 'series': {
        const s = num(season);
        const e = num(episode);
        if (!whole(s) || !whole(e) || s === 0 || e === 0) return 'Season and episode start at 1.';
        if (e != null && s == null) return 'Add the season as well as the episode.';
        return { progressSeason: s, progressEpisode: e };
      }
      case 'game': {
        const h = num(hours);
        const m = num(mins);
        if (!whole(h) || !whole(m)) return 'Enter hours and minutes as whole numbers.';
        if (m != null && m > 59) return 'Minutes go up to 59.';
        if (h == null && m == null) return { playedMinutes: null };
        return { playedMinutes: (h ?? 0) * 60 + (m ?? 0) };
      }
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const p = patch();
    if (typeof p === 'string') {
      setError(p);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave(p);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your progress. Try again.');
      setBusy(false);
    }
  }

  const describedBy = error ? errorId : undefined;

  return (
    <div className="v2-dialog-veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="v2-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <form onSubmit={submit} noValidate>
          <h2 id={titleId} className="v2-dialog-title">
            Update progress
          </h2>
          <p className="v2-dialog-sub">{item.contentTitle}</p>

          {item.contentType === 'movie' && (
            <div className="v2-progress-fields">
              <div className="v2-field">
                <label className="v2-label" htmlFor={`${titleId}-minute`}>
                  Minute reached
                </label>
                <span className="v2-input-unit">
                  <input
                    ref={firstField}
                    id={`${titleId}-minute`}
                    className="v2-input"
                    inputMode="numeric"
                    value={minute}
                    onChange={(e) => { setError(''); setMinute(e.target.value.replace(/[^\d]/g, '')); }}
                    aria-describedby={[`${titleId}-unit`, describedBy].filter(Boolean).join(' ')}
                    placeholder="e.g. 45"
                  />
                  <span id={`${titleId}-unit`} className="v2-unit">{runtime != null ? `of ${runtime} min` : 'min'}</span>
                </span>
              </div>
            </div>
          )}

          {item.contentType === 'series' && (
            <>
              <p className="v2-dialog-hint">The last episode you finished.</p>
              <div className="v2-progress-fields v2-progress-fields--pair">
                <label className="v2-field">
                  <span className="v2-label">Season</span>
                  <input
                    ref={firstField}
                    className="v2-input"
                    inputMode="numeric"
                    value={season}
                    onChange={(e) => { setError(''); setSeason(e.target.value.replace(/[^\d]/g, '')); }}
                    aria-describedby={describedBy}
                    placeholder="1"
                  />
                </label>
                <label className="v2-field">
                  <span className="v2-label">Episode</span>
                  <input
                    className="v2-input"
                    inputMode="numeric"
                    value={episode}
                    onChange={(e) => { setError(''); setEpisode(e.target.value.replace(/[^\d]/g, '')); }}
                    aria-describedby={describedBy}
                    placeholder="1"
                  />
                </label>
              </div>
            </>
          )}

          {item.contentType === 'game' && (
            <>
              <p className="v2-dialog-hint">Total time played so far.</p>
              <div className="v2-progress-fields v2-progress-fields--pair">
                <label className="v2-field">
                  <span className="v2-label">Hours</span>
                  <input
                    ref={firstField}
                    className="v2-input"
                    inputMode="numeric"
                    value={hours}
                    onChange={(e) => { setError(''); setHours(e.target.value.replace(/[^\d]/g, '')); }}
                    aria-describedby={describedBy}
                    placeholder="0"
                  />
                </label>
                <label className="v2-field">
                  <span className="v2-label">Minutes</span>
                  <input
                    className="v2-input"
                    inputMode="numeric"
                    value={mins}
                    onChange={(e) => { setError(''); setMins(e.target.value.replace(/[^\d]/g, '')); }}
                    aria-describedby={describedBy}
                    placeholder="0"
                  />
                </label>
              </div>
            </>
          )}

          <p className="v2-dialog-hint">Every field is optional. Leave one blank to clear it.</p>

          {error && (
            <p id={errorId} className="v2-dialog-error" role="alert">
              {error}
            </p>
          )}

          <div className="v2-dialog-actions">
            <V2Button variant="quiet" onClick={onClose} disabled={busy}>
              Cancel
            </V2Button>
            <V2Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save progress'}
            </V2Button>
          </div>
        </form>
      </div>
    </div>
  );
}
