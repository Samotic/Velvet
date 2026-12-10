# Running Velvet on macOS

Setup notes for running this repo on a Mac after moving it from Windows.
Checked on macOS 26 (Darwin 25.6), Apple Silicon (arm64). Nothing here changes
how the app behaves in production.

---

## 0. Before anything: `backend/.env` points at production

`backend/.env` holds the **production** Atlas connection string. Booting the API
with it is not read-only: `src/lib/db.ts` turns Mongoose `autoIndex` **on**
whenever `NODE_ENV` is not `production`, so a plain `npm run dev` builds indexes
on the production database the moment it connects. The `verify:*` scripts and
everything under `backend/scripts/` also read `MONGODB_URI` from `backend/.env`.

**Use a separate development database before you run anything in `backend/`.**

### Option A (recommended): a local MongoDB replica set

The follow, message and clear-history flows use transactions, which need a
replica set, so run a single-node one:

```bash
brew tap mongodb/brew
brew install mongodb-community
mkdir -p ~/.velvet-mongo
mongod --replSet rs0 --dbpath ~/.velvet-mongo --bind_ip 127.0.0.1 --port 27017
# once, in another terminal, the first time only:
mongosh --eval 'rs.initiate()'
```

Then in `backend/.env`:

```
MONGODB_URI=mongodb://127.0.0.1:27017/velvet-dev?replicaSet=rs0
```

If you'd rather run a plain standalone `mongod` (`brew services start
mongodb-community`), also set `SUPPORTS_TRANSACTIONS=false`.

### Option B: a separate Atlas cluster

Create a free M0 cluster in a **separate Atlas project** with its own database
user. A different database name on the production cluster is weaker, because it
shares credentials and network access with production.

### Keeping the production string

Move the production URI out of `backend/.env` into `velvet-prod-uri.txt`, which
is now git-ignored, and pass it explicitly when you mean to use it:

```bash
node scripts/verify-user.js someone@example.com --uri-file ../velvet-prod-uri.txt --expect-db velvet-prod
```

Also consider giving local development its own `JWT_SECRET`, so a token minted
on your laptop can never be valid against production.

---

## 1. Node and npm

| | Version |
| --- | --- |
| This Mac | Node 24.21.0, npm 11.19.0 |
| `backend/package.json` `engines` | `>=22 <25` |
| Production (`backend/Dockerfile`) | `node:22-slim` |
| Frontend (Next 14.2) | Node ≥ 18.17 |

Node 24 is inside the allowed range, and both packages typecheck, test and start
on it. To match production exactly, use **Node 22** through nvm:

```bash
# Install nvm (check https://github.com/nvm-sh/nvm for the current version tag)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
# open a new terminal, then:
nvm install 22
nvm use 22
nvm alias default 22
node -v   # v22.x
```

nvm's maintainers don't support the Homebrew install of nvm; use the script above.

---

## 2. Clean install

`node_modules` copied from Windows holds Windows binaries
(`@next/swc-win32-x64-msvc`, `@esbuild/win32-*`, `.cmd`/`.ps1` shims). Delete it
and reinstall from the lockfiles:

```bash
rm -rf node_modules .next && npm ci
cd backend && rm -rf node_modules && npm ci && cd ..
```

There are **no native modules to compile**. The backend uses `bcryptjs` (pure
JS), and there is no `sharp`, `bcrypt` or `canvas`. The platform binaries that
matter (`@next/swc-darwin-arm64`, `@esbuild/darwin-arm64`) install from the
lockfiles as optional dependencies.

npm 11 prints `install-scripts ... not yet covered by allowScripts` for
`esbuild`, `fsevents`, `mongodb-memory-server`, `protobufjs` and
`@google/genai`. That warning is harmless here:

- esbuild's postinstall only re-checks the binary, which is already in place.
- `mongodb-memory-server` downloads `mongod` the first time a test needs it,
  instead of at install time.

To silence it: `npm install-scripts approve esbuild mongodb-memory-server`.

---

## 3. Environment files

| File | Read by | Variables (from the `.env.example` next to it) |
| --- | --- | --- |
| `.env` (repo root) | Next.js | `NEXT_PUBLIC_API_URL` → `http://localhost:4000` locally |
| `backend/.env` | `dotenv.config()` in `backend/src/config/env.ts`, which reads **the current directory**, so always start the API from `backend/` | Required: `MONGODB_URI`. Recommended: `JWT_SECRET`, `FRONTEND_URL`, `PORT`. Optional integrations: `TMDB_READ_TOKEN` / `TMDB_API_KEY`, `IGDB_CLIENT_ID` / `IGDB_CLIENT_SECRET`, `AI_PROVIDER`, `GEMINI_API_KEY` (+ `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`), `ANTHROPIC_API_KEY` (+ `ANTHROPIC_MODEL`), `AI_FREE_DAILY_MESSAGES`, `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET`, `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_CALLBACK_URL`, `API_URL`, `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS`, `EMAIL_FROM_NAME` / `EMAIL_FROM_ADDRESS`, `RESEND_API_KEY`, `APP_URL`, `SUPPORTS_TRANSACTIONS` |

Both files are in the right folders and use LF line endings. `.env`,
`.env.local`, `.env.*` (except `.env.example`) and `velvet-prod-uri.txt` are
git-ignored.

Every integration is optional: the API boots with only `MONGODB_URI` and
reports which integrations are live on its boot line.

---

## 4. Ports

| Service | Port | Set by |
| --- | --- | --- |
| Frontend (Next dev) | **3000**, fixed | `scripts/dev.mjs`, which refuses to start rather than drift to 3001 |
| API + Socket.io | **4000** | `PORT` in `backend/.env` (defaults to 4000) |

macOS AirPlay Receiver (Control Center) listens on **5000 and 7000**. Velvet uses
neither, so there is no conflict. If you ever move the API onto 5000, turn
AirPlay Receiver off in System Settings → General → AirDrop & Handoff → AirPlay
Receiver, or pick another port.

If 3000 or 4000 is taken, both servers say so and print the command to find the
process:

```bash
lsof -nP -iTCP:3000 -sTCP:LISTEN   # then: kill <pid>
```

---

## 5. Start both servers

Do this only after `backend/.env` points at a development database (section 0).

```bash
# Terminal 1 — API
cd backend
npm run dev            # ✓ Velvet API listening on 0.0.0.0:4000

# Terminal 2 — frontend
npm run dev            # ▲ Next.js … http://localhost:3000
```

Open http://localhost:3000. You'll be sent to `/signin`, which is the auth gate
working as intended.

Google sign-in locally needs `http://localhost:4000/api/auth/callback/google`
(the value in `backend/.env`) or `…/api/auth/google/callback` registered in
Google Cloud Console. The API serves both.

---

## 6. Tools

| Tool | Needed? | Install |
| --- | --- | --- |
| Xcode Command Line Tools | Yes, for git | `xcode-select --install` (already present here via Xcode) |
| git | Yes | Comes with the Command Line Tools |
| Homebrew | Only for a local MongoDB | `/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"` (already installed) |
| nvm + Node 22 | Recommended | Section 1 |
| `mongodb-community` + `mongosh` | For a local dev database | Section 0 |
| Docker | No (only Railway builds the image) | — |

No Python, compiler toolchain or other native build dependency is needed.

---

## 7. Checks

```bash
npm run typecheck                 # frontend
cd backend && npm run typecheck   # API
cd backend && npm test            # 158 unit tests, no database needed
```

`npm run lint` at the root is **not set up**: there is no ESLint config or
dependency, so `next lint` opens its interactive setup wizard. That's the same
on every OS.

The `verify:*` scripts in `backend/` hit a real database and some write to it.
Run them only against a development database.

---

## 8. Line endings (the Windows move)

The repository stores every text file with **LF**. After the move, about 180
files in the working tree are **CRLF**, which is why `git status` showed ~183
modified files when only three had real edits. To keep this from happening
again, add `.gitattributes` at the repo root:

```
* text=auto eol=lf
```

and convert the working tree back to LF (this keeps real edits):

```bash
git ls-files -m | while IFS= read -r f; do perl -pi -e 's/\r$//' "$f"; done
git status   # only genuinely edited files should remain
```

`git config core.autocrlf` is unset on this Mac, which is correct. Leave it unset.

---

## 9. Other Windows leftovers (harmless, left as-is)

- `.claude/settings.json` and `.claude/settings.local.json` carry Claude Code
  permission entries with `C:/Users/samka/...` paths and `PowerShell(...)`
  commands. They never match anything on macOS. Prune them whenever convenient.
- `backend/scripts/verify-user.js` (untracked) shows `--uri-file C:/path/uri.txt`
  in a usage comment. Any path works there, e.g. `../velvet-prod-uri.txt`.
