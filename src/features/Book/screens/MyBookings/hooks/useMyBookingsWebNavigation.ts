/**
 * @file useMyBookingsWebNavigation.ts
 * @description Controller-only navigation hook that syncs My Bookings sub-views with Expo Router
 * stack/browser history on Web while returning undefined on Mobile so native local state stays untouched.
 */

import { router, useNavigation } from 'expo-router';
import { useCallback } from 'react';
import { Platform } from 'react-native';

import { MyBookingsNavigationRequest } from '@/src/features/Book/screens/MyBookings/hooks/useMyBookingsWorkflow';

const BOOK_LIST_PATHNAME = '/(app)/(main)/book/list' as const;

interface RouteViewParams {
    bookingId?: string;
    view?: string;
}

/**
 * Narrowly extracts bookingId and view string params from a React Navigation route's params object.
 *
 * @param params - Raw route params object from navigation state.
 * @returns Normalized bookingId and view strings when present.
 */
const getRouteViewParams = (params: Readonly<object> | undefined): RouteViewParams => {
    if (!params || typeof params !== 'object') {
        return {};
    }
    const record = params as Record<string, unknown>;
    return {
        bookingId: typeof record.bookingId === 'string' ? record.bookingId : undefined,
        view: typeof record.view === 'string' ? record.view : undefined,
    };
};

/**
 * Controller-only hook providing Web browser-history-synced view navigation for `/book/list`.
 * On Web, pushes and unwinds contiguous `/book/list` stack entries via Expo Router so browser
 * Back/Forward and page refresh work naturally across list, details, payment, and receipt views.
 * On Mobile, returns `undefined` so `useMyBookingsWorkflow` keeps its existing local state transitions.
 *
 * @returns Navigation handler on Web, or `undefined` on Mobile.
 */
export function useMyBookingsWebNavigation(): ((request: MyBookingsNavigationRequest) => void) | undefined {
    const navigation = useNavigation();

    const handleNavigateView = useCallback((request: MyBookingsNavigationRequest) => {
        const {
            view,
            bookingId,
            mode,
        } = request;

        if (mode === 'push') {
            router.push({
                pathname: BOOK_LIST_PATHNAME,
                params: bookingId ? { bookingId, view } : { view },
            });
            return;
        }

        // mode === 'return': unwind contiguous stacked /book/list entries when an earlier target view exists
        const state = navigation.getState();
        if (state && Array.isArray(state.routes) && typeof state.index === 'number') {
            const currentRoute = state.routes[state.index];
            if (currentRoute) {
                for (let i = state.index - 1; i >= 0; i--) {
                    const candidate = state.routes[i];
                    // Stop at route boundaries so we never dismiss past unrelated screens (e.g., NotificationDetail)
                    if (candidate.name !== currentRoute.name) {
                        break;
                    }

                    const candidateParams = getRouteViewParams(candidate.params);
                    const isMatchingList =
                        view === 'list' &&
                        (!candidateParams.view || candidateParams.view === 'list');
                    const isMatchingOverview =
                        view === 'overview' &&
                        candidateParams.view === 'overview' &&
                        (!bookingId || candidateParams.bookingId === bookingId);

                    if (isMatchingList || isMatchingOverview) {
                        const stepsBack = state.index - i;
                        if (stepsBack > 0) {
                            router.dismiss(stepsBack);
                            return;
                        }
                    }
                }
            }
        }

        // Deep-link or page-refresh fallback: replace in place without breaking the previous browser history entry
        if (view === 'list') {
            router.replace(BOOK_LIST_PATHNAME);
            return;
        }

        router.replace({
            pathname: BOOK_LIST_PATHNAME,
            params: bookingId ? { bookingId, view } : { view },
        });
    }, [navigation]);

    return Platform.OS === 'web' ? handleNavigateView : undefined;
}

export default useMyBookingsWebNavigation;
