import { V2Detail } from '@/components/v2/detail/V2Detail';

/** A series. Same screen as a film — only the catalogue source differs. */
export default function SeriesPage({ params }: { params: { id: string } }) {
  return <V2Detail type="series" id={params.id} />;
}
