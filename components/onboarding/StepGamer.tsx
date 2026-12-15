'use client';

import { RippleButton, useRipple } from '@/components/ui/Ripple';
import { GAME_GENRES, MIN_GAME_GENRES } from '@/lib/onboarding';

/**
 * The last onboarding step: "Are you a gamer?", then — only on Yes — the game
 * genre picker. No is an answer in itself and finishes setup straight away;
 * there is nothing more to ask someone who does not play.
 *
 * The same building blocks as the film genre step (`select-card` for the
 * either/or, `genre-card` for the multi-select), so the two screens read as
 * one flow.
 */
export function StepGamer({
  answer,
  genres,
  busy,
  onAnswer,
  onGenres,
  onContinue,
}: {
  answer: 'yes' | 'no' | null;
  genres: string[];
  busy: boolean;
  onAnswer: (v: 'yes' | 'no') => void;
  onGenres: (v: string[]) => void;
  onContinue: () => void;
}) {
  const ripple = useRipple();

  const toggle = (id: string) =>
    onGenres(genres.includes(id) ? genres.filter((g) => g !== id) : [...genres, id]);

  const remaining = Math.max(0, MIN_GAME_GENRES - genres.length);
  const canContinue = answer === 'yes' && genres.length >= MIN_GAME_GENRES && !busy;

  return (
    <div>
      <h1 className="onb-title">
        Are you a <em>gamer?</em>
      </h1>
      <p className="onb-sub">Velvet covers games as well as films and series.</p>

      <div className="select-grid cols-2" role="radiogroup" aria-label="Are you a gamer?">
        {(
          [
            { id: 'yes', label: 'Yes, I play' },
            { id: 'no', label: 'No' },
          ] as const
        ).map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={answer === o.id}
            disabled={busy}
            className={`select-card ripple-host${answer === o.id ? ' on' : ''}`}
            onClick={(e) => {
              ripple(e);
              onAnswer(o.id);
            }}
          >
            {o.label}
          </button>
        ))}
      </div>

      {answer === 'yes' && (
        <div style={{ marginTop: 34 }}>
          <h2 className="field-label" style={{ justifyContent: 'center' }} id="game-genres-label">
            What do you like to play?
          </h2>
          <div className="genre-grid" role="group" aria-labelledby="game-genres-label">
            {GAME_GENRES.map((g) => {
              const on = genres.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={on}
                  className={`genre-card ripple-host${on ? ' on' : ''}`}
                  onClick={(e) => {
                    ripple(e);
                    toggle(g.id);
                  }}
                >
                  <span className="genre-icon" aria-hidden>
                    {g.icon}
                  </span>
                  {g.label}
                </button>
              );
            })}
          </div>

          <p className="genre-count" aria-live="polite">
            {remaining > 0 ? (
              <>
                Choose at least <b>{remaining}</b>
              </>
            ) : (
              <>
                <b>{genres.length}</b> selected
              </>
            )}
          </p>

          <div className="onb-actions">
            <RippleButton className="btn-fill btn-lg btn-block" disabled={!canContinue} onClick={onContinue}>
              {busy ? <span className="spinner" /> : 'Continue'}
            </RippleButton>
          </div>
        </div>
      )}
    </div>
  );
}
