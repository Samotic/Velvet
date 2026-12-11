'use client';

import Link from 'next/link';
import { forwardRef, useEffect, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/components/Toast';
import { V2Button } from '@/components/v2/Button';
import { ApiError } from '@/lib/api';
import type { CatalogDetail } from '@/lib/contentTypes';
import { getMyRating, saveRating } from '@/lib/ratings';

import { StarPicker } from './StarPicker';

const WORD = ['', 'Not for me', 'It was ok', 'Liked it', 'Loved it', 'A favourite'];

/**
 * "Your rating": five stars, an optional review, Save rating. The same single
 * call the old rate card made, so a rating and its review stay one record.
 * An existing rating is loaded and shown as saved, and saving again edits it.
 */
export const RatingPanel = forwardRef<
  HTMLElement,
  /** reloadKey: bumped when the review is edited or deleted from the list below. */
  { item: CatalogDetail; onSaved: () => void; reloadKey?: number }
>(
  function RatingPanel({ item, onSaved, reloadKey = 0 }, ref) {
    const toast = useToast();
    const { isAuthenticated } = useAuth();

    const [value, setValue] = useState(0);
    const [text, setText] = useState('');
    const [savedValue, setSavedValue] = useState(0);
    const [savedText, setSavedText] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
      if (!isAuthenticated) return;
      let cancelled = false;
      void getMyRating(item.id, item.type)
        .then((mine) => {
          if (cancelled || !mine) return;
          // Read back after every change; a list-side edit must not be undone
          // by a stale copy of the text sitting in this panel.
          setValue(mine.rating);
          setText(mine.review);
          setSavedValue(mine.rating);
          setSavedText(mine.review);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, [isAuthenticated, item.id, item.type, reloadKey]);

    const dirty = value !== savedValue || text.trim() !== savedText.trim();

    async function save() {
      if (!value) {
        setError('Choose a number of stars first.');
        return;
      }
      setError(null);
      setBusy(true);
      try {
        await saveRating({
          contentId: item.id,
          contentType: item.type,
          contentTitle: item.title,
          poster: item.posterUrl,
          rating: value,
          review: text.trim(),
          runtimeMinutes: item.runtimeMinutes,
          genres: item.genres,
        });
        toast(savedValue ? 'Rating updated' : 'Rating saved');
        setSavedValue(value);
        setSavedText(text.trim());
        onSaved();
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Could not save your rating. Try again.');
      } finally {
        setBusy(false);
      }
    }

    return (
      <section className="v2-panel v2-rate" id="your-rating" aria-labelledby="your-rating-title" ref={ref} tabIndex={-1}>
        <div className="v2-rate-head">
          <h2 className="v2-h2" id="your-rating-title">
            Your rating
          </h2>
          {savedValue > 0 && (
            <span className="v2-rate-saved">
              Saved · {savedValue} / 5
            </span>
          )}
        </div>

        {!isAuthenticated ? (
          <p className="v2-muted">
            <Link href="/signin" className="v2-section-link">
              Sign in
            </Link>{' '}
            to rate and review this.
          </p>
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
              onChange={(e) => setText(e.target.value)}
              maxLength={5000}
            />

            {error && (
              <p className="v2-error" role="alert">
                {error}
              </p>
            )}

            <div className="v2-rate-actions">
              <V2Button onClick={() => void save()} disabled={busy || (savedValue > 0 && !dirty)}>
                {busy ? 'Saving…' : savedValue ? 'Update rating' : 'Save rating'}
              </V2Button>
            </div>
          </>
        )}
      </section>
    );
  },
);
