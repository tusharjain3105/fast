/** What a passenger can raise a dispute about; TDR is the railway's ticket deposit receipt claim. */
export const DISPUTE_CATEGORIES = {
  payment_no_ticket: "Payment taken but no ticket",
  refund_missing: "Refund not received",
  wrong_charge: "Wrong charge",
  tdr_missed: "TDR: missed the train",
  tdr_ac_failure: "TDR: AC not working",
  tdr_cancelled: "TDR: train cancelled",
  service: "Service complaint",
} as const;

export type DisputeCategory = keyof typeof DISPUTE_CATEGORIES;
