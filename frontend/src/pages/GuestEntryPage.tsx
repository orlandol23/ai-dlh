import { useEffect } from 'react';
import { Navigate } from 'react-router';
import { useAuthStore } from '@/store/authStore';

const FIRST_LESSON_PATH = '/module/1';

/**
 * /demo — opens guest mode straight on the first sample lesson, so one link
 * takes someone without a wallet from a README or a CV into the product.
 * A visitor who already has a wallet session goes to their own dashboard.
 */
export const GuestEntryPage = () => {
  const { isAuthenticated, isGuest, startGuestSession } = useAuthStore();

  useEffect(() => startGuestSession(), [startGuestSession]);

  if (!isAuthenticated) return null;
  return <Navigate to={isGuest ? FIRST_LESSON_PATH : '/dashboard'} replace />;
};
