import { clearGuestAttempts } from './attempts';
import { clearGuestReviews } from './reviews';

/** Everything a guest did in this tab. */
export function clearGuestProgress(): void {
  clearGuestAttempts();
  clearGuestReviews();
}
