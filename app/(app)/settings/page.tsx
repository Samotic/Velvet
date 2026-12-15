'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/components/Toast';
import { Logout } from '@/components/icons';
import { longDate } from '@/lib/format';
import { AI_DAILY_MESSAGES } from '@/lib/ai';
import type { LastSeenVisibility } from '@/lib/authTypes';
import { disablePush, enablePush, forgetPushOnSignOut, pushState, type PushState } from '@/lib/v2/push';

const LAST_SEEN: { id: LastSeenVisibility; label: string; help: string }[] = [
  { id: 'exact', label: 'Exact time', help: 'People you message see “Online”, or the date and time you were last on Velvet.' },
  { id: 'recently', label: 'Recently', help: 'They see a rough idea only, like “Active recently” or “Active this week”. Never “Online”.' },
  { id: 'hidden', label: 'Hidden', help: 'Nobody sees when you were last on Velvet.' },
];

/** What the browser-alerts row says under its switch, for each state. */
const PUSH_HELP: Record<PushState, string> = {
  on: 'This browser shows an alert for new messages while Velvet is closed.',
  off: 'Get an alert in this browser for new messages while Velvet is closed. Each browser is set separately.',
  denied: 'Notifications are blocked for Velvet in this browser. Allow them in the browser’s site settings, then try again.',
  unavailable: 'Browser alerts aren’t available on Velvet yet.',
  unsupported: 'This browser doesn’t support alerts while a site is closed.',
  install: 'On iPhone and iPad, alerts work once Velvet is added to the Home Screen (Share → Add to Home Screen) and opened from there.',
};

export default function SettingsPage() {
  return (
    <ProtectedRoute>
      <Settings />
    </ProtectedRoute>
  );
}

function Settings() {
  const { user, logout, updateProfile } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const [isPrivate, setIsPrivate] = useState(user?.profileVisibility === 'private');
  const [savingPrivacy, setSavingPrivacy] = useState(false);

  // Absent means opted in — the server default is true, and the switch must
  // not read as off for an account created before the field existed.
  const [receipts, setReceipts] = useState(user?.readReceipts ?? true);
  const [savingReceipts, setSavingReceipts] = useState(false);

  /**
   * Optimistic: the switch moves under the finger, then reconciles. A toggle
   * that waits for a round trip feels broken even when it is working.
   */
  async function togglePrivacy() {
    const next = !isPrivate;
    setIsPrivate(next);
    setSavingPrivacy(true);
    try {
      // updateProfile also refreshes the cached user, so the toggle survives
      // a navigation without a second fetch.
      await updateProfile({ profileVisibility: next ? 'private' : 'public' });
    } catch {
      setIsPrivate(!next);
      toast.bad('Could not change that setting');
    } finally {
      setSavingPrivacy(false);
    }
  }

  /**
   * Same optimistic shape as the privacy toggle above.
   *
   * Defaults to on when the field is absent, matching the server: an account
   * created before the setting existed is opted in, and the switch must not
   * render as off for someone who is actually participating.
   */
  async function toggleReceipts() {
    const next = !receipts;
    setReceipts(next);
    setSavingReceipts(true);
    try {
      await updateProfile({ readReceipts: next });
    } catch {
      setReceipts(!next);
      toast.bad('Could not change that setting');
    } finally {
      setSavingReceipts(false);
    }
  }

  // Notifications. Mute-all is optimistic like the switches above.
  const [muteAll, setMuteAll] = useState(user?.muteAllMessages ?? false);
  const [savingMute, setSavingMute] = useState(false);
  async function toggleMuteAll() {
    const next = !muteAll;
    setMuteAll(next);
    setSavingMute(true);
    try {
      await updateProfile({ muteAllMessages: next });
    } catch {
      setMuteAll(!next);
      toast.bad('Could not change that setting');
    } finally {
      setSavingMute(false);
    }
  }

  // Browser alerts are per browser, so their state is read from this browser.
  const [push, setPush] = useState<PushState | null>(null);
  const [savingPush, setSavingPush] = useState(false);
  useEffect(() => {
    void pushState().then(setPush).catch(() => setPush('unavailable'));
  }, []);
  async function togglePush() {
    setSavingPush(true);
    try {
      const next = push === 'on' ? await disablePush() : await enablePush();
      setPush(next);
      if (next === 'on') toast.ok('Browser alerts are on');
      else if (next === 'denied') toast.bad('Notifications are blocked for Velvet in this browser');
    } catch (err) {
      toast.bad(err instanceof Error ? err.message : 'Could not change browser alerts');
      void pushState().then(setPush).catch(() => {});
    } finally {
      setSavingPush(false);
    }
  }
  const pushActionable = push === 'on' || push === 'off';

  // Last seen: a choice of three, saved as soon as it is picked.
  const [lastSeen, setLastSeen] = useState<LastSeenVisibility>(user?.lastSeenVisibility ?? 'recently');
  const [savingSeen, setSavingSeen] = useState(false);
  async function chooseLastSeen(next: LastSeenVisibility) {
    if (next === lastSeen) return;
    const prev = lastSeen;
    setLastSeen(next);
    setSavingSeen(true);
    try {
      await updateProfile({ lastSeenVisibility: next });
    } catch {
      setLastSeen(prev);
      toast.bad('Could not change that setting');
    } finally {
      setSavingSeen(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await forgetPushOnSignOut();
      await logout();
    } catch {
      toast.bad('Could not sign out');
      setBusy(false);
    }
  }

  return (
    <div className="screen-narrow" style={{ paddingBottom: 64 }}>
      <div className="screen-head">
        <h1 className="screen-title">
          Account <em>settings</em>
        </h1>
      </div>

      <section style={{ marginTop: 34 }}>
        <div className="filter-label">Account</div>
        <div className="rate-card" style={{ marginTop: 12 }}>
          <Row label="Display name" value={user?.displayName ?? '—'} />
          <Row label="Username" value={`@${user?.username ?? ''}`} />
          <Row label="Email" value={user?.email ?? '—'} />
          <Row label="Member since" value={longDate(user?.createdAt)} />

          <Link href="/profile/edit" className="btn-primary" style={{ marginTop: 18 }}>
            Edit profile
          </Link>
        </div>
      </section>

      <section style={{ marginTop: 34 }}>
        <div className="filter-label">Privacy</div>
        <div className="rate-card" style={{ marginTop: 12 }}>
          <div className="settings-toggle-row">
            <div>
              <div className="settings-toggle-label">Private account</div>
              <p className="settings-toggle-help">
                {isPrivate
                  ? 'Only approved followers can see your ratings and activity. All new follows need your approval.'
                  : 'Anyone can see your ratings and activity. All new follows still need your approval.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isPrivate}
              aria-label="Private account"
              className={`settings-switch${isPrivate ? ' on' : ''}`}
              disabled={savingPrivacy}
              onClick={() => void togglePrivacy()}
            >
              <span className="settings-switch-knob" />
            </button>
          </div>

          <div className="settings-toggle-row">
            <div>
              <div className="settings-toggle-label">Read receipts</div>
              {/*
                The wording carries the mutuality, because that is the part
                people are surprised by. Both states say it explicitly rather
                than only the "off" one — someone deciding whether to turn it
                off needs to know the cost before they do, not after.
              */}
              <p className="settings-toggle-help">
                {receipts
                  ? 'People can see when you have read their messages, and you can see when they have read yours.'
                  : "You will not see when other people read your messages, and they will not see when you read theirs. Turning this off works both ways."}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={receipts}
              aria-label="Read receipts"
              className={`settings-switch${receipts ? ' on' : ''}`}
              disabled={savingReceipts}
              onClick={() => void toggleReceipts()}
            >
              <span className="settings-switch-knob" />
            </button>
          </div>
        </div>
      </section>

      <section style={{ marginTop: 34 }} aria-labelledby="last-seen-label">
        <div className="filter-label" id="last-seen-label">
          Privacy · Last seen
        </div>
        <div className="rate-card" style={{ marginTop: 12 }}>
          <p className="settings-toggle-help" style={{ marginTop: 0 }}>
            Who you message can see when you were last on Velvet. Velvet only ever sends what you
            choose here.
          </p>
          <div className="v2-choice-list" role="radiogroup" aria-labelledby="last-seen-label">
            {LAST_SEEN.map((o) => (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={lastSeen === o.id}
                className="v2-choice"
                disabled={savingSeen}
                onClick={() => void chooseLastSeen(o.id)}
              >
                <span className="v2-choice-dot" aria-hidden />
                <span>
                  <span className="settings-toggle-label">{o.label}</span>
                  <span className="settings-toggle-help">{o.help}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section style={{ marginTop: 34 }}>
        <div className="filter-label">Notifications</div>
        <div className="rate-card" style={{ marginTop: 12 }}>
          <div className="settings-toggle-row">
            <div>
              <div className="settings-toggle-label">Mute all message notifications</div>
              <p className="settings-toggle-help">
                {muteAll
                  ? 'No pop-ups, bell alerts, emails or browser alerts for messages. Messages still arrive and still show as unread.'
                  : 'You get a pop-up while Velvet is open, and an email or browser alert when it isn’t. You can also mute one conversation from its ⋯ menu.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={muteAll}
              aria-label="Mute all message notifications"
              className={`settings-switch${muteAll ? ' on' : ''}`}
              disabled={savingMute}
              onClick={() => void toggleMuteAll()}
            >
              <span className="settings-switch-knob" />
            </button>
          </div>
          <div className="settings-toggle-row">
            <div>
              <div className="settings-toggle-label">Browser alerts</div>
              <p className="settings-toggle-help">{push ? PUSH_HELP[push] : 'Checking this browser…'}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={push === 'on'}
              aria-label="Browser alerts"
              className={`settings-switch${push === 'on' ? ' on' : ''}`}
              disabled={savingPush || !pushActionable}
              onClick={() => void togglePush()}
            >
              <span className="settings-switch-knob" />
            </button>
          </div>
        </div>
      </section>

      <section style={{ marginTop: 34 }}>
        <div className="filter-label">AI advisor</div>
        <div className="rate-card" style={{ marginTop: 12 }}>
          {user?.isPro ? (
            <Row label="Daily messages" value="Unlimited" />
          ) : (
            <Row
              label="Messages today"
              value={`${user?.aiMessagesUsedToday ?? 0} used of ${AI_DAILY_MESSAGES}`}
            />
          )}

          <p
            style={{
              marginTop: 14,
              fontSize: 14,
              color: 'var(--muted)',
              fontWeight: 300,
              lineHeight: 1.6,
            }}
          >
            Velvet is free and always will be. The daily limit is only there to
            keep the advisor&rsquo;s running costs in check — it resets each morning.
          </p>
        </div>
      </section>

      <section style={{ marginTop: 34 }}>
        <div className="filter-label">Session</div>
        <div className="rate-card" style={{ marginTop: 12 }}>
          <p style={{ fontSize: 14, color: 'var(--muted)', fontWeight: 300, lineHeight: 1.6 }}>
            Signing out ends your session everywhere, not just on this device.
          </p>
          <button
            type="button"
            className="btn-secondary"
            style={{ marginTop: 16 }}
            disabled={busy}
            onClick={() => void signOut()}
          >
            {busy ? <span className="spinner" /> : <Logout />}
            Log out
          </button>
        </div>
      </section>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        gap: 16,
        padding: '11px 0',
        borderBottom: '1px solid var(--line-soft)',
        fontSize: 14,
      }}
    >
      <span style={{ color: 'var(--muted)' }}>{label}</span>
      <span style={{ color: 'var(--white)', textAlign: 'right', minWidth: 0 }}>{value}</span>
    </div>
  );
}
