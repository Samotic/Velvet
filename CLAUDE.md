# Velvet

Discover, rate and socially experience **films, series and games**. Next.js 14
App Router + TypeScript on the front, an Express + MongoDB API behind it, a
Gemini-powered advisor at its centre.

```bash
npm run dev        # http://localhost:3000
npm run build
npm run typecheck

cd backend && npm run dev   # http://localhost:4000
```

The frontend holds **no third-party secrets** — only `NEXT_PUBLIC_API_URL`.
Every catalogue, AI, upload and payment credential lives in `backend/.env`, and
the browser reaches all of them through the API.

---

# The design system: monochrome indigo

`app/globals.css` holds the tokens and the component classes; it is the source
of truth. `tailwind.config.ts` mirrors the same values so utility classes agree.
A colour that only exists in the Tailwind config is a colour outside the system.

## Colour

Real velvet is not two colours. It is one dye at three values — the nap catches
light by direction, so the same hue reads dark at the base of the pile and
bright where light lands. The whole palette is therefore **one hue**, varied
only in lightness and saturation.

That is also what makes it self-extending: a new component's colour is derived
by moving along the ramp, **never** by introducing a hue.

Five rules, in order of how easily they are broken:

1. **One hue only.** If a component needs emphasis, move along the value ramp.
2. **No glow.** No `text-shadow`, no coloured `box-shadow`. Elevation is black
   only: `0 20px 44px -18px rgba(0,0,0,.8)`.
3. **Posters are the only saturated thing on screen.** Nothing in the chrome
   may compete with them.
4. **Semantic colours are the sole exception**, and appear only in status
   contexts, never as decoration.
5. **Accent means interactive or important.** If an element is neither, it is
   `--v-text` or `--v-mist`.

The `--v-*` names below are canonical. The older names (`--bg`, `--accent`,
`--ink`, `--muted`…) remain as aliases mapped **by meaning**, so the component
classes did not have to be rewritten. Note `--ink`: it names the primary *text*
colour, not the background — `--v-ink` is the background. Matching those two on
name rather than meaning would invert the page.

### Ground — base of the pile

| Token | Hex | Use | Alias |
| --- | --- | --- | --- |
| `--v-ink` | `#07071A` | Page, deepest layer. | `--bg` |
| `--v-surface` | `#0D0E2A` | Cards, stat bar. | `--bg-raise` |
| `--v-nav` | `#12133A` | Navbar — one step lighter than surface. | — |
| `--v-raise` | `#181A48` | Hover, elevated panels, every form field. | `--bg-input` |
| `--v-sunk` | `#04040E` | Deepest inset. | `--bg-sunk` |
| `--v-hero-a` / `--v-hero-b` | `#171645` / `#07071A` | Hero gradient. | — |
| `--card` | `rgba(255,255,255,.032)` | Card and chip washes. | — |
| `--card-hover` | `rgba(255,255,255,.055)` | Their hover state. | — |

### Accent — where the light lands

| Token | Hex | Use | Alias |
| --- | --- | --- | --- |
| `--v-accent` | `#9691E0` | Active nav, buttons, links, stars, ripples, sent bubbles. | `--accent` |
| `--v-accent-hi` | `#CFCCF5` | Headline highlight, stat values, focus ring. | `--accent-bright` |
| `--v-accent-mid` | `#B1ADE8` | Derived step: hero italic. | `--accent-light` |
| `--v-accent-dim` | `#4C4890` | Hairlines, disabled, muted icons. | `--accent-deep` |
| `--v-on-accent` | `#050516` | **Text on any accent fill.** | `--on-accent` |

`--v-on-accent` is load-bearing. The accent is *light*, so a filled button takes
dark text. Putting `--white` on an accent fill — which is what the copper system
did — lands at 2.1:1 and is unreadable.

### Text

| Token | Hex | Use | Alias |
| --- | --- | --- | --- |
| `--v-display` | `#F0EEFA` | Headings, stat figures, names. Never `#FFF`. | `--white` / `--display` |
| `--v-text` | `#E0DEF2` | Primary copy, synopsis, received bubbles. | `--ink` / `--cream` / `--accent-pale` |
| `--v-mist-2` | `#9996B3` | Derived step: secondary labels, review body. | `--muted-2` |
| `--v-mist` | `#807DA1` | Meta, captions, placeholders. | `--muted` |
| `--v-faint` | `#55527A` | Tertiary, timestamps. | — |

`--v-mist` is `#807DA1`, not the `#77749B` the migration brief specified: same
hue and saturation, lightness lifted 53.1% → 56.1%. At the original value it
measured 4.27:1 on `--v-surface` and missed the 4.5:1 floor the brief itself
sets. Do not darken it back.

### Lines and semantic

`--v-line` (default borders) · `--line-soft` (hairlines, card borders) ·
`--line-strong` (primary button border) · `--v-line-solid` `#1E1F52` ·
`--line-accent` → `--v-accent-hi` (selected chip, focus ring).

`--v-accent-dim` appears structurally in exactly two places: the navbar's
bottom border and the top hairline on each stat cell. That is what makes the
layout read as built rather than stacked.

Semantic — status contexts only: `--v-success` `#5FBF95` · `--v-warning`
`#D8B45C` · `--v-danger` `#D9707A`.

### The permitted exceptions

Three, and no others.

The **semantic** colours above, and the **Google sign-in button**
(`.btn-google` plus the four `fill` values on the G in
`components/auth/GoogleButton.tsx`) — Google's branding requires their mark on
white, and a recoloured Google button reads as phishing. Both are requirements,
not decoration, so the one-hue rule does not reach them.

The third is the **direct-message thread**, which runs on six near-neutral
`--chat-*` tokens instead of the indigo ramp:

| Token | Hex | Use |
| --- | --- | --- |
| `--chat-bg` | `#0A0A0F` | The thread's scroll ground. |
| `--chat-surface` | `#16161F` | Incoming bubbles, composer field, inbox rows. |
| `--chat-surface-raised` | `#1F1F2B` | Header bar, hover, photo placeholder. |
| `--chat-border` | `rgba(255,255,255,.08)` | Hairlines. |
| `--chat-text` | `#EDEDF2` | Primary text, focus rings. |
| `--chat-text-muted` | `#8A8A9A` | Timestamps, placeholders, meta. |

Chat is the only surface in Velvet that stacks four planes in one column —
page, bubble, composer field, hover. On the indigo ramp those four sit close
enough in hue that nothing reads as figure against ground, and the screen goes
purple-on-purple. Every other screen stacks two or three and the ramp separates
them fine, which is why this exception does not generalise.

`--chat-accent` is still `--v-accent`, and on that screen the accent appears in
**exactly two places**: outgoing bubbles and the send button. Not the selected
inbox row, not the unread dot, not the incoming bubble's border, and not the
focus ring — all four used to, and all four now use `--chat-text`. If you add a
third accent use to the thread, you have broken the rule the palette exists to
serve.

These tokens are valid inside `.msg-shell` and nowhere else.

Composition happens through `rgba(var(--v-*-rgb), α)` — an alpha wash is still
a token and never a raw hue. Keep each `*-rgb` triple in step with its hex.

## Type

| Family | Role |
| --- | --- |
| **Inter** (`--font-ui`) | Everything structural: nav, body, meta, chips, buttons. Light 300 is the body default. |
| **DM Serif Display** (`--font-display`) | Editorial display: hero titles, screen titles, taglines. The italic is load-bearing. |
| **Barlow Condensed** (`--font-cond`) | Condensed caps and numerics: wordmark, section titles, stat figures, tabs, rank labels. |

## The signature gesture

A featured title splits in two: **first word upright in `--display`, the
remainder in the indigo DM Serif italic.**

```
The
Brutalist     ← italic, --v-accent-mid (--accent-light)
```

`splitTitle()` in `lib/format.ts` does this. Used by the home hero, the detail
hero and the editorial lead card. A single-word title goes wholly to the italic
rather than losing the two-tone.

## Motion — the rules that must not be broken

| Rule | Where it lives |
| --- | --- |
| Every button ripples indigo on click | `useRipple()` / `<RippleButton>` in `components/ui/Ripple.tsx`; host needs `.ripple-host` |
| Every section animates in on scroll (fade + rise) | `<Reveal>` in `components/ui/Reveal.tsx` |
| Cards lift on hover (−4 to −8px) | `.poster-card:hover`, `.select-card`, `.genre-card` |
| Posters carry a shine sweep | `.poster-shell::after` |
| Transitions run .2s–.35s on `--ease` | `--t-fast` / `--t-mid` / `--t-slow` |
| Inputs show an indigo focus ring | `.input:focus`, `:focus-visible` |
| Star ratings are always indigo | `.star.filled path` |
| Section numbers (01, 02…) in indigo | `.section-num` |
| Toasts: bottom right, dark card, indigo dot | `components/Toast.tsx` |
| Loading states are indigo shimmer skeletons | `.skeleton`, `components/ui/States.tsx` |
| Empty states: friendly message + indigo CTA | `<EmptyState>` |

`@media (prefers-reduced-motion: reduce)` collapses all of it at the end of
`globals.css`. `useRipple` and `Reveal` also check the query in JS, because a
0.01ms animation doesn't reliably fire `animationend`.

## Layout

- Content runs **full width** — `--col: 100%`, gutter `--gutter: 32px` (18px on
  phones). Every container caps at `var(--col)`, so that one token governs the
  nav, hero, stat strip and all sections; there is no second place to change.
  The gutter is the only thing holding text off the screen edge, so a section
  that opts out of `.app-content` must supply its own.
- Fixed top nav, `--nav-h: 76px` (60px on phones). `.app-main` pads for it.
- Corners are **small**: 4–6px on panels, 100px on pills. No 14–20px radii.
- Buttons: `.btn-fill` is the one solid indigo CTA; `.btn-primary` /
  `.btn-secondary` / `.btn-outline` are outlined.
- Below 900px the nav links collapse and `BottomNav` takes over.

## Navigation

`components/navItems.tsx` is the single source. `PRIMARY_NAV` is Home, Search,
Movies, Series, Games, AI Advisor (with a `New` badge), Messages. The right side
of the nav carries the search pill, notification bell, messages and the avatar
menu.

Movies / Series / Games have no routes — they set `?filter=` on the home
screen, the same state the tab row drives, so nav and tabs always agree.

## v2 — the redesign scope (branch `redesign-light`)

A second design system lives beside the one above, in `components/v2/`, and
every screen now runs on it: the app behind the nav through `<V2Theme>`, and
the `(auth)` screens through `.v2-auth`.

**The sign-in screens change colour only — never layout, fields or flow.**
`/signin`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`
and `/auth/callback` take the warm palette from `components/v2/auth.css`,
applied by the `v2-auth` class on the `(auth)` layout's `<main>`. That file
restates the old tokens at that element and restyles the shared form pieces
(fields, the red button, links, the error box); it does not restate fonts,
spacing or the gutter, and it must not start to. The Google button stays white
with Google's mark. Their markup, `lib/auth*.ts`, `lib/session*.ts`,
`AuthProvider`, `GoogleButton` and `middleware.ts` are behaviour, and a
redesign does not touch them. When this was done every element's box and font
was measured with the class on and off at 1440 and 390px: none moved.

- **Every v2 rule is scoped under `.v2-theme`**, tokens included: no `:root`,
  no `html`/`body`, no bare element selectors. The App Router keeps a page's
  stylesheet loaded after client-side navigation, so signing out of a v2 page
  lands on `/signin` with `v2.css` still in the document. That was tested:
  `/signin`'s computed styles stay identical, because nothing in the file can
  match outside the wrapper.
- **`<V2Theme>` is the wrapper.** `AppShell` puts it around every `(app)`
  route, the onboarding layout wraps onboarding in it, and `not-found` /
  `error` use it too. It loads `v2.css` and then `legacy.css`.
- **Tokens are `--v2-*`** and v2 components read nothing else, so a palette is
  a token block, not a component change.
- **The token bridge re-skins the older screens.** Inside `.v2-theme`, `v2.css`
  restates the old `--v-*` tokens, their aliases (`--bg`, `--accent`, `--ink`…),
  the `--chat-*` set, `--nav-h`, `--col`, `--gutter` and the display/condensed
  font variables in warm values. They have to be restated **at the wrapper**:
  a custom property resolves where it is declared, so redefining `--v-*` alone
  leaves every alias still pointing at the `:root` indigo. `legacy.css` then
  overrides the handful of old classes whose shape (not just colour) had to
  change: condensed caps titles, glows, the shine on cards, chips, tabs, toast.
- **Shared pieces:** `V2Nav` (slim charcoal header: wordmark, Home / Discover /
  AI Advisor / Messages with a red underline on the current one; bell,
  **the one watchlist entry** and the account menu on the right; links move to
  `BottomNav` below 900px), `V2Button` / `V2ButtonLink` (`primary` red fill,
  `ghost` red outline, `quiet`), `V2Chip` (`aria-pressed` is the selected
  state, shown by tint, border *and* a ✓), `V2PosterCard`, `V2TypeTag`,
  `V2Rating`, `useSavedKeys` (one saved state for Home, Discover and title
  pages), `.v2-skeleton`, `.v2-state` (404 and error pages).
- **The palette is warm cinema**, from the approved mockup: ivory page
  `#EFE4DA`, card and field surface `#F5ECE5`, brown-charcoal header
  `#342829`, text `#2B2221` / `#665653`, border `#DAC8BF`, selected tint
  `#F0DDD8`, and **one** theatre-seat red `#A33C37` (hover `#882F2B`) for the
  primary button, the current-page underline, selected filters and stars.
  Imagery carries every other colour. No full red panels, no gradients, no
  glows, no heavy shadows.
- **A score always says whose it is.** Catalogue scores (TMDB for films and
  series, IGDB for games) arrive out of 10 and render out of 5 through
  `lib/v2/score.ts`, followed by a `TMDB` / `IGDB` tag. The Velvet community
  average is labelled "Community score", and the user's own rating sits in its
  own "Your rating" panel. Three numbers, never confusable.
- **Contrast is measured, not eyeballed.** Every text/ground pair clears 4.5:1:
  secondary text on the page 5.6:1, on the raised tint 5.1:1; red on the page
  5.2:1, on the selected tint 4.9:1 (the lowest); white on red 6.4:1; the
  header's muted links 7.8:1.
- **Reduced motion** collapses every v2 transition, animation and hover lift at
  the end of `v2.css`.

---

# Architecture

```
middleware.ts           the auth gate — runs before any HTML is sent
app/
  layout.tsx            root: fonts + providers ONLY. No nav.
  globals.css           the design system — read before styling anything
  (auth)/               no chrome at all; layout renders bare
    layout.tsx
    signin/ signup/     the 55/45 split screen
    onboarding/         layout.tsx + profile/ avatar/ taste/
    auth/callback/      where Google returns; stores the JWT and routes on
    verify-email/ forgot-password/ reset-password/
  (app)/                everything behind the nav — authed only
    layout.tsx          renders <AppShell>: TopNav, banner, BottomNav
    page.tsx            home shell → components/home/HomeScreen
    movie|series|game/[id]  one DetailScreen, three types
    ai/                 the advisor
    messages/[userId]/  inbox + thread
    profile/[username]/ public profile; profile/edit
    watchlist/ search/ notifications/ settings/
components/
  AppShell TopNav BottomNav PosterCard Toast icons navItems
  ui/       Ripple Reveal Avatar States
  auth/     AuthProvider ProtectedRoute GoogleButton VerifyBanner VerifyGate
  onboarding/ home/ ai/ messages/ detail/ profile/ search/ notifications/
lib/
  api.ts          fetch client, token, 401 teardown, multipart upload
  socket.ts       the one Socket.io connection (messages + notifications)
  contentTypes.ts the shapes the UI consumes — mirrors backend catalogTypes.ts
  authTypes.ts    AuthUser, PublicProfile, onboarding + profile inputs
  auth.ts         verification, password reset, the Google handoff URL
  catalog.ts ai.ts messages.ts users.ts ratings.ts
  onboarding.ts   genres, moods, genders (plain data, server-importable)
  homeFilters.ts  filter/sort vocabulary
  format.ts       formatScore, splitTitle, timeAgo, stars, compactCount
```

## Auth

There is **one session mechanism**: a JWT in localStorage, sent as
`Authorization: Bearer`. Everything funnels into it.

**Everything is gated, in `middleware.ts`, before any HTML is sent.** Only
`/signin`, `/signup`, `/auth/*`, `/verify-email`, `/forgot-password` and
`/reset-password` are public. An unauthenticated visitor never sees the app
shell — not for a frame. Deep links survive: the gate puts the attempted path in
`?next=` and the sign-in form returns you there.

The nav is **not** in the root layout. It belongs to `(app)/layout.tsx`, so a
screen with no chrome is one that lives in `(auth)` — there is no list of "bare
routes" to keep in step, and the nav cannot leak onto a sign-in page.

**How middleware sees a localStorage session.** It can't. `setToken`/`clearToken`
mirror the JWT into a `velvet.session` cookie, plus `velvet.onboarded` carrying
the step number (`lib/sessionCookie.ts`). `verifySession` **decodes without
verifying** — the signing secret must never reach the frontend, and it need not,
because *nothing is authorised on that decision*. The Express API verifies the
signature on every request. Never move an authorisation check into middleware.

Onboarding is three routes. Step 1 (`profile`) is required and flips
`onboardingCompleted`; steps 2 and 3 are skippable. The gate keys its "you're
done, stay out" rule on `onboardingStep >= 3`, **not** on `onboardingCompleted` —
that flag flips at step 1, so keying on it would redirect users home mid-flow.

- **Google OAuth runs in Express, not the frontend.** `GET /api/auth/google`
  redirects to Google; `/api/auth/google/callback` exchanges the code, resolves
  or creates the account, and bounces to `/auth/callback#code=…`, which trades
  the one-time code for the JWT and stores it like any other login. `next-auth` was considered and rejected: it puts
  the client secret in the browser bundle, opens a second Mongo connection that
  skips the Mongoose models, and issues a **cookie** session the Express API
  cannot read — so every API call after a Google login would 401.
- **The Google callback hands over a one-time code, never the session.**
  `googleCallback` redirects to `/auth/callback#code=…`: 32 random bytes,
  stored only as a SHA-256 hash in `AuthHandoff` (`services/authHandoff.ts`),
  valid for 60 seconds and deleted by the same `findOneAndDelete` that reads
  it, so two racing exchanges get exactly one session. The callback page wipes
  it from the address bar and `POST /api/auth/google/exchange` trades it for
  the JWT. Until 2026-12 the seven-day JWT itself went in the URL.
  - **It travels after `#`.** A fragment is never sent to a server, so the
    code (and the link ticket below) never appears in the website host's
    request log. Do not move it back into the query string.
  - **It is bound to the tab that started the sign-in**, PKCE-style. The
    button (`startGoogleSignIn` in `lib/auth.ts`) makes a random verifier,
    keeps it in `sessionStorage`, and sends only its SHA-256 as `challenge`;
    the challenge rides in the signed OAuth state and is stored with the code.
    The exchange must present the verifier. A copied code is useless in any
    other session, and a wrong verifier matches nothing, so it cannot burn the
    code before its owner uses it. A start without a valid challenge is
    refused (`google_state`). This needs Web Crypto — a secure context — which
    production and `localhost` both are.
- The redirect URI registered with Google is the **API's** origin
  (`{API_URL}/api/auth/google/callback`), not the frontend's.
- A Google profile resolves in three steps: known `googleId` → sign in;
  neither id nor email known → create, already verified, with a handle derived
  from the address; **known email, different or no `googleId` → never linked
  automatically.** Whoever controls a Google account with someone's address
  must not inherit that person's Velvet account. The callback issues a
  ten-minute, single-use *link ticket* (`purpose: 'link'`, same hashed store)
  and sends the browser to `/signin?google_link=…`; the user signs in with the
  account's **password**, and only then does `POST /api/auth/google/link`
  attach the id — and only if the ticket's email is the signed-in account's,
  the account has no other `googleId`, and no other account holds this one.
  An account already linked to a *different* Google identity gets
  `error=google_other`. Accounts linked before this keep signing straight in.
  Sign in with Apple (iOS, not built yet) must use the same ticket path: its
  hidden-email relay addresses never match an existing account, so they create
  a new one rather than attaching to the wrong one. `npm run verify:google`
  covers all of it against a stubbed Google, including a real 60-second
  wait and a scan of every log line for codes, tickets and sessions
  (`-- --quick` skips the wait).
- **Credential tokens are stored hashed** (SHA-256) and the raw value only ever
  exists in the email. `passwordHash` and all four token fields are
  `select: false` *and* deleted in the `toJSON` transform.
- `emailVerified` gates the advisor and messaging via `requireVerified`, which
  reads the flag from the database rather than the JWT — a token lives seven
  days and a user who verifies must not have to sign out for the app to notice.
  Browsing, rating and onboarding stay open.
- Registration emails the link at **step 2** of onboarding but does not redirect
  there: steps 3–6 collect the taste profile the advisor cannot work without.
  `StepReady` carries the prompt, `VerifyBanner` carries it thereafter.

Email leaves through one module, `backend/src/services/emailService.ts`:
**SMTP via Nodemailer** when `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` and
`EMAIL_FROM_ADDRESS` are all set and valid, **Resend** as the fallback while
they are not, and a logged no-op when neither is. `sendEmail` never throws, so
signup works on a machine with no mail set up; the boot log names the live
transport and prints "SMTP is not configured. Email functionality is disabled."
when there is none. Three layers, one job each: `emails/templates/*` says what
an email says (every one with a plain-text part, over the responsive
dark-indigo shell in `emails/layout.ts`), `services/email.ts` holds the named
senders controllers call, `emailService.ts` sends. The two notification emails
hang off `notify()`, the funnel every follow and message already passes
through, and only ever go to **verified** addresses.

- **SMTP credentials never leave the API process** — not to a client, not into
  Mongo, not into a log or a response. `config/smtp.ts` reports a bad variable
  by *name*, never its value; transport errors go through `describeFailure`,
  which keeps the code (`EAUTH`…) and redacts the password in every encoding
  AUTH puts on the wire. On a plain connection `requireTLS` is on, so a server
  that leaves STARTTLS out gets no password — loopback excepted, for local
  catchers like Mailpit.
- **Every successful sign-in sends a login alert**: password login, and a Google
  sign-in to an account that already existed. It fires after authentication,
  is never awaited, leaves through whichever transport `emailService` selects
  (SMTP, else Resend) like every other email, and goes only to a
  **verified** address — anyone can register with a stranger's address, and an
  alert would tell that stranger when the account is used. It carries the time
  (in the browser's zone: the login body sends `timeZone`), browser and OS as
  fixed labels rather than the raw User-Agent, and the IP. Nothing replayable.
- **`POST /api/email/test` exists only when `NODE_ENV` is `development`.** It is
  not mounted otherwise, so production answers 404. Signed-in, 10 an hour. An
  unset `NODE_ENV` counts as development, which makes the Dockerfile's
  `NODE_ENV=production` load-bearing here too.
- **Credential tokens are `services/credentialTokens.ts`**: 32 CSPRNG bytes with
  nothing derived from the user, SHA-256 stored, expiry checked in the same
  query that finds the hash, cleared on use. The TTLs live there and the
  templates read them, so an email cannot promise a window the server does not
  keep.
- `passwordChanged` and `securityAlert` are rendered and exported as senders,
  but **nothing sends them yet**.
- `npm run verify:email` drives all of it through a fake SMTP server on
  loopback — including a server that rejects the login, one that never answers
  and one that is gone, none of which may fail a sign-in.

Seams worth preserving:

- **`lib/contentTypes.ts` mirrors `backend/src/services/catalogTypes.ts`.**
  TMDB films, TMDB series and IGDB games all arrive in one shape, so no
  component branches on source. If a field moves there, move it here.
- **`lib/ratings.ts` is the only module that talks to the rating and watchlist
  endpoints.** It broadcasts `LIBRARY_CHANGED` after every write, so rating a
  film on a detail page updates the poster badge on the grid behind it. Use
  `onLibraryChange(handler)` — it fires once immediately, then on each change.
- **`lib/onboarding.ts` holds the genre/mood vocabulary, not the step
  components.** Those are `'use client'`; importing plain data out of a client
  module hands the server a client reference proxy, which throws at request
  time rather than build time.
- **`lib/socket.ts` owns one connection per tab.** A component-scoped socket
  would make one user look like several to the presence tracker and multiply
  every broadcast.

## The follow graph

**Every follow is a request.** Pressing Follow asks; it does not connect. There
is no public/private branch on that — `profileVisibility` governs who may *see*
your content, not who may follow, and a target's setting never decides whether
approval is needed. A single rule is why the button has three states everywhere
instead of three states on some profiles and two on others.

The edges live in their own collection (`Follow`), not in arrays on the user.
An array can hold a member but not a *state*, and this needs `pending`; it also
grows a popular account's document without bound, so their profile read drags
their whole follower list along. `User.followers` / `following` survive as
**confirmed-only mirrors** maintained beside the edge writes, because existing
feed and messaging code reads them.

```
POST   /api/users/:id/follow-request   → { status: 'requested' | 'following' }
POST   /api/users/:id/accept-follow    → { status: 'following' }
POST   /api/users/:id/decline-follow   → { status: 'declined' }
DELETE /api/users/:id/follow           → { status: 'not_following' }
GET    /api/users/me/follow-requests   → { requests, total, nextCursor }
```

`:id` is always **the other person** — on accept and decline it names the
requester, and the recipient comes from the session. There is no id a caller can
supply that makes them the target of someone else's request.
`POST /api/users/:id/follow` and `/api/follow-requests/:id/accept|decline`
predate this and still work; the latter pair is addressed by *edge* id, which is
what lets a notification card resolve the exact request it was raised for rather
than the newest one from that person.

- **`services/social.ts` owns every transition.** Controllers validate and
  translate errors; they never write an edge, a counter or a notification
  themselves. Two implementations of "accept a follow" is two sets of counters
  to drift, which is what `notificationController` used to be.
- **`createFollow` raises its own notification, inside the edge's
  transaction.** A controller that also called `notify()` counted the row twice
  and left the bell permanently one ahead of the list.
- **All four writes are idempotent.** A double-tapped Follow reports the current
  state as a success, and cancelling twice still answers `not_following` —
  ending up in the state you asked for is what the user meant.
- **Counters are denormalized and `$inc`d beside every edge write.**
  `countDocuments()` on render gets slow exactly when an account gets popular.
  `followerCount` counts **accepted edges only**: showing a pending request as a
  follower would leak that someone asked. `scripts/reconcileCounters.ts` repairs
  drift.
- **A decline is silent and reversible.** The requester is never told — saying
  so is hostile and creates pressure to ask again — and the edge is deleted so
  they may ask later. The `FollowRequest` document is kept as history. Stopping
  someone permanently is what blocking is for.
- **Cancelling deletes the recipient's notification; declining keeps it**,
  marked `actionState: 'declined'`. A withdrawn request must leave nothing to
  act on, but a card the user just answered has to stay where their finger was.
- **`withPairWrite` serializes a pair's transitions** so the flow is correct on
  standalone Mongo, where `SUPPORTS_TRANSACTIONS=false` and `withTxn` is a
  passthrough.

On the client, `lib/users.ts` and `lib/notifications.ts` are the only modules
that call these routes, and both announce through `lib/socialEvents.ts` after a
write. `onNotificationsChange` is what keeps the navbar bell honest when a
request is answered somewhere else on the page — without a subscriber the badge
only corrects itself on the next poll.

The queue lives on **its own screen**, `/notifications/requests`, reached from a
single collapsed row at the top of `/notifications` and from your own profile.
A request is the one notification that is a task, and a queue of twelve inlined
above the feed buries everything else on the page rather than surfacing itself.
`FollowRequests.tsx` exports both halves — `FollowRequestsSummary` for the row
and `FollowRequestsList` for the screen — over **one hook**, so the row's count
and the screen's list cannot disagree about how many are waiting.

The feed still renders its own card per request, with the same Accept and
Decline: `aggregate.ts` never collapses `follow_request` into a group, because
that would hide an action behind a tap. Both surfaces resolve through the same
endpoint, so whichever is used the other settles from the server.
`verify:follow` covers the whole flow against a real database.

## Messaging

The thread is four components, not one. `Thread` owns data, sockets and scroll;
`MessageGroup` owns everything that appears once per *turn* rather than once per
message; `Composer` owns input and attachment; `VoiceNote` owns playback.
`lib/messageGroups.ts` holds the grouping rules as plain data so they are
testable without a renderer — in a flat map over messages, "one avatar per
group" degenerates into index arithmetic.

- **Consecutive messages from one sender within 5 minutes are one group.** A
  group also breaks on a calendar-day change, which is not redundant: two
  messages four minutes apart can still straddle midnight, and without the check
  the date divider lands *inside* a group instead of between two.
- **Avatar, sender name and timestamp render once per group**, and the avatar
  aligns to the group's *last* message. Every other incoming row reserves its
  width so the bubbles above stay flush instead of stepping left.
- **Corner radii carry the grouping**: 16px on the outer corners of the leading
  and trailing bubbles, 4px where bubbles meet. That is what makes a stack read
  as one utterance rather than three unrelated cards.
- **`.bubble` dimming must use `filter`, not `opacity`.** `.bubble` runs `msgIn`
  with `fill-mode: both`, so the animation's final `opacity: 1` persists and
  outranks any normal `opacity` declaration — a plain `opacity: .6` on a failed
  bubble computes to 1 and never dims.
- **A failed send keeps its place** at 60%, with a retry beneath it. It is never
  removed from the list.
- **The DM composer is `.chat-*`, the advisor's is `.composer`.** They were one
  set of rules and are now two, deliberately: the two screens have different
  measures and different chrome, and sharing meant every DM change silently
  restyled the advisor.

A message is **text, a photo or a voice note** — `kind` on the `Message` model
says which, and it is stored rather than inferred. A renderer that branches on
`mediaUrl != null` cannot tell a photo from a recording, and every kind added
later makes that guess worse.

Media is uploaded to Cloudinary and only the URL is stored; Mongo holds the
record of the conversation, never the bytes. Both paths travel as a **base64
data URL on the JSON body**, the same transport `POST /api/users/me/photo`
already uses — no multipart dependency, and the payload is pattern-checked
before a byte reaches Cloudinary.

- **The media data URL must never go through `clean()`.** `sanitizeText` strips
  `data:` as an active URI scheme, which is right for prose and fatal here: it
  would empty every upload before it was read. Only the text branch is
  user-authored prose, so only it is sanitised.
- **Voice notes upload with `resource_type: 'video'`.** Cloudinary has no
  separate audio bucket. As `'raw'` the bytes store but the duration and the
  streaming URL are both lost.
- **`mediaDuration` is measured server-side, not claimed by the client.** A
  MediaRecorder webm carries no duration in its header, so the browser reads
  `audio.duration` as `Infinity` until the clip is played through. Cloudinary
  probes the file at upload, and that number is what the player trusts.
- **Message media gets no deterministic `public_id`.** Avatars do, so a
  replacement overwrites in place — doing the same here would make each new
  photo silently overwrite the last one in the thread.
- **The mutual-follow gate and the rate limit both run before the upload.** A
  check that runs afterwards has already paid for the request it was meant to
  prevent. Attachments are capped per user (20/min, 200/hour) while text is
  not: text costs a document, media costs storage and egress on an account with
  no revenue behind it — the same reasoning that makes `AI_FREE_DAILY_MESSAGES`
  load-bearing.
- **`previewFor()` supplies the inbox row and the email preview.** A media
  message has no text, so without it the inbox renders a blank row.
- Recording needs a **secure context** — `getUserMedia` is unavailable on plain
  http outside localhost. The composer hides the mic where it cannot work
  rather than offering a dead button.
- **A recording is previewed before it is sent, and kept when sending fails.**
  Stop shows it with Discard and Send; a failed upload keeps it with the reason
  and Try again. It is never thrown away because a request failed.
- **A voice note carries a `clientId`, one per recording, sent on every
  attempt.** A retry after a lost response returns the message already stored
  — no second bubble, no second upload. The lookup runs before the rate limit
  and the upload; the unique partial index `senderId_1_clientId_1` is the race
  guard, and `scripts/migrate-message-client-id-index.ts --apply` creates it
  in production (autoIndex is off) **before** the frontend that sends ids.
- **The player's fallback is AAC, then MP3.** Cloudinary makes an `.m4a` copy
  *at upload* (`eager_async`) for anything that is not already MP4/AAC.
  iOS Simulator Safari reads Cloudinary's MP3 copy as 0.0006s long, and a copy
  transcoded on first request comes back without byte ranges, which iPhone
  Safari needs before it will play audio. Safari records MP4/AAC, Chrome
  WebM/Opus; the server accepts both and every browser tested plays both.
- **Microphone failures say which one it was** — denied (with the iPhone
  setting), no device, or in use by another app (`micMessage` in
  `useRecorder.ts`). The recorder also measures loudness so a silent clip can
  be flagged; an unmeasurable level counts as *heard*, never as silence.

A thread is identified by **`pairKey`** — both user ids, sorted, joined with
`:` — and the unique index lives there, never on `participants`.
`participants_1` used to be `unique`, on the belief that with the array stored
sorted it made each *pair* unique. A unique index on an array field is unique
per **element**, so every user could be in exactly one conversation, ever, and
the first message to a second person 500'd. The key is derived from
`participants` in a `pre('validate')` hook so the two cannot disagree;
`participants_1` survives, not unique, because the inbox queries it.

- **New code before the migration breaks existing threads, not just new ones.**
  This is the non-obvious part. Every lookup is by `pairKey`, which no
  conversation written before it has, so against an unmigrated database an
  *existing* thread opens empty and every send into it 500s — the create
  collides on the old unique index and the retry, looking by key, finds
  nothing. Deploying without the migration is worse than not deploying.
  `scripts/migrate-conversation-pair-key.ts --apply` runs **before** the new
  code serves traffic: stop the app, migrate, start. DEPLOY.md has the steps.
- `verify:pairkey` asserts that breakage as well as the fix, so the ordering
  claim is tested rather than remembered.

### Deleting, and clearing

Deletion has exactly **two** outcomes, and everything else is a bulk
application of them — never a third rule:

- **for me** sets `deletedFor[]`, per viewer. The other copy is untouched and
  the other person is told nothing.
- **for everyone** tombstones: `deletedForEveryone`, content fields cleared,
  the document kept so counters and cached lists stay coherent. Sender only,
  and only inside `DELETE_WINDOW_MS` (48h).

**Consent is the only thing that widens who may apply them.** "Clear chat for
both of you" is not a third outcome and not a third scope: it is a request the
other participant answers. On acceptance, for-me is applied for **both** people
and for-everyone's content wipe is applied to every message before the
request's cutoff — **the other person's messages included, and with no 48h
window.** The sender-only rule and the window both exist to stop one person
rewriting shared history alone; agreement is what lifts them, and nothing else
may. There is no path in this codebase by which one person erases another
person's messages on their own, and there must not be one.

**There is no undo.** An accepted clear wipes the content from Mongo and
destroys the media on Cloudinary; there is nothing to restore from, by design.
The confirm step on *accepting* is the only guard — not the request, which can
be withdrawn. Do not add a restore, a grace period that secretly keeps the
content, or an accept that skips the confirm.

`DELETE /api/messages/:userId/history` applies those two to a whole
conversation. It reuses the same predicates, the same window and the same
`recomputePreview` / `releaseThreadUnread` / `retractMessage` helpers — there is
no second implementation of "what deletion means", and adding one is how the two
paths start disagreeing about what a thread looks like afterwards.

- **The second scope is called "Delete my recent messages", not "clear for
  everyone".** It retracts only what *I* sent, inside the window, so it
  routinely leaves most of the thread standing. A label promising an empty
  conversation and delivering a thinned one is a broken promise discovered
  *after* the irreversible step, and no explanatory copy underneath rescues it.
  The name states the outcome; the note states the limits.
- **The response carries `{ cleared, retracted, skippedTooOld }` and the UI says
  so** — "12 messages deleted, 3 too old". A silent partial reads as a bug, or
  worse, as older messages having gone when they have not.
- **Clear-for-me leaves Cloudinary alone.** The other person still has the
  message, so the asset is still in use. Clear-for-everyone destroys the media,
  throttled at concurrency 4 *after* the response — a stranded asset is a
  sweep-up job, a clear that 500s because Cloudinary was slow is a thread the
  user was told they could not tidy.
- **A stranded asset is recorded, never only logged.** `destroyMedia` returns
  an outcome, and every `stranded` one — Cloudinary unconfigured or erroring, no
  derivable id, `MEDIA_DESTROY_DRYRUN` — is appended to `orphaned-media.json`
  (`services/strandedMedia.ts`; `ORPHANED_MEDIA_FILE` overrides the path) and
  logged as a `stranded media: {…}` line. All three destroy paths go through
  `destroyOrRecord`. The file is on the API host's disk, which Railway does not
  keep across deploys, so the log line is the durable copy. An id outside
  `velvet/messages/` is `refused` and deliberately **not** recorded: that list
  exists to be swept, and must never name an avatar. `testEnv.ts` points every
  verify run at a temp file — the retractions in `verify:clear` and
  `verify:messages` strand fixture media, and would otherwise write fake ids
  into the real list.
- **The notification card is retracted once, not once per message**, because
  message notifications dedupe to one card per sender — and it is found by
  **every** cleared id (`retractMessageCards`), because the card holds that
  sender's *newest* message id. Retracting by a single id, the oldest, is what
  "Delete my recent messages" used to do, and it left "Alice sent you a message"
  standing over a thread of tombstones whenever more than one went. A card
  pointing at a message that survives the clear stays.
- Every socket event through `emitEach` carries **`withUserId`**, the other
  participant from that recipient's point of view. The per-message events can
  reconcile by `messageId` and ignore it; a clear has no message id, and the
  open thread is keyed by the other person rather than by `conversationId`.
- **The thread reloads rather than patching** after a clear. A bulk change is
  the one case where replaying it into local state means re-deriving, on the
  client, exactly the rules the server has just finished applying.
- **An empty per-viewer preview is the whole answer.** `conversations` must not
  fall back field by field from `lastFor` to the shared `lastMessageAt` /
  `lastSenderId` — an empty entry stores `at: null`, `senderId: null`, and a `??`
  fallback made a thread cleared for me sort by the hidden message and read
  "You: Say hello".

#### Clearing for both of you

```
POST   /api/messages/:userId/clear-request          → { request }       ask
DELETE /api/messages/:userId/clear-request          → { status }        withdraw
POST   /api/messages/:userId/clear-request/accept   { requestId }       agree
POST   /api/messages/:userId/clear-request/decline  { requestId }       keep
```

`:userId` is always the other person, as in the follow graph. The request id on
accept and decline pins the answer to the request that was on screen, so one
withdrawn and re-made in between cannot be accepted by accident.

- **It is a gate, not a deletion path.** Acceptance calls the same
  `hideForViewers` that clear-for-me calls and the same `tombstone` that "Delete
  my recent messages" calls, plus the same preview, unread and card helpers.
  `ClearRequest` holds the gate and, once resolved, the record: who asked, who
  agreed, when, how far back, how many.
- **The cutoff is stamped when the request is made**, and acceptance clears
  `createdAt < cutoff` — never up to the moment of accepting. Anything sent while
  the request waits survives: it was not part of what either person agreed to.
  Strictly less-than, because a message the requester could have seen was
  rendered before they pressed; one sharing the millisecond cannot have been
  seen, and on an irreversible write the tie goes to the message surviving.
- **One pending request per conversation is a partial unique index** —
  `{ conversationId: 1 }`, unique, `partialFilterExpression:
  { status: { $eq: 'pending' } }`. A plain unique index would be
  `participants_1` again: right for the first request, then every later request
  on that thread 11000s forever, and no single-request test would notice. It is
  also the race guard when both people ask at once. `autoIndex` is off in
  production, so `migrate-clear-request-index.ts --apply` runs before the deploy.
- **A request reads `accepted` only after every write has landed.** Accepting
  first *claims* it — `acceptingSince` set on the still-`pending` document, in
  one `findOneAndUpdate` whose filter is the whole authorisation — and a
  withdraw, a decline or a second accept will not act on a request with a live
  claim, so a withdraw racing an accept is never carried out and answers 409
  rather than `none`. Then: hide for both, the bookkeeping, the content wipe
  **last** (it is the write that erases the media handles), and only then
  `pending → accepted`. A failure releases the claim and leaves the request
  pending; accepting again is the recovery, and every write is idempotent. A
  claim older than `ACCEPT_LEASE_MS` (10 min) belongs to an attempt that died
  without releasing it and holds nothing — generous on purpose, because a lease
  that lapses mid-accept lets a withdraw through against a thread being wiped.
- **What a failed acceptance already did stays done**: the messages are hidden
  from both, and whatever was wiped is wiped. Media is destroyed only after the
  request reads accepted — except for a message whose wipe had already landed
  when the attempt failed. Its handle is gone from Mongo, so a retry would never
  see it; it is destroyed (or recorded) at once. Media of a message not yet
  wiped keeps its handle for the retry, and if Mongo cannot say which is which,
  every asset is recorded and none destroyed. A destroy that fails *after* a
  successful acceptance is recorded like any other and cannot un-accept it.
- **Asking is capped per person, per thread** — 3 an hour, 5 a day
  (`CLEAR_REQUEST_LIMITS`, through `services/rateLimit`, keyed on the
  conversation). Withdrawing takes the card away, so ask-and-withdraw in a loop
  would otherwise ping one person for as long as someone liked, through a
  feature built on consent. Per thread so the cap sits between two people: it
  does not block an honest ask elsewhere, and the other participant keeps their
  own allowance. Only an ask that would create a request counts — a 404, 409 or
  422 raises no card and costs nothing — and losing the create race refunds.
- **Declining is silent**, like a follow decline: the requester is sent no
  event, and withdrawing answers `none` whether the request was declined or
  never existed, so it cannot be used to detect a decline. Every resolution
  withdraws the recipient's `clear_request` card. That card has no Accept of
  its own — accepting is irreversible, and its confirm lives in the thread.
- **Unread is recounted, not zeroed** (`recountThreadUnread`). A message that
  arrived while the request waited still stands and may still be unread;
  zeroing would erase it. Clear-for-me uses the same count, which is zero there.
- **Each side is sent `message:cleared` with `scope: 'me'` and a `requestId`** —
  from each side, that is what happened to their view. Requests and withdrawals
  send `clear:changed`, which carries no state; the thread reloads.
- **The other person sees one line, not silence and not a tombstone per
  message**: "You and Saman cleared this chat · 10 Sep", from the latest
  accepted request, and the inbox row reads "Chat cleared", dated at acceptance,
  while nothing in it is visible. Telegram's silent disappearance was rejected
  because a conversation that vanishes with no trace reads as a bug or an
  intrusion.

**Known limit — the inbox reads the newest 200 conversations.** `conversations`
sorts in Mongo on the shared `lastMessageAt`, then **re-sorts in JS** on the
per-viewer `lastFor` time, because a Map field cannot be indexed for a sort and
every row displays the per-viewer value. Clearing makes the gap between the two
visible, which is why the re-sort exists. The `.limit(200)` is still on the
shared field: in principle a viewer with more than 200 threads could have one
whose per-viewer time would have placed it on screen dropped before the re-sort
runs. It is a **safe upper bound, not a correctness hole**: reaching it needs
more than 200 conversations *and* enough clearing that a thread's per-viewer
time outranks 200 shared ones, and the failure is a row ordered late or missing
from an already-overfull list — never wrong content, a wrong preview or a wrong
unread count, all of which are computed per viewer. Fixing it means storing a
sortable per-viewer timestamp, which is a schema change with no user behind it
yet. Do not rediscover this as a bug.

`npm run verify:clear` covers both scopes against a real database — including a
message backdated past the window, which cannot be created over the API.
`npm run verify:clearboth` covers clearing for both over real HTTP and real
sockets: asking and declining change nothing, a decline sends the requester
nothing, a second request after a decline is allowed, acceptance empties both
threads (the other person's messages and a 72h-old one included), both
sidebars and badges, the live update to the other window, stranded media
recorded to a temp file, a message sent while waiting surviving, a new message
afterwards, the ask cap (refused at the fourth ask-and-withdraw in an hour,
without touching the other person or another thread), an acceptance failing
before and after the wipe and then retried, a held request refusing a withdraw,
a decline and a second accept, and the migration's dry run, apply and re-run.

---

# KNOWN GAP: there is no delete-account endpoint

Nothing in the API deletes a user. Every account that has ever gone away went
away **by hand in the database**, which leaves every reference to it in place —
and the references are what the product reads, not the user row.

The symptom is a direct-message thread whose other participant no longer
exists. `GET /api/messages/:userId` 404s on the missing user, so does
`POST .../send`, and the inbox drops the row (`conversations` discards a thread
with nobody to show) — so the conversation is unreachable from the UI but its
URL still resolves. The thread then renders as an *empty* conversation, which
is why `Thread` must set `canMessage` to false and explain itself when the load
fails: `canMessage` starts optimistically true so the composer does not flash
shut, and for a while nothing set it back on failure, so a dead thread offered
a working-looking composer and every send died silently at the same 404.

**`scripts/cleanup-orphans.ts` repairs the wreckage; it is not the missing
feature.** Dry run by default, `--apply` to write. It covers orphaned
conversations and their messages, messages with no surviving conversation, and
dangling `Follow` edges, then recomputes the follower/following mirrors — in
that order, because `reconcileCounters.ts` derives counts from the edges and
would otherwise write a count that faithfully includes deleted people. It
*reports* every other orphan without touching it, and writes stranded
Cloudinary ids to `orphaned-media.json` rather than destroying them.

**A correct deletion has to decide, per collection, between erasing and
reassigning** — and that decision is the actual work, not the deleting:

| What | Why it is not obvious |
| --- | --- |
| `conversations` + `messages` | The other participant's copy is **their** record of a conversation they had. Erasing it edits someone else's history; keeping it leaves their thread pointing at a ghost. A tombstoned "Deleted account" participant is probably right, which means the *user row* cannot simply vanish. |
| `follows` (both directions) | Must go, or the edges resurrect a phantom follower and every counter derived from them is wrong. |
| `followrequests` | Kept as history today, deliberately. History about someone who no longer exists is worthless, so this is the one place deletion is uncontroversial. |
| `blocks` | Both directions. A block by a deleted account is unenforceable; a block *of* one is pointless. |
| `followerCount` / `followingCount` / `followers[]` / `following[]` | On every account that referenced them. Recomputed from the edges *after* the edges go, never before. |
| `notifications` | Both `userId` (theirs, delete) and `fromUserId` (other people's cards *about* them — these are visible to live users and must be removed, not left rendering a missing name). Then `unreadNotificationCount` is wrong and needs recomputing. |
| `ratings` | The review body is public content other users have replied to and liked. `likes[]` and `replies[].userId` on **other people's** reviews also reference the leaver. Deleting a review silently removes replies that were not theirs. |
| `watchlistitems`, `aichatmessages`, `feedcaches`, `userstats`, `userneighbors` | Purely personal; delete outright. `userneighbors` additionally names this user in *other* people's vectors, so those need recomputing or they recommend from a ghost. |
| Cloudinary | The avatar and every message photo and voice note. Storage is billed and nothing else will ever reference them, so they must be destroyed — but only after the message documents are gone, and never for a message the tombstone decision says to keep. |
| Sessions | `tokenVersion` must be bumped, or a JWT signed before the deletion stays valid for up to seven days against a user row that no longer exists. |

Until someone builds it: **do not delete a user directly in the database.** If
one has to go, run `cleanup-orphans.ts` afterwards and `reconcileCounters.ts`
after that, and expect the tombstone question above to still be unanswered.

## Conventions

- Server components by default; `'use client'` where state, storage or the
  socket is needed. Anything reading `useSearchParams` needs a `Suspense`
  boundary.
- Scores always render through `formatScore()` — one decimal everywhere, so
  `8` must not print as `8`.
- Stats show **real figures**. `0` is a real value and prints as `0`; the `—`
  placeholder is only for values that genuinely don't exist yet. Never
  substitute the mockup's demo numbers (247 / 618 / 3.8).
- Detail links always go through `hrefFor(type, id)` — routes are per-type.
- `contentId` is a **string** throughout; TMDB and IGDB ids only coincide by
  accident, so the real key is the `(type, id)` pair.
- Optimistic writes (save, follow, like) roll back on failure and say so.
- Every integration degrades honestly: a missing Gemini key gives the
  advisor a "not configured" state, not a crash.

## Removed

**Watch Together is gone** — no rooms, no Agora, no playback sync. Socket.io
remains, scoped to messaging and notification pushes only: it carries message
records and typing state, never a media stream. Messages themselves may be
text, a photo or a voice note (see **Messaging** above), but that media is an
uploaded file with a URL, not a live connection — **there are no voice or video
calls**, and adding them would mean reintroducing the WebRTC/TURN infrastructure
this decision removed. Its replacement
as the social heart of the product is the AI Advisor.

**Payments are gone** — no Stripe, no checkout, no `/pro` page, no paid tier.
**Velvet is free.** Never reintroduce an upsell, a pricing page or a "Go Pro"
affordance.

`isPro` survives on the user model, but only as a flag set by hand in the
database to lift the advisor's daily cap for the operator or a trusted account.
It is not purchasable and nothing in the UI offers it.

That makes `AI_FREE_DAILY_MESSAGES` (default 25, in
`backend/src/config/env.ts`) load-bearing: with no revenue, it is the only bound
on what the model costs the person running the server. Raising it or exempting
more accounts spends real money. A **voice** question costs two calls, not one —
transcription then the answer — while still consuming one message of the
allowance.

---

# The advisor

**Gemini, behind a provider interface.** `backend/src/lib/ai/` is the only place
that knows a vendor exists:

```
lib/ai/
  provider.ts   AIProvider, the typed errors, retry/backoff, the cost log line
  advisor.ts    the prompt, [[Title]] extraction, follow-up chips — no vendor
  gemini.ts     the live provider
  anthropic.ts  retained behind the flag so the two can be diffed
  index.ts      selection + askAdvisor(); the ONLY module anything imports
```

Nothing outside that directory may import `./gemini` or `./anthropic` directly —
that is what turns a provider swap back into a code change. `AI_PROVIDER`
(`gemini` | `anthropic`, default `gemini`) chooses; anything unrecognised
resolves to Gemini rather than silently falling back to the retired provider.

- **Model is pinned, never a `-latest` alias** (`GEMINI_MODEL`, default
  `gemini-3.6-flash`). An alias moves the model under a running deployment and
  the first sign is changed answers.
- **More pinned models catch a spent quota or a stalled model**
  (`GEMINI_FALLBACK_MODEL`, a comma-separated list of exact ids, default
  `gemini-3.5-flash-lite,gemini-3.1-flash-lite`). The default used to be the
  pinned model itself, so production had **no** fallback: in December 2026
  `gemini-3.6-flash` gave no first word within 45s on direct calls while both
  lite models started in under 1.1s on the same key, and every advisor answer
  sat out the 40s deadline as "busy". The free tier's requests-per-day quota is **per
  model** — 20 on the key this ran on — so a key that has answered twenty
  questions on the pinned model is a *dead advisor for the rest of the day*,
  which is exactly how it was found: every `/api/ai/chat` returning the
  generic 502 "The advisor could not reply just now". The fallback is reached
  only on a 429 or a 503, never on a refusal or a bad request — those would
  repeat identically on another model at double the cost — it is an exact id
  rather than an alias, and `logCall` names the model that actually answered,
  so the pin's promise is kept: nothing moves silently. Once the pinned model
  reports it cannot serve, it is **skipped for the window it stated**
  (`retryDelay`, ~14h for a daily quota), so only the first request of each
  window pays for the discovery.
- **A wait longer than `MAX_BACKOFF_MS` is not retried, it is reported.** A
  per-day 429 states its window in the same field a per-minute 429 does, and
  that number is hours. Capping it at 20s and retrying twice made the user wait
  40s for a request that could not succeed before tomorrow. `retryPlan` in
  `provider.ts` owns that decision and `capacity.test.ts` holds it.
- **"Out of quota" and "briefly overloaded" are different sentences, and both
  are 503.** `capacityOutage` tells them apart by the stated window, and the
  client shows **the server's message** rather than inferring one from the
  status — answering every 503 with "the advisor is not configured" told
  everyone the server had never been set up when its model quota had simply
  run out. The per-account cap (`AI_FREE_DAILY_MESSAGES`, 25) is unrelated and
  larger than the free tier's per-model 20/day: the provider's quota can be
  spent long before any one user reaches their own.
- **`thinkingLevel: MINIMAL`.** Reasoning tokens bill at the output rate, and a
  200-word recommendation does not need deliberation. Thinking tokens are still
  added to the output count in the log so the cost line stays honest.
- **Safety thresholds are `OFF` on all four adjustable categories.** Velvet is
  about films and games; the defaults block on horror synopses, violent games
  and the plot of any crime film. `OFF` is one step past `BLOCK_NONE`.
- **A refusal is an outcome, not an error.** `AiBlockedError` → 422 with an
  `AI_BLOCKED:` marker, never a 500. It covers the whole blocking family —
  `SAFETY`, `RECITATION`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII` — not just
  `SAFETY`, and a prompt rejected before generation counts too.
- **`generateContent`, not the Interactions API.** Conversation history already
  lives in Mongo (`AIChatMessage`, ten turns replayed by the controller), so
  server-side state via `previous_interaction_id` would put history in two
  places.
- **Typed questions stream; spoken ones and the title-page opinion do not.**
  `POST /api/ai/chat/stream` answers Server-Sent Events over a POST (`accepted`,
  `delta`, `done`, `pending`, `error`), so the user's turn is on screen at once
  and words appear as they are written. `POST /api/ai/chat` is the same
  pipeline as one JSON response. The client reads the body by hand — an
  `EventSource` is GET-only.
- **The root cause of "it never answers" was the pinned model, not Velvet.**
  Traced on production in December 2026: one question took 73s, of which
  Gemini was ~72s. `gemini-3.7-flash` rejects `MINIMAL` thinking, runs at
  `LOW`, and took 9–60s to its first word; `gemini-3.6-flash` at `MINIMAL`
  starts in ~1s. Railway should run `GEMINI_MODEL=gemini-3.6-flash`. The code
  no longer depends on that being right:
- **Every Gemini answer is a hedged request** (`hedged()` in `gemini.ts`, used
  by the stream, the JSON route and transcription). If the first model has not
  started within `HEDGE_AFTER_MS` (3.5s) the next is asked *as well*, without
  cancelling the first; whichever starts first is kept and the other aborted.
  At most two calls in flight, one attempt per model, one extra round when
  every model says "busy" (never for quota), all inside `TOTAL_MS` (40s). A
  model that needed the hedge goes to the back of the line for 30 min — only
  one that needed it: demoting the fast model for a merely sluggish start hands
  the next question to a slower one. An empty answer (a silent clip) and a
  refusal are final; nothing waits on the other model after them. A broken
  stream or a 5xx moves on to the next model; a 4xx does not (it would fail
  the same way on any model).
- **Ids in `[[Title|type|id]]` are the server's alone.** `stripMarkerIds`
  removes them from replayed history and from every reply before linking:
  replayed resolved markers taught the model to write `[[Fleabag|tv|407889]]`,
  an id nothing had verified.
- **"What is this from?" — `POST /api/ai/identify`.** An image, a short video
  (≤15 MB, ≤60s; the route alone takes a 22 MB JSON body) or an Instagram
  post/reel link, plus an optional note. One model call, schema-constrained
  JSON (`lib/ai/identify.ts`), sent **one-shot, not streamed** — Gemini's
  streamed JSON broke part-way ("Incomplete JSON segment") repeatedly. Every
  candidate is looked up (`services/mediaIdentify.ts`: TMDB for films and
  series, IGDB for games, title must match and the year be within one) and
  only a match becomes a card or a link; the rest are named as unverified.
  The upload is never stored — the user turn is a label ("🖼 Screenshot — …"),
  so Retry after a reload asks for the file again.
- **A link is a caption and a thumbnail, never the video.** Instagram serves a
  public post's Open Graph tags (title, caption, a 640px image) to a
  link-preview crawler and nothing for a private, removed or made-up one, and
  never the video without a login. The prompt says exactly what the model was
  given, so it cannot claim to have watched a clip. An unreadable link calls
  no model and costs nothing. Fetching it is an SSRF surface: only Instagram
  post/reel URLs, rebuilt from the shortcode, redirects followed by hand and
  only to Instagram, the thumbnail only from `*.cdninstagram.com` /
  `*.fbcdn.net`, every read size- and time-capped.
- **A question is a `requestId`, stored before it is answered.** The client
  makes the id; the server writes the question and a `pending` answer at once,
  so a reload, a second device or a dropped connection finds the turn and the
  client polls until it lands. Retry sends the **same** id and reuses the
  stored question — one question, never two — and a double submit finds the
  turn already pending. An answer still pending after `STALE_PENDING_MS` (2
  min) is marked `interrupted` with Retry. "New conversation" moves the user to
  a fresh `aiConversationId`; older turns stay stored. Turns written before
  this have no conversation id and read as the current one.
- **Recommendations are grounded in the catalogue first**
  (`services/advisorRetrieval.ts`). A recommendation question is parsed for
  kind, genre, year and runtime limits; TMDB discover / IGDB lists and "like X"
  lookups run in parallel; rated titles are excluded and the user's genres and
  watchlist weigh the ranking; runtime is checked against real detail data and
  an unknown runtime is excluded under a stated limit. Gemini gets at most 8
  candidates and must pick from them, and **only candidates become cards or
  links** — a title it names from outside the list stays plain text. Greetings,
  follow-ups about what is on screen, verdicts on one title and anything asked
  from a title page skip retrieval. If Gemini fails after retrieval, the
  verified candidates are stored as a labelled fallback with Retry. No vector
  index: nothing measured asks for one yet.
- **There is no JSON parsed out of prose.** `extractTitles` reads `[[Title]]`
  markers from prose the chat renders inline; it is not fence-stripping and must
  not be "upgraded" to `responseSchema`, which would change the reply into a
  shape the UI cannot render and `linkTitles` cannot rewrite. `ChatOptions.json`
  + `schema` exist for any future caller that genuinely wants structured output.
- **The taste profile carries behaviour, not just declarations.** Alongside the
  onboarding answers the prompt gets what the user actually rated: loved and
  **disliked** titles with their scores, observed genre counts, the split across
  films/series/games, the watchlist, and anything part-way through. The dislikes
  are the half that was missing — without them the model can only argue from
  enthusiasm and will recommend the thing the user already told us they hated.
  Each line is **omitted when empty** rather than printed as "none yet": an
  absent line reads as no data, a present-but-empty one invites the model to
  remark on the absence. `signals()` in `advisor.ts` owns both the data and the
  instructions for using it, because a list of dislikes with no instruction is
  just more titles to recommend.
- **The advisor is told the date, and told to trust it.** `lib/ai/clock.ts`
  writes the weekday, full date and time into the system prompt, resolved in
  the **browser's** IANA zone (sent as `timeZone` on every turn), because the
  server's clock is a deployment detail and a UTC host puts a user in Istanbul
  a day out for most of the evening. Without it every "what's out now" is
  answered against the training cutoff with nothing in the reply to say so. An
  unrecognised zone falls back to UTC rather than throwing.
- **A spoken question becomes text at the edge.** `POST /api/ai/chat` accepts
  `{ kind: 'audio', media }` and transcribes it via `provider.transcribe`, so
  history replay, `[[Title]]` extraction, the follow-up chips and the stored
  turn all see an ordinary text turn. `transcribe` is optional on `AIProvider` —
  Anthropic has no audio input and omits it, and `supportsVoice` is what lets
  the UI hide the microphone instead of offering a button that can only fail.
  The Advisor screen sends `transcribeOnly: true` and puts the words in the
  field to be corrected before sending.
- **Transcribing is what a voice question pays for, once.** `transcribeOnly`
  keeps its charge — refunding it made transcription free and unbounded — and
  marks that `requestId` prepaid for 10 minutes, so sending the corrected words
  under it is not charged again. The mark is in memory: after a restart the
  send is charged normally, which can cost the user a message, never the
  operator an uncounted call.
- **One request id per clip; a retry reuses it.** The prepaid mark also keeps
  the transcript, so a retried clip whose first response was lost gets its
  words back (`repeated: true`) with no model call and no charge. A new clip
  gets a new id, so two recordings are two transcriptions, paid for once each.
- **A silent clip is refused before upload.** Asked to "reply with nothing"
  for silence, Gemini invented a sentence ("The house was filled with the smell
  of warm milk…") and the user was charged for it. The client measures loudness
  and never sends a clip that stayed silent; the prompt now asks for the
  `NO_SPEECH` sentinel (`withoutNoSpeech` in `gemini.ts`) as the second line.
- **A failed transcription keeps the clip** with Try again — except silence,
  an unreadable format and a spent allowance, which a retry cannot fix. Typing
  stays available while a clip is being written out.
- **The allowance is taken before any model call, and refunded on failure.**
  It used to be taken *after* transcription, so a clip with no speech cost the
  user nothing — true, and it also meant the quota bounded nothing at all for
  audio: anyone past their daily limit could keep posting clips, each paying
  for a full transcription and *then* getting a 429. With open signup that is
  an unbounded bill. A spend gate that runs after the spend is not a gate.
  The nicety is preserved by refunding instead, and the refund covers **every**
  failure past the point of charging — transcription throwing or timing out,
  Gemini unreachable, a safety refusal, the write failing — not just the silent
  clip, because a Gemini outage must not quietly cost every user a message per
  attempt. `verify:quota` holds that line.
- **The advisor attaches artwork, and never generates it.** A reply carries up
  to three posters on its own `media` array — resolved, not drawn. `linkTitles`
  already searches the catalogue for every `[[Title]]` marker to build the
  links, and `posterUrl` is a field of that same response, so this costs **no
  model call and no extra catalogue call**. A title that does not resolve, or
  resolves to a row with no poster, contributes nothing and the prose stands on
  its own; nothing ever invents a URL. Its own array rather than markers in the
  prose, because the text may stream one day and this cannot — it needs the
  finished reply to know which titles were named. Rendered `unoptimized`: these
  are TMDB CDN URLs, already sized and cached by TMDB, and routing them through
  next/image would bill the transformation and the bandwidth to us for artwork
  somebody else already serves well. Direct-message photos keep the optimiser —
  those are ours, on Cloudinary, at arbitrary camera-roll sizes.
- **KNOWN GAP: games do not resolve in the advisor.** `linkTitles` calls
  `tmdb.search(title, 'all')`, which returns films and series only. A
  `[[Cyberpunk 2077]]` marker therefore gets no link **and no poster** — it
  renders as a bare search link. This predates the artwork work and is not
  caused by it. Fixing it means adding an IGDB lookup to the resolution path and
  deciding how to pick between a TMDB and an IGDB hit for the same string; until
  someone does, the advisor can recommend a game in prose but cannot link or
  illustrate one.
- **`/api/ai/picks` is not a model call** and never should be — it renders on
  every home view. It is TMDB discover filtered by the user's genres.
