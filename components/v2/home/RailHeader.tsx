/** A numbered section heading: the number in accent, the title in the display serif. */
export function RailHeader({ num, title, reason, id }: { num: number; title: string; reason?: string; id: string }) {
  return (
    <header className="v2-rail-head">
      <span className="v2-rail-num" aria-hidden>
        {String(num).padStart(2, '0')}
      </span>
      <div>
        <h2 className="v2-h2" id={id}>
          {title}
        </h2>
        {reason && <p className="v2-rail-reason">{reason}</p>}
      </div>
    </header>
  );
}
