'use client';

import { useEffect, useState } from 'react';

import { V2Button } from '@/components/v2/Button';
import { V2Chip } from '@/components/v2/Chip';
import { V2Nav } from '@/components/v2/V2Nav';
import { V2PosterCard, V2Rating, V2TypeTag } from '@/components/v2/PosterCard';
import { V2Theme } from '@/components/v2/V2Theme';
import CatalogImage from '@/components/ui/CatalogImage';
import { browse } from '@/lib/catalog';
import type { CatalogSummary, ContentType } from '@/lib/contentTypes';
import { splitTitle } from '@/lib/format';

import './preview.css';

type Swatch = { token: string; value: string; note: string };

/** Measured contrast against the surface each token is used on. */
const SWATCHES: Swatch[] = [
  { token: '--v2-bg', value: '#07071a', note: 'page' },
  { token: '--v2-surface', value: '#12133a', note: 'cards, panels' },
  { token: '--v2-raise', value: '#1c1e52', note: 'fields, hover' },
  { token: '--v2-display', value: '#f0eefa · 15.5:1', note: 'headings' },
  { token: '--v2-muted', value: '#9996b3 · 6.2:1', note: 'secondary' },
  { token: '--v2-accent', value: '#9691e0 · 6.3:1', note: 'buttons, links' },
  { token: '--v2-gold', value: '#d8b45c · 9.0:1', note: 'ratings' },
  { token: '--v2-film', value: '#f0839a · 7.1:1', note: 'Film' },
  { token: '--v2-series', value: '#4fc9bf · 8.9:1', note: 'Series' },
  { token: '--v2-game', value: '#9fcb5c · 9.5:1', note: 'Game' },
];

const FILTERS: { id: 'all' | ContentType; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'movie', label: 'Films' },
  { id: 'series', label: 'Series' },
  { id: 'game', label: 'Games' },
];

export function Preview() {
  const [items, setItems] = useState<CatalogSummary[] | null>(null);
  const [filter, setFilter] = useState<'all' | ContentType>('all');

  useEffect(() => {
    const ctrl = new AbortController();
    browse({ signal: ctrl.signal })
      .then(setItems)
      .catch(() => setItems([]));
    return () => ctrl.abort();
  }, []);

  const lead = items?.find((i) => i.posterUrl) ?? null;
  const fan = (items ?? []).filter((i) => i.posterUrl && i !== lead).slice(0, 3);
  const grid = (items ?? []).filter((i) => filter === 'all' || i.type === filter).slice(0, 6);
  const title = splitTitle(lead?.title ?? 'The Brutalist');

  return (
    <V2Theme>
      <V2Nav />


      <main className="v2p-main">
        {/* Hero: the "Tonight for you" panel Phase 2 builds on. */}
        <section className="v2-hero v2p-hero">
          <div className="v2p-hero-copy">
            <span className="v2-eyebrow">Tonight for you</span>
            <h1 className="v2-h1">
              {title.lead && <>{title.lead} </>}
              <span className="v2-italic">{title.accent}</span>
            </h1>
            {lead && (
              <div className="v2p-hero-meta">
                <V2TypeTag type={lead.type} />
                <V2Rating score={lead.score} />
                {lead.year && <span className="v2-muted">{lead.year}</span>}
              </div>
            )}
            <p className="v2-body v2-muted v2p-hero-overview">
              {lead?.overview || 'The featured pick sits here, one line of why, then the two actions.'}
            </p>
            <div className="v2p-row">
              <V2Button size="lg">Open title</V2Button>
              <V2Button size="lg" variant="ghost">
                Add to watchlist
              </V2Button>
            </div>
          </div>
          <div className="v2p-fan" aria-hidden>
            {fan.map((f, i) => (
              <div key={f.id} className={`v2p-fan-card v2p-fan-${i}`}>
                <CatalogImage src={f.posterUrl!} alt="" variant="card" sizes="220px" />
              </div>
            ))}
          </div>
        </section>

        <section className="v2p-section">
          <span className="v2-eyebrow">01 · Type</span>
          <div className="v2-panel v2p-type">
            <div>
              <span className="v2-eyebrow">Display · DM Serif Display</span>
              <p className="v2-h1">
                Rate what <span className="v2-italic">you watch.</span>
              </p>
            </div>
            <div>
              <span className="v2-eyebrow">Section · same family</span>
              <p className="v2-h2">Widely loved this week</p>
            </div>
            <div>
              <span className="v2-eyebrow">Body · Inter 300 / 400 / 500 / 600</span>
              <p className="v2-body">
                One profile for everything you watch and play. Posters stay the loudest thing on the
                page; the chrome around them stays quiet.
              </p>
            </div>
            <div>
              <span className="v2-eyebrow">Wordmark and figures · Barlow Condensed</span>
              <p className="v2p-wordmark">
                <span>
                  VEL<span>VET</span>
                </span>
                <V2Rating score={8.4} />
              </p>
            </div>
          </div>
        </section>

        <section className="v2p-section">
          <span className="v2-eyebrow">02 · Palette (contrast on surface)</span>
          <div className="v2p-swatches">
            {SWATCHES.map((s) => {
              const value = s.value;
              return (
                <div key={s.token} className="v2-panel v2p-swatch">
                  <span className="v2p-chip-color" style={{ background: value.split(' ')[0] }} />
                  <span className="v2p-token">{s.token}</span>
                  <span className="v2-muted v2p-small">
                    {value} — {s.note}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="v2p-section">
          <span className="v2-eyebrow">03 · Buttons and chips</span>
          <div className="v2p-row">
            <V2Button>Primary</V2Button>
            <V2Button variant="ghost">Ghost</V2Button>
            <V2Button size="sm">Small</V2Button>
            <V2Button disabled>Disabled</V2Button>
          </div>
          <div className="v2p-row">
            {FILTERS.map((f) => (
              <V2Chip
                key={f.id}
                tone={f.id === 'all' ? undefined : f.id}
                pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
              >
                {f.label}
              </V2Chip>
            ))}
          </div>
        </section>

        <section className="v2p-section">
          <span className="v2-eyebrow">04 · Poster cards (live trending data)</span>
          <div className="v2p-rail">
            {items === null
              ? Array.from({ length: 6 }, (_, i) => <div key={i} className="v2-skeleton v2p-skel" />)
              : grid.map((item, i) => <V2PosterCard key={`${item.type}-${item.id}`} item={item} priority={i < 6} />)}
          </div>
        </section>
      </main>
    </V2Theme>
  );
}
