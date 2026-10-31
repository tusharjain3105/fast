import { state } from "@fast/core";

import type { PassengerDetails } from "../ui/rail/passenger-form";

export interface BookingDraft {
  /** The journey the draft belongs to: the booking page's URL. */
  journey: string;
  passengers: {
    name: string;
    age: string;
    gender: string;
    berthPref: PassengerDetails["berthPref"];
  }[];
}

/**
 * The passenger form being filled, kept across a reload. Session storage: names stay in this tab
 * and go when it closes, which matters on a shared or cybercafe computer.
 */
export const bookingDraft = state<BookingDraft | null>(null, {
  persist: { key: "booking-draft", storage: "session" },
});
