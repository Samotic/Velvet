'use client';

import Link from 'next/link';
import { forwardRef, useEffect, useRef, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { V2Button } from '@/components/v2/Button';
import { ApiError } from '@/lib/api';
import type { CatalogDetail } from '@/lib/contentTypes';
import { getMyRating, saveRating } from '@/lib/ratings';

import { StarPicker } from './StarPicker';

const WORD = ['', 'Not for me', 'It was ok', 'Liked it', 'Loved it', 'A favourite'];

/** How long "Rating saved" stays before the badge settles back to "Saved". */
const CONFIRM_MS = 4000;

/**
 * "Your rating".
 *
 * Once a rating exists the panel shows it — stars, score, the review if there
 * is one — with an Edit button, instead of a form that looks the same before
 * and after saving. A save lands in that summary in place, with the
 * confirmation in the panel itself, so nobody has to scroll down to Reviews
 * to find out whether it worked. A failed save keeps the form and the draft.
 *
 * The same single call the old rate card made, so a rating and its review stay
 * one record.
 */
export const RatingPanel = forwardRef<
  HTMLElement,
  /** reloadKey: bumped when the review is edited or deleted from the list below. */
  { item: CatalogDetail; onSaved: () => void; reloadKey?: number }
>(function RatingPanel({ item, onSaved, reloadKey = 0 }, ref) {
  const { isAuthenticated } = useAuth();

  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(0);
  const [text, setText] = useState('');
  const [savedValue, setSavedValue] = useState(0);
  const [savedText, setSavedText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState<string | null>(null);

  const editingRef = useRef(editing);
  editingRef.current = editing;
  const summaryTitle = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    void getMyRating(item.id, item.type)
      .then((mine) => {
        if (cancelled) return;
        const v = mine?.rating ?? 0;
        const t = mine?.review ?? '';
        setSavedValue(v);
        setSavedText(t);
        // A change made in the review list below is read back here, but an
        // open form keeps the draft the user is typing.
        if (!editingRef.current) {
          setValue(v);
          setText(t);
        }
      })
      .catch(() => {})
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, item.id, item.type, reloadKey]);

  useEffect(() => {
    if (!justSaved) return;
    const t = window.setTimeout(() => setJustSaved(null), CONFIRM_MS);
    return () => window.clearTimeout(t);
  }, [justSaved]);

  const hasSaved = savedValue > 0;
  const showForm = !hasSaved || editing;
  const dirty = value !== savedValue || text.trim() !== savedText.trim();

  function startEdit() {
    setValue(savedValue);
    setText(savedText);
    setError(null);
    setJustSaved(null);
    setEditing(true);
  }

  function cancelEdit() {
    setValue(savedValue);
    setText(savedText);
    setError(null);
    setEditing(false);
    requestAnimationFrame(() => summaryTitle.current?.focus({ preventScroll: true }));
  }

  async function save() {
    if (!value) {
      setError('Choose a number of stars first.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const saved = await saveRating({
        contentId: item.id,
        contentType: item.type,
        contentTitle: item.title,
        poster: item.posterUrl,
        rating: value,
        review: text.trim(),
        runtimeMinutes: item.runtimeMinutes,
        genres: item.genres,
      });
      // The summary shows what the server stored, not what was typed.
      const v = saved?.rating ?? value;
      const t = saved?.review ?? text.trim();
      setSavedValue(v);
      setSavedText(t);
      setValue(v);
      setText(t);
      setEditing(false);
      setJustSaved(t ? 'Rating and review saved' : 'Rating saved');
      onSaved();
      // The summary is shorter than the form: keep the panel where the user is
      // and move focus to it, so the confirmation is seen and announced.
      requestAnimationFrame(() => {
        root.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        summaryTitle.current?.focus({ preventScroll: true });
      });
    } catch (err) {
      // The form and the draft stay exactly as they were.
      setError(err instanceof ApiError ? err.message : 'Could not save your rating. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="v2-panel v2-rate"
      id="your-rating"
      aria-labelledby="your-rating-title"
      ref={(el) => {
        root.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      }}
      tabIndex={-1}
      data-state={!isAuthenticated ? 'signed-out' : !loaded ? 'loading' : showForm ? 'form' : 'summary'}
    >
      <div className="v2-rate-head">
        <h2 className="v2-h2" id="your-rating-title" ref={summaryTitle} tabIndex={-1}>
          Your rating
        </h2>
        {hasSaved && !editing && (
          <span className={`v2-rate-saved${justSaved ? ' is-fresh' : ''}`} role="status" aria-live="polite">
            {justSaved ?? 'Saved'}
          </span>
        )}
        {editing && <span className="v2-rate-editing">Editing</span>}
      </div>

      {!isAuthenticated ? (
        <p className="v2-muted">
          <Link href="/signin" className="v2-section-link">
            Sign in
          </Link>{' '}
          to rate and review this.
        </p>
      ) : !loaded ? (
        <div className="v2-skeleton v2-rate-skel" aria-busy="true" aria-label="Loading your rating" />
      ) : !showForm ? (
        <div className="v2-rate-summary">
          <div className="v2-rate-score">
            <span className="v2-rate-summary-stars" role="img" aria-label={`${savedValue} out of 5 stars`}>
              {[1, 2, 3, 4, 5].map((n) => (
                <span key={n} aria-hidden className={n <= savedValue ? 'on' : undefined}>
                  ★
                </span>
              ))}
            </span>
            <span className="v2-rate-number">
              <strong>{savedValue}</strong> / 5
            </span>
            <span className="v2-rate-word">{WORD[savedValue]}</span>
          </div>

          {savedText ? (
            <blockquote className="v2-rate-review">{savedText}</blockquote>
          ) : (
            <p className="v2-rate-noreview">No written review.</p>
          )}

          <div className="v2-rate-actions">
            <V2Button variant="ghost" size="sm" onClick={startEdit} data-rate-edit>
              Edit
            </V2Button>
          </div>
        </div>
      ) : (
        <>
          <div className="v2-rate-stars">
            <StarPicker value={value} onChange={setValue} label={`Your rating for ${item.title}`} />
            <span className="v2-rate-word" aria-live="polite">
              {value ? `${WORD[value]} · ${value} out of 5` : 'Choose 1 to 5 stars'}
            </span>
          </div>

          <label className="v2-sr" htmlFor="v2-review">
            Review (optional)
          </label>
          <textarea
            id="v2-review"
            className="v2-textarea"
            placeholder="Optional review…"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            maxLength={5000}
          />

          {error && (
            <p className="v2-error" role="alert">
              {error}
            </p>
          )}

          <div className="v2-rate-actions">
            <V2Button onClick={() => void save()} disabled={busy || (hasSaved && !dirty)}>
              {busy ? 'Saving…' : hasSaved ? 'Update rating' : 'Save rating'}
            </V2Button>
            {editing && (
              <V2Button variant="quiet" onClick={cancelEdit} disabled={busy}>
                Cancel
              </V2Button>
            )}
          </div>
        </>
      )}
    </section>
  );
});
