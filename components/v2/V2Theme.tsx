import './v2.css';
import './legacy.css';

/**
 * The scope for every v2 screen. Wraps a page's content and is the only place
 * the --v2-* tokens exist, so nothing it styles can reach /signin or /signup.
 *
 * Fonts come from the root layout (Inter, DM Serif Display, Barlow
 * Condensed), the same three sign-in uses, so v2 loads none of its own.
 */
export function V2Theme({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={`v2-theme${className ? ` ${className}` : ''}`}>{children}</div>;
}
