'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { Heart, HeartFilled, MoreHorizontal, Reply as ReplyIcon } from '@/components/icons';
import { useToast } from '@/components/Toast';
import { Avatar } from '@/components/ui/Avatar';
import { V2Button } from '@/components/v2/Button';
import { V2Chip } from '@/components/v2/Chip';
import { ApiError } from '@/lib/api';
import type { ContentType, Review, ReviewReply } from '@/lib/contentTypes';
import {
  deleteReply,
  deleteReview,
  editReply,
  editReview,
  getReviews,
  replyToReview,
  setReplyLike,
  setReviewLike,
  type ReviewSort,
} from '@/lib/ratings';
import { fullStamp, publishedAgo } from '@/lib/v2/time';

import './reviews.css';

/** One key per composed reply, so a retry or a double-click is one reply. */
function newKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

const message = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/**
 * Community reviews on a title page.
 *
 * Author, stars and time sit together on one line; the author of a review or
 * reply gets a ⋯ menu with Edit and Delete. Likes set an explicit state, and a
 * reply carries a key the server deduplicates on, so neither a double-click
 * nor a retry can store anything twice.
 */
export function Reviews({
  contentId,
  contentType,
  refreshKey,
  onChanged,
}: {
  contentId: string;
  contentType: ContentType;
  refreshKey: number;
  /** A review of the viewer's own changed — "Your rating" re-reads it. */
  onChanged: () => void;
}) {
  const toast = useToast();
  const { user, isAuthenticated } = useAuth();
  const me = user?.id ?? null;

  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [sort, setSort] = useState<ReviewSort>('recent');
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  // Re-render once a minute so "Just now" moves on without a reload.
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const load = useCallback(() => {
    let cancelled = false;
    setFailed(false);
    getReviews(contentId, contentType, sort)
      .then((r) => !cancelled && setReviews(r))
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        setReviews((prev) => prev ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [contentId, contentType, sort]);

  useEffect(() => load(), [load, refreshKey]);

  const replace = (next: Review) => setReviews((prev) => prev?.map((r) => (r.id === next.id ? next : r)) ?? prev);
  const patch = (id: string, fn: (r: Review) => Review) =>
    setReviews((prev) => prev?.map((r) => (r.id === id ? fn(r) : r)) ?? prev);

  function needSignIn(what: string): boolean {
    if (isAuthenticated) return false;
    toast.bad(`Sign in to ${what}`);
    return true;
  }

  /**
   * One like request per review or reply at a time, and the last click wins.
   *
   * Firing a request per click let fast clicks race: on a real network the
   * second request could land before the first, leaving the server on the
   * opposite state to the button. Clicks while a request is out only update
   * the wanted state; when the request returns, a different wanted state is
   * sent next, so the server always ends where the button shows.
   */
  const likeQueue = useRef(new Map<string, { want: boolean; base: { liked: boolean; count: number } }>());

  async function queueLike(
    key: string,
    current: { liked: boolean; count: number },
    apply: (liked: boolean, count: number) => void,
    send: (liked: boolean) => Promise<{ liked: boolean; likeCount: number }>,
  ) {
    const want = !current.liked;
    apply(want, Math.max(0, current.count + (want ? 1 : -1)));
    const running = likeQueue.current.get(key);
    if (running) {
      running.want = want;
      return;
    }
    const entry = { want, base: current };
    likeQueue.current.set(key, entry);
    try {
      for (;;) {
        const target = entry.want;
        const res = await send(target);
        entry.base = { liked: res.liked, count: res.likeCount };
        if (entry.want === target) {
          apply(res.liked, res.likeCount);
          break;
        }
      }
    } catch (err) {
      apply(entry.base.liked, entry.base.count);
      toast.bad(message(err, 'Could not update that like'));
    } finally {
      likeQueue.current.delete(key);
    }
  }

  function likeReview(r: Review) {
    if (needSignIn('like reviews')) return;
    void queueLike(
      `review:${r.id}`,
      { liked: r.likedByMe, count: r.likeCount },
      (liked, likeCount) => patch(r.id, (x) => ({ ...x, likedByMe: liked, likeCount })),
      (liked) => setReviewLike(r.id, liked),
    );
  }

  function likeReply(r: Review, rep: ReviewReply) {
    if (needSignIn('like replies')) return;
    void queueLike(
      `reply:${rep.id}`,
      { liked: !!rep.likedByMe, count: rep.likeCount ?? 0 },
      (liked, likeCount) =>
        patch(r.id, (x) => ({
          ...x,
          replies: x.replies.map((y) => (y.id === rep.id ? { ...y, likedByMe: liked, likeCount } : y)),
        })),
      (liked) => setReplyLike(r.id, rep.id, liked),
    );
  }

  async function runConfirm() {
    if (!confirm) return;
    const c = confirm;
    try {
      if (c.kind === 'review') {
        await deleteReview(c.review.id);
        toast(c.review.replies.length ? 'Review deleted. The replies stay.' : 'Review deleted');
        onChanged();
        load();
      } else {
        replace(await deleteReply(c.review.id, c.reply.id));
        toast('Reply deleted');
        // A deleted review kept only for this reply may now leave the list.
        if (c.review.deleted) load();
      }
      setConfirm(null);
    } catch (err) {
      toast.bad(message(err, 'Could not delete that'));
      throw err;
    }
  }

  return (
    <section className="v2-reviews" aria-labelledby="reviews-title">
      <header className="v2-section-head v2-reviews-head">
        <h2 className="v2-h2" id="reviews-title">
          Reviews
          {reviews && reviews.length > 0 && <span className="v2-reviews-count"> · {reviews.length}</span>}
        </h2>
        <div className="v2-reviews-sort" role="group" aria-label="Sort reviews">
          <V2Chip pressed={sort === 'recent'} onClick={() => setSort('recent')}>
            Most recent
          </V2Chip>
          <V2Chip pressed={sort === 'liked'} onClick={() => setSort('liked')}>
            Most liked
          </V2Chip>
        </div>
      </header>

      {reviews === null ? (
        <div className="v2-reviews-list" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="v2-skeleton v2-review-skel" />
          ))}
        </div>
      ) : failed && reviews.length === 0 ? (
        <p className="v2-muted v2-reviews-empty" role="alert">
          Reviews could not be loaded.{' '}
          <button type="button" className="v2-link-btn" onClick={() => load()}>
            Try again
          </button>
        </p>
      ) : reviews.length === 0 ? (
        <p className="v2-muted v2-reviews-empty">No written reviews yet. Rate it above and add a few words to be the first.</p>
      ) : (
        <ol className="v2-reviews-list">
          {reviews.map((r) => (
            <ReviewItem
              key={r.id}
              review={r}
              me={me}
              onLike={() => likeReview(r)}
              onLikeReply={(rep) => likeReply(r, rep)}
              onReplaced={replace}
              onEdited={onChanged}
              onAskDelete={() => setConfirm({ kind: 'review', review: r })}
              onAskDeleteReply={(rep) => setConfirm({ kind: 'reply', review: r, reply: rep })}
              needSignIn={needSignIn}
            />
          ))}
        </ol>
      )}

      {confirm && <ConfirmDialog confirm={confirm} onCancel={() => setConfirm(null)} onConfirm={runConfirm} />}
    </section>
  );
}

/* --------------------------------- one review ---------------------------- */

function ReviewItem({
  review: r,
  me,
  onLike,
  onLikeReply,
  onReplaced,
  onEdited,
  onAskDelete,
  onAskDeleteReply,
  needSignIn,
}: {
  review: Review;
  me: string | null;
  onLike: () => void;
  onLikeReply: (rep: ReviewReply) => void;
  onReplaced: (r: Review) => void;
  onEdited: () => void;
  onAskDelete: () => void;
  onAskDeleteReply: (rep: ReviewReply) => void;
  needSignIn: (what: string) => boolean;
}) {
  const toast = useToast();
  const mine = !!me && r.user.id === me;
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const published = r.publishedAt ?? r.createdAt;

  async function saveEdit(text: string) {
    const next = await editReview(r.id, text);
    onReplaced(next);
    setEditing(false);
    toast('Review updated');
    onEdited();
  }

  return (
    <li className={`v2-review${r.deleted ? ' is-deleted' : ''}`}>
      <Avatar src={r.user.profilePhoto} name={r.user.displayName} size="sm" href={`/profile/${r.user.username}`} />

      <div className="v2-review-main">
        <div className="v2-review-head">
          <div className="v2-review-byline">
            <Link href={`/profile/${r.user.username}`} className="v2-review-name">
              {r.user.displayName}
            </Link>
            {!r.deleted && <Stars value={r.rating} />}
            <span className="v2-review-meta">
              <span aria-hidden className="v2-sep-lead">·</span>
              <time dateTime={published} title={fullStamp(published)}>
                {publishedAgo(published)}
              </time>
              {r.editedAt && !r.deleted && (
                <>
                  <span aria-hidden>·</span>
                  <span title={`Edited ${fullStamp(r.editedAt)}`}>Edited</span>
                </>
              )}
            </span>
          </div>

          {mine && !r.deleted && !editing && (
            <ItemMenu label="Your review" onEdit={() => setEditing(true)} onDelete={onAskDelete} />
          )}
        </div>

        {r.deleted ? (
          <p className="v2-review-gone">{mine ? 'You deleted this review. The replies stay.' : 'Review deleted by its author.'}</p>
        ) : editing ? (
          <EditBox
            label="Edit your review"
            initial={r.review}
            max={5000}
            multiline
            hint="Your star rating stays as it is."
            onCancel={() => setEditing(false)}
            onSave={saveEdit}
          />
        ) : (
          <p className="v2-review-text">{r.review}</p>
        )}

        {!r.deleted && !editing && (
          <div className="v2-review-actions">
            <LikeButton
              liked={r.likedByMe}
              count={r.likeCount}
              own={mine}
              noun="review"
              onClick={onLike}
            />
            <button
              type="button"
              className="v2-review-act"
              aria-expanded={replying}
              onClick={() => {
                if (needSignIn('reply')) return;
                setReplying((v) => !v);
              }}
            >
              <ReplyIcon />
              Reply
            </button>
          </div>
        )}

        {r.replies.length > 0 && (
          <ol className="v2-replies" aria-label={`Replies to ${r.user.displayName}`}>
            {r.replies.map((rep) => (
              <ReplyItem
                key={rep.id}
                review={r}
                reply={rep}
                mine={!!me && rep.user.id === me}
                onLike={() => onLikeReply(rep)}
                onReplaced={onReplaced}
                onAskDelete={() => onAskDeleteReply(rep)}
              />
            ))}
          </ol>
        )}

        {replying && (
          <ReplyComposer
            review={r}
            onCancel={() => setReplying(false)}
            onPosted={(next) => {
              onReplaced(next);
              setReplying(false);
            }}
          />
        )}
      </div>
    </li>
  );
}

/* --------------------------------- one reply ----------------------------- */

function ReplyItem({
  review,
  reply: rep,
  mine,
  onLike,
  onReplaced,
  onAskDelete,
}: {
  review: Review;
  reply: ReviewReply;
  mine: boolean;
  onLike: () => void;
  onReplaced: (r: Review) => void;
  onAskDelete: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);

  async function saveEdit(text: string) {
    onReplaced(await editReply(review.id, rep.id, text));
    setEditing(false);
    toast('Reply updated');
  }

  return (
    <li className="v2-reply">
      <Avatar src={rep.user.profilePhoto} name={rep.user.displayName} size="xs" href={`/profile/${rep.user.username}`} />
      <div className="v2-review-main">
        <div className="v2-review-head">
          <div className="v2-review-byline">
            <Link href={`/profile/${rep.user.username}`} className="v2-review-name">
              {rep.user.displayName}
            </Link>
            <span className="v2-review-meta">
              <span aria-hidden className="v2-sep-lead">·</span>
              <time dateTime={rep.createdAt} title={fullStamp(rep.createdAt)}>
                {publishedAgo(rep.createdAt)}
              </time>
              {rep.editedAt && (
                <>
                  <span aria-hidden>·</span>
                  <span title={`Edited ${fullStamp(rep.editedAt)}`}>Edited</span>
                </>
              )}
            </span>
          </div>
          {mine && !editing && <ItemMenu label="Your reply" onEdit={() => setEditing(true)} onDelete={onAskDelete} />}
        </div>

        {editing ? (
          <EditBox label="Edit your reply" initial={rep.text} max={1000} onCancel={() => setEditing(false)} onSave={saveEdit} />
        ) : (
          <>
            <p className="v2-review-text">{rep.text}</p>
            <div className="v2-review-actions">
              <LikeButton
                liked={!!rep.likedByMe}
                count={rep.likeCount ?? 0}
                own={mine}
                noun="reply"
                onClick={onLike}
              />
            </div>
          </>
        )}
      </div>
    </li>
  );
}

/* --------------------------------- pieces -------------------------------- */

function Stars({ value }: { value: number }) {
  return (
    <span className="v2-review-stars" role="img" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} aria-hidden className={n <= value ? 'on' : undefined}>
          ★
        </span>
      ))}
    </span>
  );
}

function LikeButton({
  liked,
  count,
  own,
  noun,
  onClick,
}: {
  liked: boolean;
  count: number;
  own: boolean;
  noun: 'review' | 'reply';
  onClick: () => void;
}) {
  const label = count === 1 ? '1 like' : `${count} likes`;
  // Your own words cannot be liked; the count still shows, as plain text.
  if (own) {
    return count > 0 ? (
      <span className="v2-review-act is-static">
        <Heart />
        {label}
      </span>
    ) : null;
  }
  return (
    <button
      type="button"
      className={`v2-review-act${liked ? ' is-liked' : ''}`}
      aria-pressed={liked}
      aria-label={`${liked ? 'Liked' : 'Like'} this ${noun}, ${label}`}
      onClick={onClick}
    >
      {liked ? <HeartFilled size={15} /> : <Heart />}
      <span aria-hidden>{liked ? 'Liked' : 'Like'}</span>
      {count > 0 && <span aria-hidden className="v2-review-count">{count}</span>}
    </button>
  );
}

/** The ⋯ menu: a menu button with Edit and Delete. Escape and outside clicks close it. */
function ItemMenu({ label, onEdit, onDelete }: { label: string; onEdit: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const first = wrap.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
    first?.focus();
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function onMenuKey(e: React.KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = Array.from(wrap.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
    next?.focus();
  }

  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div className="v2-more" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="v2-more-btn"
        aria-label={`${label}: more actions`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal />
      </button>
      {open && (
        <div className="v2-more-menu" role="menu" id={menuId} aria-label={label} onKeyDown={onMenuKey}>
          <button type="button" role="menuitem" onClick={pick(onEdit)}>
            Edit
          </button>
          <button type="button" role="menuitem" className="is-danger" onClick={pick(onDelete)}>
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

/** Edit in place: the text, Save and Cancel. */
function EditBox({
  label,
  initial,
  max,
  multiline,
  hint,
  onCancel,
  onSave,
}: {
  label: string;
  initial: string;
  max: number;
  multiline?: boolean;
  hint?: string;
  onCancel: () => void;
  onSave: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const changed = text.trim() !== initial.trim();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!text.trim()) {
      setError('Write something, or use Delete to remove it.');
      return;
    }
    if (!changed) {
      onCancel();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(text.trim());
    } catch (err) {
      setError(message(err, 'Could not save that edit. Try again.'));
      setBusy(false);
    }
  }

  return (
    <form className="v2-review-edit" onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <label className="v2-sr" htmlFor={id}>
        {label}
      </label>
      {multiline ? (
        <textarea
          id={id}
          className="v2-textarea"
          autoFocus
          value={text}
          maxLength={max}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
        />
      ) : (
        <input
          id={id}
          className="v2-input"
          autoFocus
          value={text}
          maxLength={max}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
        />
      )}
      {hint && <p className="v2-review-hint">{hint}</p>}
      {error && (
        <p className="v2-error" role="alert">
          {error}
        </p>
      )}
      <div className="v2-review-edit-actions">
        <V2Button variant="quiet" size="sm" onClick={onCancel} disabled={busy}>
          Cancel
        </V2Button>
        <V2Button size="sm" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </V2Button>
      </div>
    </form>
  );
}

/**
 * The reply box. `busy` stops a second submit while the first is in flight,
 * and the key stays the same until a reply lands, so a retry after a timeout
 * is answered with the reply that already got through.
 */
function ReplyComposer({
  review,
  onCancel,
  onPosted,
}: {
  review: Review;
  onCancel: () => void;
  onPosted: (r: Review) => void;
}) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  const inFlight = useRef(false);
  const id = useId();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = await replyToReview(review.id, body, key.current);
      key.current = newKey();
      setText('');
      onPosted(next);
      toast('Reply posted');
    } catch (err) {
      setError(message(err, 'Could not post that reply. Try again.'));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="v2-reply-form" onSubmit={submit}>
      <label className="v2-sr" htmlFor={id}>
        Reply to {review.user.displayName}
      </label>
      <div className="v2-reply-row">
        <input
          id={id}
          className="v2-input"
          autoFocus
          value={text}
          maxLength={1000}
          placeholder={`Reply to ${review.user.displayName}…`}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        />
        <V2Button size="sm" type="submit" disabled={busy || !text.trim()}>
          {busy ? 'Sending…' : 'Send'}
        </V2Button>
      </div>
      {error && (
        <p className="v2-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/* --------------------------------- confirm ------------------------------- */

type Confirm = { kind: 'review'; review: Review } | { kind: 'reply'; review: Review; reply: ReviewReply };

function ConfirmDialog({
  confirm,
  onCancel,
  onConfirm,
}: {
  confirm: Confirm;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const back = useRef<Element | null>(null);

  useEffect(() => {
    back.current = document.activeElement;
    // Cancel takes focus: on an irreversible action, Enter must not delete.
    box.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      (back.current as HTMLElement | null)?.focus?.();
    };
  }, [onCancel]);

  const replies = confirm.kind === 'review' ? confirm.review.replies.length : 0;
  const title = confirm.kind === 'review' ? 'Delete your review?' : 'Delete your reply?';
  const body =
    confirm.kind === 'reply'
      ? "The reply is removed for everyone. This can't be undone."
      : replies > 0
        ? `Your written review is removed and its likes go with it. Your star rating stays. ${
            replies === 1 ? 'The 1 reply under it stays' : `The ${replies} replies under it stay`
          }, shown under a "Review deleted" note. This can't be undone.`
        : "Your written review is removed and its likes go with it. Your star rating stays, and you can write a new review any time. This can't be undone.";

  return (
    <div className="v2-dialog-veil" onMouseDown={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div ref={box} className="v2-dialog" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}>
        <h2 id={titleId} className="v2-dialog-title">
          {title}
        </h2>
        <p id={bodyId} className="v2-dialog-body">
          {body}
        </p>
        <div className="v2-dialog-actions">
          <V2Button variant="quiet" onClick={onCancel} disabled={busy}>
            Cancel
          </V2Button>
          <V2Button
            className="v2-btn--danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } catch {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Deleting…' : 'Delete'}
          </V2Button>
        </div>
      </div>
    </div>
  );
}
