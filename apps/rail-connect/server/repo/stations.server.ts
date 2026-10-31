import db from "../../db";

export interface Station {
  code: string;
  name: string;
  state: string | null;
  zone: string | null;
  lat: number;
  lng: number;
  trainCount: number;
}

export interface NearbyStation {
  code: string;
  name: string;
  km: number;
}

const COLUMNS = "code, name, state, zone, lat, lng, train_count AS trainCount";

export function normaliseCode(code: string): string {
  return code.trim().toUpperCase();
}

export function stationByCode(code: string): Station | null {
  return db._db
    .query(`SELECT ${COLUMNS} FROM stations WHERE code = ?`)
    .get(normaliseCode(code)) as Station | null;
}

// LIKE treats % and _ as wildcards; a user's "%" must match a literal percent sign.
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Autocomplete: code prefix first, then name prefix, then name contains; busy stations first. */
export function suggestStations(query: string, limit = 8): Station[] {
  const q = escapeLike(query.trim());
  if (q === "") return [];
  const upper = q.toUpperCase();
  return db._db
    .query(
      `SELECT ${COLUMNS},
         CASE WHEN code = ?1 THEN 0 WHEN code LIKE ?2 THEN 1 WHEN name LIKE ?3 THEN 2 ELSE 3 END AS rank
       FROM stations
       WHERE code LIKE ?2 ESCAPE '\\' OR name LIKE ?3 ESCAPE '\\' OR name LIKE ?4 ESCAPE '\\'
       ORDER BY rank, train_count DESC, name
       LIMIT ?5`,
    )
    .all(upper, `${upper}%`, `${q}%`, `%${q}%`, limit)
    .map((row) => {
      const { rank: _rank, ...station } = row as Station & { rank: number };
      return station;
    });
}

export function topStations(limit: number): string[] {
  return (
    db._db
      .query("SELECT code FROM stations ORDER BY train_count DESC, code LIMIT ?")
      .all(limit) as {
      code: string;
    }[]
  ).map((row) => row.code);
}

export function nearbyStations(code: string): NearbyStation[] {
  return db._db
    .query(
      `SELECT s.code, s.name, n.km FROM station_neighbours n JOIN stations s ON s.code = n.b
       WHERE n.a = ? ORDER BY n.km`,
    )
    .all(normaliseCode(code)) as NearbyStation[];
}
