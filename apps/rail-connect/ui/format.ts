// Pure display formatting. Times are minutes from midnight; money is integer paise.

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const rupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatMinutes(minutes: number): string {
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  return `${pad(Math.floor(wrapped / 60))}:${pad(wrapped % 60)}`;
}

export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

export function dayLabel(dayOffset: number): string {
  const extra = dayOffset - 1;
  if (extra <= 0) return "";
  return extra === 1 ? "+1 day" : `+${extra} days`;
}

export function formatRupees(paise: number): string {
  return `₹${rupees.format(Math.round(paise / 100))}`;
}

// Journey dates are calendar days (YYYY-MM-DD), so read them in UTC to avoid a timezone shift.
export function formatDate(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  return `${WEEKDAYS[date.getUTCDay()]}, ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

const INSTANT = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/** A moment in India time, such as "31 Oct, 04:05 pm". */
export function formatInstant(ms: number): string {
  return INSTANT.format(ms);
}
