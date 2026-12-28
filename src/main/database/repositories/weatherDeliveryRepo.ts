/**
 * weather_deliveries repository.
 *
 * Functions take an explicit db handle so tests can pass an in-memory DB;
 * production callers pass getConnection() — it returns the DatabaseInterface
 * directly (see connection.ts; invoiceRepo.ts does `const db = getConnection()`).
 */
import type { WeatherDaypartKey, WeatherDelivery } from "../../../shared/weatherTypes";

/**
 * Structural DB handle — only what this repo calls. WHY not better-sqlite3's
 * Database type: production passes connection.ts's DatabaseInterface (a
 * NON-exported minimal interface), which is not assignable to Database.Database;
 * typing structurally accepts both it and the raw test DB. WHY not import the
 * type from connection.ts: it isn't exported, and exporting it is out of scope.
 */
export interface DbHandle {
  prepare(sql: string): {
    run(...params: unknown[]): { lastInsertRowid: number | bigint };
    get(...params: unknown[]): unknown;
  };
}

export interface NewWeatherDelivery {
  daypartKey: WeatherDaypartKey;
  daypartDate: string;
  scriptText: string;
  deliveredPath: string;
  durationSeconds: number | null;
}

interface Row {
  id: number;
  daypart_key: string;
  daypart_date: string;
  script_text: string;
  delivered_path: string;
  duration_seconds: number | null;
  delivered_at: string;
}

const toDelivery = (r: Row): WeatherDelivery => ({
  id: r.id,
  daypartKey: r.daypart_key as WeatherDaypartKey,
  daypartDate: r.daypart_date,
  scriptText: r.script_text,
  deliveredPath: r.delivered_path,
  durationSeconds: r.duration_seconds,
  deliveredAt: r.delivered_at,
});

export const insertDelivery = (db: DbHandle, d: NewWeatherDelivery): number => {
  const res = db
    .prepare(
      `INSERT INTO weather_deliveries
         (daypart_key, daypart_date, script_text, delivered_path, duration_seconds)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(d.daypartKey, d.daypartDate, d.scriptText, d.deliveredPath, d.durationSeconds);
  return Number(res.lastInsertRowid);
};

/** Latest delivery covering (date, daypart), or null. Queries by COVERED date. */
export const getLatestDelivery = (
  db: DbHandle,
  key: WeatherDaypartKey,
  coveredDate: string
): WeatherDelivery | null => {
  const row = db
    .prepare(
      `SELECT * FROM weather_deliveries
       WHERE daypart_key = ? AND daypart_date = ?
       ORDER BY delivered_at DESC, id DESC LIMIT 1`
    )
    .get(key, coveredDate) as Row | undefined;
  return row ? toDelivery(row) : null;
};
