/**
 * Multi-row inserts that D1 will actually accept.
 *
 * D1 rejects any single query carrying more than 100 bound parameters, and a
 * multi-row INSERT binds every column of every row. That ceiling is low enough
 * to be reached by ordinary league data: registering an eleven-a-side squad
 * sent 11 players x ~13 columns and failed outright with
 *
 *     D1_ERROR: too many SQL variables
 *
 * so no eleven-a-side team could be registered at all, and committing a match
 * report could fail once a game produced enough events. The rows are therefore
 * split into several statements, each safely under the cap, and handed to
 * `db.batch()` so the whole insert still lands atomically.
 *
 * The width is read from the table rather than hand-counted, because a
 * hand-counted one silently goes stale the day somebody adds a column — which
 * is exactly how a squad size that used to fit stops fitting.
 */
import { getTableColumns } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

/** One statement in a `db.batch()`. */
export type Stmt = BatchItem<"sqlite">;

/** Bound parameters D1 allows in one query. */
export const D1_MAX_BOUND_PARAMS = 100;

/**
 * How many rows of a given width fit in one statement.
 *
 * Always at least 1: a row wider than the cap cannot be split any further, so
 * it is better to send it and let D1 refuse than to loop forever here.
 */
export function rowsPerStatement(columns: number): number {
  if (columns <= 0) return 1;
  return Math.max(1, Math.floor(D1_MAX_BOUND_PARAMS / columns));
}

/** Split `rows` into groups of at most `size`. Empty in, empty out. */
export function chunkRows<T>(rows: readonly T[], size: number): T[][] {
  const step = Math.max(1, size);
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += step) out.push(rows.slice(i, i + step));
  return out;
}

/**
 * Split rows destined for `table` into groups that each fit one D1 statement.
 *
 * Drizzle binds a value for EVERY column of the table on a multi-row insert
 * (filling in defaults for the ones the caller left out), so the table's full
 * width is the honest number to divide by.
 */
export function insertGroups<T>(table: SQLiteTable, rows: readonly T[]): T[][] {
  const columns = Object.keys(getTableColumns(table)).length;
  return chunkRows(rows, rowsPerStatement(columns));
}
