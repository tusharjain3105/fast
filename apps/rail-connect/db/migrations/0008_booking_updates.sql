-- Bookings whose passengers a step changed (promotions), waiting to be told so their open
-- pages refresh. Filled inside the step's transaction, emptied by the step's effect.
CREATE TABLE IF NOT EXISTS booking_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pnr TEXT NOT NULL
);
