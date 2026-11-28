/**
 * @file book/list.tsx
 * @description Route controller for My Bookings, composing user booking/cancellation hooks,
 * offer rescheduling data, and Web browser-history view navigation.
 */

import { CreateBookingFlow } from "@/src/core/flows/CreateBookingFlow";
import { useAppNavigation } from "@/src/core/hook/navigation/useAppNavigation";
import { useBookingUserList } from "@/src/core/models/Booking/Booking";
import { useCancellationUser, useCancellationUserList } from "@/src/core/models/Cancellation/Cancellation";
import { getOffer, useOfferList } from "@/src/core/models/Offer/Offer";
import { useRescheduleUser } from "@/src/core/models/Reschedule/Reschedule";
import { useAuthHook } from "@/src/core/models/User/User";
import getSearchParam from "@/src/core/utility/getSearchParam";
import MyBookingsScreen from "@/src/features/Book/screens/MyBookings/MyBookingsScreen";
import { useMyBookingsWebNavigation } from "@/src/features/Book/screens/MyBookings/hooks/useMyBookingsWebNavigation";
import { MyBookingsView } from "@/src/features/Book/screens/MyBookings/hooks/useMyBookingsWorkflow";
import { useLocalSearchParams } from "expo-router";

/**
 * Route controller for `/book/list` rendering `MyBookingsScreen`.
 */
export default function ListBook() {
    const {
        bookingId: rawBookingId,
        view: rawView,
    } = useLocalSearchParams();
    const bookingId = getSearchParam(rawBookingId)?.trim() || undefined;
    const rawViewStr = getSearchParam(rawView);
    const parsedView: MyBookingsView | undefined = (
        rawViewStr === 'overview' ||
        rawViewStr === 'payment' ||
        rawViewStr === 'receipt' ||
        rawViewStr === 'list'
    )
        ? rawViewStr
        : undefined;
    const view: MyBookingsView = !bookingId
        ? 'list'
        : (parsedView ?? 'overview');

    const { profile } = useAuthHook();
    const onNavigateView = useMyBookingsWebNavigation();

    const {
        onBackPress,
        onSeeMoreOffersPress,
    } = useAppNavigation();

    const {
        cancelBooking,
        cancelUserRequest,
        updateCancellationReason,
        proceedToAdminCancellation,
        onRefundBooking,
        writingError: cancellationError,
    } = useCancellationUser();

    const {
        userCancellations,
        error: cancellationsListError,
    } = useCancellationUserList();

    const {
        onRescheduleBooking,
    } = useRescheduleUser();

    const {
        bookings,
        subscriptionError,
        isFetching,
        isLoading: isBookingsLoading,
    } = useBookingUserList();

    const {
        onPayOffer,
        onResubmitDocuments,
        onUpdateBookingContacts,
        onSyncBookingVerification,
        findUser,
    } = CreateBookingFlow();

    const { offers } = useOfferList();

    return (
        <MyBookingsScreen
            userBookings={bookings}
            userCancellations={userCancellations}
            isLoading={isFetching || isBookingsLoading}
            error={subscriptionError || cancellationError || cancellationsListError || undefined}
            onBackPress={onBackPress}
            onNavigateView={onNavigateView}
            onCancelBookingPress={cancelBooking}
            onWithdrawCancellation={cancelUserRequest}
            onUpdateCancellationReason={updateCancellationReason}
            onAcceptAdminCancellation={proceedToAdminCancellation}
            onRefundBookingPress={onRefundBooking}
            onResubmitDocuments={onResubmitDocuments}
            onUpdateBookingContacts={onUpdateBookingContacts}
            onRescheduleBooking={onRescheduleBooking}
            onPayOffer={onPayOffer}
            getBookOffer={getOffer}
            availableFutureOffers={offers}
            initialBookingId={bookingId}
            initialView={view}
            currentUserProfile={profile}
            onSyncBookingVerification={onSyncBookingVerification}
            onSearchUser={findUser}
            onExplorePress={onSeeMoreOffersPress}
        />
    );
}