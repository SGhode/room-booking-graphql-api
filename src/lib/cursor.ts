/**
 * Cursor pagination is ordered by (startTime, id) rather than startTime alone,
 * because multiple bookings can share an identical startTime -- an
 * id-only-tiebreak keeps the ordering (and therefore pagination) stable and
 * gap/duplicate-free across pages.
 */
export interface DecodedCursor {
  startTime: Date;
  id: string;
}

export function encodeCursor(startTime: Date, id: string): string {
  return Buffer.from(`${startTime.toISOString()}|${id}`, "utf-8").toString("base64");
}

export function decodeCursor(cursor: string): DecodedCursor {
  const raw = Buffer.from(cursor, "base64").toString("utf-8");
  const [iso, id] = raw.split("|");
  if (!iso || !id) {
    throw new Error("Invalid cursor");
  }
  const startTime = new Date(iso);
  if (Number.isNaN(startTime.getTime())) {
    throw new Error("Invalid cursor");
  }
  return { startTime, id };
}
