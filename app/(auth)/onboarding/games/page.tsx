'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { StepGamer } from '@/components/onboarding/StepGamer';
import { useToast } from '@/components/Toast';
import { ApiError } from '@/lib/api';
import { saveOnboardingStep } from '@/lib/auth';

/**
 * Step 4 — "Are you a gamer?". The last step: finishing it marks step 3 on the
 * server, which is what tells the middleware gate this account is done.
 *
 * Step 3 is saved *before* the answer, so the profile update that follows
 * returns the finished user and AuthProvider writes the onboarding cookie from
 * it — Home is then reachable on the very next navigation, not only after a
 * reload.
 *
 * There is no rating requirement after this. Home works with zero ratings and
 * recommends from the genres chosen here and on the step before.
 */
export default function OnboardingGamesPage() {
  const router = useRouter();
  const toast = useToast();
  const { user, isLoading, updateProfile } = useAuth();

  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null);
  const [genres, setGenres] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  // A returning user sees what they chose before.
  useEffect(() => {
    if (isLoading || !user) return;
    if (user.gamer === true) setAnswer((a) => a ?? 'yes');
    setGenres((g) => (g.length ? g : (user.favouriteGameGenres ?? [])));
  }, [isLoading, user]);

  async function save(gamer: boolean, gameGenres: string[]) {
    setBusy(true);
    try {
      await saveOnboardingStep(3);
      await updateProfile(gamer ? { gamer, favouriteGameGenres: gameGenres } : { gamer });
      router.replace('/');
    } catch (err) {
      toast.bad(err instanceof ApiError ? err.message : 'Could not save your answer');
      setBusy(false);
    }
  }

  return (
    <StepGamer
      answer={answer}
      genres={genres}
      busy={busy}
      onAnswer={(v) => {
        setAnswer(v);
        // "No" needs nothing more: save it and go home.
        if (v === 'no') void save(false, []);
      }}
      onGenres={setGenres}
      onContinue={() => void save(true, genres)}
    />
  );
}
