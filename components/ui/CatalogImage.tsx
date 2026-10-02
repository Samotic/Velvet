import { catalogSources, type ImageVariant } from '@/lib/images';

/**
 * A poster, cover, backdrop or cast photo.
 *
 * Plain `<img>`, not `next/image`, and deliberately: these are TMDB and IGDB
 * CDN URLs — already sized, already cached, served well by someone else — so
 * routing them through the optimiser bills us the transformation and the
 * bandwidth and re-encodes a poster at q75 on the way. That was the blur. The
 * advisor's artwork already opted out with `unoptimized`; this is the same
 * decision everywhere, and `unoptimized` on `next/image` emits no `srcSet` at
 * all, which is the other half of what a sharp poster needs.
 *
 * Cloudinary and Google images keep the optimiser: those are ours, or arbitrary
 * camera-roll sizes, which is what it earns its keep on. If a URL is neither
 * TMDB's nor IGDB's it still renders here, just without a srcSet.
 *
 * `fill-img` reproduces exactly what `next/image` with `fill` set inline —
 * absolute, inset 0, 100%/100% — so every existing `object-fit: cover` rule and
 * every aspect-ratio box around it keeps working and nothing shifts.
 */
export default function CatalogImage({
  src,
  alt,
  variant,
  sizes,
  className,
  priority = false,
  loading,
  ariaHidden = false,
}: {
  src: string;
  alt: string;
  variant: ImageVariant;
  sizes: string;
  className?: string;
  /** Eager, preloaded and high priority: above the fold and worth the bandwidth. */
  priority?: boolean;
  /** Eager without the priority — visible on load, but not the page's subject. */
  loading?: 'eager' | 'lazy';
  ariaHidden?: boolean;
}) {
  const sources = catalogSources(src, variant);

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={sources?.src ?? src}
      srcSet={sources?.srcSet}
      sizes={sources ? sizes : undefined}
      alt={alt}
      className={className ? `fill-img ${className}` : 'fill-img'}
      loading={priority ? 'eager' : (loading ?? 'lazy')}
      decoding="async"
      fetchPriority={priority ? 'high' : undefined}
      draggable={false}
      aria-hidden={ariaHidden ? 'true' : undefined}
    />
  );
}
