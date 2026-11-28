import { Booking } from "@/src/core/models/Booking/interfaces/Booking.types";
import { BookingRepo } from "@/src/core/models/Booking/repositories/BookingRepository";
import { BookingLogic } from "@/src/core/models/Booking/utils/Booking.logic";
import { upsertItem } from "@/src/core/models/utils/upsert";
import { deepEqual } from "@/src/core/utility/deepEqual";
import { formatDateToStandard } from "@/src/utils/dateFormatter";
import { Unsubscribe } from "firebase/firestore";
import { StateCreator } from "zustand";

export interface BookingState {
    create: (booking: Booking, isAdmin?: boolean, isUpdate?: boolean) => Promise<Booking>;
    checkBookings: (id: string) => boolean;
    reset: () => void;
    fetchOfferBookings: (offerId: string, role: string) => Promise<void>;
    loadById: (bookingId: string) => Promise<void>;
    loadAll: (role: string) => Promise<void>;
    load: (userId: string) => Promise<void>;
    refresh: (userId: string | null, role: 'user' | 'admin' | 'superadmin', businessId?: string) => Promise<void>;
    subscribeToBusinessBookings: (offerId: string, businessId: string) => Promise<void>;
    unsubscribeFromBusinessBookings: (offerId: string) => void;
    subscribeToUserBookings: (userId: string) => Unsubscribe;
    deleteBooking: (bookingId: string) => Promise<void>;
    fetchAllBusinessBookings: (businessId: string) => Promise<void>;
    refreshBookingItem: (bookingId: string, offerId?: string) => Promise<Booking | null>;

    data: Booking[];
    subscriptionError: string | null;
    error: string | null;
    isLoading: boolean;
    isWriting: boolean;
    isFetching: boolean;
    userBookings: Booking[];
    offerBookings: Booking[];
    businessBookings: Booking[];

    bookingByOffer: Record<string, Booking[]>;
}

// Module-level non-reactive listener bookkeeping
const activeBusinessBookingListeners = new Map<string, Unsubscribe>();
const businessBookingListenerCounts = new Map<string, number>();

/**
 * Compares two arrays of bookings to skip redundant store sets on no-op snapshots.
 * Performs cheap checks first, then uses full deep equality so no real field updates are dropped.
 */
function areBookingsEqual(a?: Booking[], b?: Booking[]): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const itemA = a[i];
        const itemB = b[i];
        if (itemA === itemB) continue;
        if (!itemA || !itemB || itemA.id !== itemB.id) return false;
        if (!deepEqual(itemA, itemB)) {
            return false;
        }
    }
    return true;
}

export function _getBookingListenersForTesting() {
    return {
        activeListeners: activeBusinessBookingListeners,
        listenerCounts: businessBookingListenerCounts,
    };
}

const init = {
    data: [],
    userBookings: [],
    businessBookings: [],
    offerBookings: [],
    error: null,
    subscriptionError: null,
    isLoading: false,
    isWriting: false,
    isFetching: false,
    bookingByOffer: {},
};

export const bookingStoreCreator: StateCreator<BookingState, [["zustand/immer", never]]> = (set, get) => ({
    ...init,

    reset: () => {
        activeBusinessBookingListeners.forEach((unsub) => {
            try {
                unsub();
            } catch (e) {
                console.error("Error unsubscribing booking listener on reset:", e);
            }
        });
        activeBusinessBookingListeners.clear();
        businessBookingListenerCounts.clear();
        set(init);
    },

    subscribeToUserBookings: (userId: string): Unsubscribe => {
        try {
            if (get().userBookings.length === 0) {
                set({ isFetching: true, subscriptionError: null });
            }
            return BookingRepo.listenToUserBookings(userId, (bookings) =>
                set({
                    userBookings: bookings,
                    isFetching: false,
                }),
            );
        } catch (error) {
            console.error("Error subscribing to user bookings: ", error);
            set({ subscriptionError: "Failed to subscribe to user bookings", isFetching: false });
            throw error;
        }
    },

    subscribeToBusinessBookings: async (offerId: string, businessId: string) => {
        if (!offerId || !businessId) {
            return;
        }

        // If listener is already active, increment reference count and return immediately without calling set()
        if (activeBusinessBookingListeners.has(offerId)) {
            const currentCount = businessBookingListenerCounts.get(offerId) || 0;
            businessBookingListenerCounts.set(offerId, currentCount + 1);
            return;
        }

        try {
            set({ isFetching: true, error: null });

            const unsubscribe = BookingRepo.listenToBusinessBookings(offerId, businessId, (bookings) => {
                const currentBookings = get().bookingByOffer[offerId];
                if (areBookingsEqual(currentBookings, bookings)) {
                    return;
                }
                set((state) => ({
                    bookingByOffer: {
                        ...state.bookingByOffer,
                        [offerId]: bookings,
                    },
                }));
            });

            activeBusinessBookingListeners.set(offerId, unsubscribe);
            businessBookingListenerCounts.set(offerId, 1);
            set({ isFetching: false });
        } catch (error) {
            console.error("Error subscribing to business bookings: ", error);
            set({ error: (error as Error).message, isFetching: false });
        }
    },

    fetchAllBusinessBookings: async (businessId: string) => {
        try {
            if (get().businessBookings.length > 0 && get().businessBookings[0].business.id === businessId) {
                return;
            }

            set({ isFetching: true, error: null });

            const bookings = await BookingRepo.fetchAllBusinessBookings(businessId);

            set({
                businessBookings: bookings,
                isFetching: false,
            })
        } catch (error) {
            set({
                error: `Failed to fetch business bookings: ${(error as Error).message}`,
                isFetching: false
            });
            throw error;
        }
    },

    deleteBooking: async (bookingId: string) => {
        try {
            set({ isWriting: true, error: null });

            const booking = get().userBookings.find((b) => b.id === bookingId);

            if (!booking) {
                throw new Error("Booking not found");
            }

            if (booking.status !== 'for-reservation') {
                throw new Error("Only bookings with pending status can be deleted.");
            }

            if (booking.offer.date < new Date()) {
                throw new Error("You cannot cancel a booking for a past date.");
            }

            await BookingRepo.delete(bookingId, booking.user.id);
            set((state) => ({
                userBookings: state.userBookings.filter((b) => b.id !== bookingId),
                isWriting: false,
            }));
        } catch (error) {
            set({ isWriting: false, error: `Failed to delete booking: ${(error as Error).message}` });
            throw error;
        }
    },

    unsubscribeFromBusinessBookings: (offerId: string) => {
        const currentCount = businessBookingListenerCounts.get(offerId) || 0;
        const newCount = currentCount - 1;

        if (newCount > 0) {
            businessBookingListenerCounts.set(offerId, newCount);
            return;
        }

        businessBookingListenerCounts.delete(offerId);
        const unsubscribe = activeBusinessBookingListeners.get(offerId);
        if (unsubscribe) {
            try {
                unsubscribe();
            } catch (e) {
                console.error("Error unsubscribing from business bookings:", e);
            }
            activeBusinessBookingListeners.delete(offerId);
        }
    },

    loadAll: async (role: string) => {
        set({ isLoading: true, error: null });
        try {
            if (role !== "superadmin") {
                throw new Error("Only superadmins can fetch all bookings");
            }

            const bookings = await BookingRepo.fetchAll();
            set({ userBookings: bookings });
        } catch (error) {
            throw error;
        } finally {
            set({ isLoading: false });
        }
    },

    fetchOfferBookings: async (offerId: string, role: string) => {
        try {
            set({ isLoading: true, error: null });

            if (role !== "admin") {
                throw new Error("Only admins can fetch bookings for their offers");
            }

            const offerBookings = await BookingRepo.fetchOfferBookings(offerId);

            set({ offerBookings });
        } catch (err) {
            throw err;
        } finally {
            set({ isLoading: false });
        }
    },

    refresh: async (userId: string | null, role: 'user' | 'admin' | 'superadmin', businessId?: string) => {
        try {
            set({ isLoading: true, error: null });
            if (!userId) {
                throw new Error("User ID is required for refreshing bookings");
            }

            if (!role) {
                throw new Error("Current user's role must be provided");
            }

            let bookings: Booking[];

            if (role === 'user') {
                bookings = await BookingRepo.fetchUserBookings(userId);
            }

            if (role === 'admin') {
                if (!businessId) {
                    throw new Error("Business ID is required for refreshing bookings");
                }

                bookings = await BookingRepo.fetchAllBusinessBookings(businessId)
            }

            if (role === 'superadmin') {
                bookings = await BookingRepo.fetchAll();
            }

            set((state) => {
                if (role === 'user') {
                    state.userBookings = bookings;
                } else if (role === 'admin') {
                    state.businessBookings = bookings;
                } else if (role === 'superadmin') {
                    state.data = bookings;
                }
            })
        } catch (err) {
            throw err;
        } finally {
            set({ isLoading: false });
        }
    },

    load: async (userId: string) => {
        try {
            if (get().userBookings?.length > 0 && get().userBookings[0].user.id === userId) {
                return;
            }

            set({ isLoading: true, error: null });
            const userBookings = await BookingRepo.fetchUserBookings(userId);

            set({
                userBookings
            });
        } catch (err) {
            throw err;
        } finally {
            set({ isLoading: false });
        }
    },

    loadById: async (bookingId: string) => {
        try {
            set({ isLoading: true, error: null });

            let booking = null;

            if (get().data.length > 0) {
                console.log('[bookingStore] Searching for booking in store data...');
                booking = get().data.find((b) => b.id === bookingId) ?? null;
            }

            if (!booking) {
                console.log('[bookingStore] Booking not found in store data. Fetching from repository...');
                booking = await BookingRepo.fetchById(bookingId);
            }

            if (!booking) {
                console.log('[bookingStore] Booking not found in repository.');
                throw new Error("Booking not found");
            }

            console.log('loaded booking:', upsertItem(get().data, booking));
            set({ data: upsertItem(get().data, booking) })
        } catch (error) {
            throw error;
        } finally {
            set({ isLoading: false });
        }
    },

    create: async (booking: Booking, isAdmin = false, isUpdate = false) => {
        try {
            if (!isAdmin && !isUpdate) {
                const bookingDateStr = formatDateToStandard(booking.offer?.date);
                const existing = get().userBookings.find(
                    b => !BookingLogic.isInactiveStatus(b.status) &&
                        b.id !== booking.id &&
                        (b.offer?.id === booking.offer?.id || 
                        (bookingDateStr && formatDateToStandard(b.offer?.date) === bookingDateStr))
                );
            
                if (existing) {
                    throw new Error("You already have an active booking on this date.");
                }
            }

            set({ isLoading: true, error: null });

            const result = await BookingRepo.write(booking);

            set((state) => {
                if (isAdmin) {
                    const offerId = result.offer?.id;
                    return {
                        offerBookings: upsertItem(state.offerBookings, result),
                        businessBookings: upsertItem(state.businessBookings, result),
                        bookingByOffer: offerId ? {
                            ...state.bookingByOffer,
                            [offerId]: upsertItem(state.bookingByOffer[offerId] ?? [], result),
                        } : state.bookingByOffer,
                    };
                } else {
                    return {
                        userBookings: upsertItem(state.userBookings, result),
                    };
                }
            });

            return result;
        } catch (error) {
            set({ isLoading: false });
            throw error;
        } finally {
            set({ isLoading: false });
        }
    },

    refreshBookingItem: async (bookingId: string, offerId?: string) => {
        try {
            const updated = await BookingRepo.fetchById(bookingId);
            if (!updated) return null;

            const targetOfferId = offerId || updated.offer?.id;

            set((state) => ({
                businessBookings: upsertItem(state.businessBookings, updated),
                offerBookings: targetOfferId && state.offerBookings.some((b) => b.offer?.id === targetOfferId)
                    ? upsertItem(state.offerBookings, updated)
                    : state.offerBookings,
                bookingByOffer: targetOfferId
                    ? {
                          ...state.bookingByOffer,
                          [targetOfferId]: upsertItem(state.bookingByOffer[targetOfferId] ?? [], updated),
                      }
                    : state.bookingByOffer,
                data: upsertItem(state.data, updated),
            }));

            return updated;
        } catch (error) {
            console.error("Error refreshing booking item:", error);
            return null;
        }
    },

    checkBookings: (id: string): boolean => {
        try {
            set({ isLoading: true, error: null });

            if (get().userBookings.some((u) => u.offer.id === id)) {
                throw new Error("Already booked this offer");
            }

            set({ isLoading: false, error: null });
            return true;
        } catch (err) {
            throw err;
        } finally {
            set({ isLoading: false });
        }
    }
});