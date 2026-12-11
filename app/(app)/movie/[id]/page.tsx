import { V2Detail } from '@/components/v2/detail/V2Detail';

/** A film. Series and games use the same screen with a different type. */
export default function MoviePage({ params }: { params: { id: string } }) {
  return <V2Detail type="movie" id={params.id} />;
}
