import { state } from "@fast/core";

export interface RecentSearch {
  from: string;
  fromName: string;
  to: string;
  toName: string;
  date: string;
}

const KEEP = 5;

/** The last few journeys searched in this browser (localStorage, restored after hydration). */
export const recentSearches = state<RecentSearch[]>([], { persist: "recent-searches" });

/** Puts a search first, dropping an older one for the same pair of stations. */
export function rememberSearch(search: RecentSearch): void {
  recentSearches.value = [
    search,
    ...recentSearches.value.filter((past) => past.from !== search.from || past.to !== search.to),
  ].slice(0, KEEP);
}
