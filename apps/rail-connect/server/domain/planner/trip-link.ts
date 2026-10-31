// A planned trip in a URL: "<train>.<boardDate>.<from>.<to>" per leg, joined by "~".
export interface TripLegRef {
  train: string;
  date: string;
  from: string;
  to: string;
}

export function encodeLegs(
  legs: readonly { train: string; boardDate: string; fromCode: string; toCode: string }[],
): string {
  return legs
    .map((leg) => [leg.train, leg.boardDate, leg.fromCode, leg.toCode].join("."))
    .join("~");
}

export function decodeLegs(text: string): TripLegRef[] | null {
  const legs = text.split("~").map((part) => {
    const [train, date, from, to] = part.split(".");
    if (train === undefined || date === undefined || from === undefined || to === undefined)
      return null;
    if (
      !/^\d{4,5}$/.test(train) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !/^[A-Z0-9-]{1,8}$/.test(from) ||
      !/^[A-Z0-9-]{1,8}$/.test(to)
    ) {
      return null;
    }
    return { train, date, from, to };
  });
  return legs.length >= 2 && legs.length <= 3 && legs.every((leg) => leg !== null)
    ? (legs as TripLegRef[])
    : null;
}
