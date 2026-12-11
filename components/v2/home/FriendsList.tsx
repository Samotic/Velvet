'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { StarFilled } from '@/components/icons';
import { Avatar } from '@/components/ui/Avatar';
import { V2ButtonLink } from '@/components/v2/Button';
import { getActivityFeed } from '@/lib/catalog';
import { hrefFor, type ActivityItem } from '@/lib/contentTypes';
import { timeAgo } from '@/lib/format';

import { RailHeader } from './RailHeader';

const VERB: Record<string, string> = {
  rated: 'rated',
  reviewed: 'reviewed',
  watchlisted: 'saved',
  finished: 'finished',
};

/** Five stars, filled to the rating, with the number spelled out for screen readers. */
function Stars({ value }: { value: number }) {
  return (
    <span className="v2-stars-static" role="img" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <StarFilled key={n} className={n <= value ? 'on' : undefined} />
      ))}
    </span>
  );
}

/**
 * "From your friends": what the people you follow rated lately. A few
 * readable entries, not a feed: person, time, the title, their stars.
 *
 * The activity endpoint carries the rating but not the review text, so no
 * excerpt is shown; the title links to the page where reviews are read.
 */
export function FriendsList({ limit = 4 }: { limit?: number }) {
  const { isAuthenticated } = useAuth();
  const [items, setItems] = useState<ActivityItem[] | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return setItems([]);
    const c = new AbortController();
    getActivityFeed(c.signal).then(setItems, (err) => {
      if (!(err instanceof DOMException && err.name === 'AbortError')) setItems([]);
    });
    return () => c.abort();
  }, [isAuthenticated]);

  const head = (
    <RailHeader
      id="rail-friends"
      title="From your friends"
      link={items && items.length > 0 ? { href: '/search?mode=people', label: 'Find people' } : undefined}
    />
  );

  if (items === null) {
    return (
      <>
        {head}
        <div className="v2-friends" aria-busy="true">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="v2-skeleton" style={{ height: 64 }} />
          ))}
        </div>
      </>
    );
  }

  if (items.length === 0) {
    return (
      <>
        {head}
        <div className="v2-empty">
          <p>
            <b>Nothing from friends yet.</b> Follow people whose taste you trust and their ratings will show up here.
          </p>
          <V2ButtonLink href="/search?mode=people" variant="ghost" size="sm">
            Find people
          </V2ButtonLink>
        </div>
      </>
    );
  }

  return (
    <>
      {head}
      <ul className="v2-friends">
        {items.slice(0, limit).map((it) => (
          <li key={it.id} className="v2-friend">
            <Avatar src={it.user.profilePhoto} name={it.user.displayName} href={`/profile/${it.user.username}`} />
            <div className="v2-friend-body">
              <p className="v2-friend-line">
                <Link href={`/profile/${it.user.username}`} className="v2-friend-name">
                  {it.user.displayName}
                </Link>
                <span className="v2-muted"> · {timeAgo(it.createdAt)}</span>
              </p>
              <p className="v2-friend-what">
                {VERB[it.action] ?? 'watched'}{' '}
                <Link href={hrefFor(it.contentType, it.contentId)} className="v2-friend-title">
                  {it.contentTitle}
                </Link>
              </p>
            </div>
            {it.rating != null && <Stars value={it.rating} />}
          </li>
        ))}
      </ul>
    </>
  );
}
