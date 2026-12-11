import { OnboardingFrame } from '@/components/onboarding/OnboardingFrame';
import { V2Theme } from '@/components/v2/V2Theme';

/**
 * The frame every onboarding step sits in: progress bar, step counter, and the
 * card the step renders into.
 *
 * A layout rather than a component each step imports, so the chrome does not
 * unmount between steps — the progress bar animates from one step to the next
 * instead of snapping.
 *
 * Onboarding takes the app's warm theme; it is not part of sign-in itself, whose
 * screens keep their own layout.
 */
export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return (
    <V2Theme>
      <OnboardingFrame>{children}</OnboardingFrame>
    </V2Theme>
  );
}
