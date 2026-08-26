import type { Prisma, PrismaClient, Booking, BookingStatus } from "@prisma/client";
import { prisma } from "./prisma";
import { decodeCursor, encodeCursor } from "./cursor";
import {
  bookingConflictError,
  isOverlapConstraintViolation,
  notFoundError,
  validationError,
} from "./errors";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Two half-open intervals [aStart, aEnd) and [bStart, bEnd) overlap iff
 * aStart < bEnd AND bStart < aEnd. This is the one condition that correctly
 * allows back-to-back bookings: if aEnd === bStart, `aStart < bEnd` may hold
 * but `bStart < aEnd` is false (bStart === aEnd), so they're correctly
 * treated as non-overlapping.
 */
function assertValidRange(startTime: Date, endTime: Date) {
  if (!(endTime > startTime)) {
    throw validationError("endTime must be after startTime");
  }
}

/**
 * App-level conflict check. This is a courtesy: it lets us return a clean
 * BOOKING_CONFLICT error in the overwhelmingly common (non-racing) case
 * without relying on parsing a raw Postgres error. It is NOT what makes the
 * system concurrency-safe -- two requests can both pass this check before
 * either commits. The `bookings_no_overlap_when_confirmed` exclusion
 * constraint (see prisma/migrations/.../add_overlap_exclusion_constraint) is
 * what actually guarantees correctness: it's enforced by Postgres atomically
 * as part of the INSERT/UPDATE itself, so even a request that races past this
 * pre-check will fail at the database level, and we translate that into the
 * same friendly error in the catch block below.
 */
async function hasConflict(
  db: Db,
  resourceId: string,
  startTime: Date,
  endTime: Date,
  excludeBookingId?: string,
): Promise<boolean> {
  const count = await db.booking.count({
    where: {
      resourceId,
      status: "CONFIRMED",
      id: excludeBookingId ? { not: excludeBookingId } : undefined,
      startTime: { lt: endTime },
      endTime: { gt: startTime },
    },
  });
  return count > 0;
}

export async function createBooking(input: {
  resourceId: string;
  title: string;
  startTime: Date;
  endTime: Date;
}): Promise<Booking> {
  assertValidRange(input.startTime, input.endTime);

  const resource = await prisma.resource.findUnique({ where: { id: input.resourceId } });
  if (!resource) throw notFoundError("Resource", input.resourceId);

  try {
    return await prisma.$transaction(async (tx) => {
      if (await hasConflict(tx, input.resourceId, input.startTime, input.endTime)) {
        throw bookingConflictError();
      }
      return tx.booking.create({
        data: {
          resourceId: input.resourceId,
          title: input.title,
          startTime: input.startTime,
          endTime: input.endTime,
        },
      });
    });
  } catch (err) {
    if (isOverlapConstraintViolation(err)) throw bookingConflictError();
    throw err;
  }
}

export async function rescheduleBooking(input: {
  bookingId: string;
  startTime: Date;
  endTime: Date;
}): Promise<Booking> {
  assertValidRange(input.startTime, input.endTime);

  const existing = await prisma.booking.findUnique({ where: { id: input.bookingId } });
  if (!existing) throw notFoundError("Booking", input.bookingId);
  if (existing.status === "CANCELLED") {
    throw validationError("Cannot reschedule a cancelled booking. Create a new booking instead.");
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const conflict = await hasConflict(
        tx,
        existing.resourceId,
        input.startTime,
        input.endTime,
        existing.id, // exclude the booking being moved from its own conflict check
      );
      if (conflict) throw bookingConflictError();

      return tx.booking.update({
        where: { id: input.bookingId },
        data: { startTime: input.startTime, endTime: input.endTime },
      });
    });
  } catch (err) {
    if (isOverlapConstraintViolation(err)) throw bookingConflictError();
    throw err;
  }
}

export async function cancelBooking(id: string): Promise<Booking> {
  const existing = await prisma.booking.findUnique({ where: { id } });
  if (!existing) throw notFoundError("Booking", id);

  // Cancelling never conflicts (it only relaxes the exclusion constraint by
  // moving the row out of the WHERE status = 'CONFIRMED' partial index), so
  // no transaction/conflict-check is needed here.
  return prisma.booking.update({ where: { id }, data: { status: "CANCELLED" } });
}

export async function deleteBooking(id: string): Promise<boolean> {
  const existing = await prisma.booking.findUnique({ where: { id } });
  if (!existing) throw notFoundError("Booking", id);
  await prisma.booking.delete({ where: { id } });
  return true;
}

export interface BookingConnectionArgs {
  resourceId?: string;
  status?: BookingStatus;
  from?: Date;
  to?: Date;
  first?: number;
  after?: string;
}

export interface BookingConnectionResult {
  edges: { cursor: string; node: Booking }[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  totalCount: number;
}

/**
 * Cursor pagination ordered by (startTime, id) ascending. We fetch `first + 1`
 * rows to cheaply determine hasNextPage without a separate count query.
 */
export async function listBookings(args: BookingConnectionArgs): Promise<BookingConnectionResult> {
  const first = Math.min(Math.max(args.first ?? 20, 1), 100);

  const where: Prisma.BookingWhereInput = {
    resourceId: args.resourceId,
    status: args.status,
    ...(args.from || args.to
      ? {
          AND: [
            args.from ? { endTime: { gt: args.from } } : {},
            args.to ? { startTime: { lt: args.to } } : {},
          ],
        }
      : {}),
  };

  let cursorClause: Prisma.BookingWhereInput = {};
  if (args.after) {
    const { startTime, id } = decodeCursor(args.after);
    // Keyset pagination: strictly after (startTime, id) in ascending order.
    cursorClause = {
      OR: [
        { startTime: { gt: startTime } },
        { startTime: { equals: startTime }, id: { gt: id } },
      ],
    };
  }

  const finalWhere: Prisma.BookingWhereInput = args.after
    ? { AND: [where, cursorClause] }
    : where;

  const [rows, totalCount] = await Promise.all([
    prisma.booking.findMany({
      where: finalWhere,
      orderBy: [{ startTime: "asc" }, { id: "asc" }],
      take: first + 1,
    }),
    prisma.booking.count({ where }),
  ]);

  const hasNextPage = rows.length > first;
  const page = hasNextPage ? rows.slice(0, first) : rows;

  return {
    edges: page.map((node) => ({ cursor: encodeCursor(node.startTime, node.id), node })),
    pageInfo: {
      hasNextPage,
      endCursor: page.length > 0 ? encodeCursor(page[page.length - 1].startTime, page[page.length - 1].id) : null,
    },
    totalCount,
  };
}

export interface AvailableSlot {
  startTime: Date;
  endTime: Date;
}

/**
 * Computes the free gaps for a resource within [from, to) by walking its
 * CONFIRMED bookings (sorted, already merged since they cannot overlap
 * thanks to the DB constraint) and returning the complementary intervals.
 */
export async function getAvailability(
  resourceId: string,
  from: Date,
  to: Date,
): Promise<AvailableSlot[]> {
  if (!(to > from)) throw validationError("`to` must be after `from`");

  const resource = await prisma.resource.findUnique({ where: { id: resourceId } });
  if (!resource) throw notFoundError("Resource", resourceId);

  const bookings = await prisma.booking.findMany({
    where: {
      resourceId,
      status: "CONFIRMED",
      startTime: { lt: to },
      endTime: { gt: from },
    },
    orderBy: { startTime: "asc" },
  });

  const slots: AvailableSlot[] = [];
  let cursor = from;

  for (const booking of bookings) {
    const bStart = booking.startTime < from ? from : booking.startTime;
    if (bStart > cursor) {
      slots.push({ startTime: cursor, endTime: bStart });
    }
    if (booking.endTime > cursor) {
      cursor = booking.endTime > to ? to : booking.endTime;
    }
  }

  if (cursor < to) {
    slots.push({ startTime: cursor, endTime: to });
  }

  return slots;
}
