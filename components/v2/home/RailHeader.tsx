import Link from 'next/link';

/** A section heading: bold title, an optional one-line reason, an optional link. */
export function RailHeader({
  title,
  reason,
  id,
  link,
}: {
  title: string;
  reason?: string;
  id: string;
  link?: { href: string; label: string };
}) {
  return (
    <header className="v2-section-head">
      <div>
        <h2 className="v2-h2" id={id}>
          {title}
        </h2>
        {reason && <p>{reason}</p>}
      </div>
      {link && (
        <Link href={link.href} className="v2-section-link">
          {link.label}
        </Link>
      )}
    </header>
  );
}
