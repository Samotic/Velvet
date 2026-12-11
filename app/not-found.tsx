import { V2ButtonLink } from '@/components/v2/Button';
import { V2Nav } from '@/components/v2/V2Nav';
import { V2Theme } from '@/components/v2/V2Theme';

/** The 404, in the app's theme: what happened, and one way back. */
export default function NotFound() {
  return (
    <V2Theme>
      <V2Nav />
      <main className="v2-main v2-state-page">
        <div className="v2-state">
          <p className="v2-eyebrow">404</p>
          <h1 className="v2-h1">This page isn&rsquo;t here</h1>
          <p className="v2-body v2-muted">
            The link may be old, or the title may have left the catalogue. Everything else is where you left it.
          </p>
          <V2ButtonLink href="/">Back to Home</V2ButtonLink>
        </div>
      </main>
    </V2Theme>
  );
}
