import { V2Detail } from '@/components/v2/detail/V2Detail';

/** A game, sourced from IGDB rather than TMDB. Same screen throughout. */
export default function GamePage({ params }: { params: { id: string } }) {
  return <V2Detail type="game" id={params.id} />;
}
