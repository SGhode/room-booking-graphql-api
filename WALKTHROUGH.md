# Design Walkthrough

This covers the decisions the assignment is actually testing for. Read this, then speak
to it in your own words for the Loom/Jam recording — don't just read it aloud.

## 1. The core problem: overlap prevention under concurrency

The requirement in one sentence: two CONFIRMED bookings for the same resource must never
overlap, but back-to-back bookings and reuse of cancelled slots must both work.

### Half-open intervals

Booking periods are `[startTime, endTime)` — start inclusive, end exclusive. Two
intervals `[aStart, aEnd)` and `[bStart, bEnd)` overlap iff:

```
aStart < bEnd  AND  bStart < aEnd
```

If booking A ends at 10:00 and booking B starts at 10:00, then `bStart < aEnd` is
`10:00 < 10:00`, which is false — so they're correctly treated as non-overlapping. This
one condition is what makes back-to-back bookings "just work" without a special case.

### Why an app-level check isn't enough

The obvious first implementation:

```ts
const conflict = await prisma.booking.count({ where: { /* overlap condition */ } });
if (conflict > 0) throw new Error("conflict");
await prisma.booking.create({ ... });
```

This is correct for a single request, but under concurrency it's a classic
check-then-act race:

1. Request A runs the `count()` query → sees 0 conflicts.
2. Request B runs the `count()` query → *also* sees 0 conflicts (A hasn't inserted yet).
3. Both A and B insert. Now the resource is double-booked.

No amount of "checking more carefully" fixes this in application code — the check and
the write are two separate round-trips to the database, and anything can interleave
between them. This needed a solution enforced *inside* a single atomic database
operation.

### The fix: a PostgreSQL exclusion constraint

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_no_overlap_when_confirmed"
  EXCLUDE USING gist (
    "resource_id" WITH =,
    tsrange("start_time", "end_time", '[)') WITH &&
  )
  WHERE (status = 'CONFIRMED');
```

An exclusion constraint is like a `UNIQUE` constraint, but instead of "no two rows can
have equal values," it says "no two rows can have values that satisfy this operator" —
here, `=` on `resource_id` and `&&` (range overlap) on the booking's time range. Postgres
checks this as part of the `INSERT`/`UPDATE` itself, using the same index (a GiST index,
hence `btree_gist` for the equality half), so there's no gap between checking and
writing — the database *is* the lock.

The `WHERE (status = 'CONFIRMED')` clause is a partial constraint: only confirmed
bookings participate, so cancelling a booking removes it from consideration entirely, and
its slot becomes bookable again with no special-case code.

I verified this behaves correctly with raw SQL directly against Postgres before wiring it
into the app (worth doing yourself too — `psql` is faster to iterate against than the
whole GraphQL layer):

```sql
-- 10:00-11:00, confirmed
INSERT INTO bookings (...) VALUES (..., '10:00', '11:00', 'CONFIRMED', ...);

-- back-to-back, starts exactly at 11:00 -> succeeds
INSERT INTO bookings (...) VALUES (..., '11:00', '12:00', 'CONFIRMED', ...);

-- overlaps the first booking -> fails with:
-- ERROR: conflicting key value violates exclusion constraint "bookings_no_overlap_when_confirmed"
INSERT INTO bookings (...) VALUES (..., '10:30', '10:45', 'CONFIRMED', ...);
```

### So why does `booking-service.ts` still have an app-level check?

`hasConflict()` still runs before the insert, but purely as a UX nicety — it lets us
return a clean, friendly `BOOKING_CONFLICT` GraphQL error in the overwhelming majority of
requests (the non-racing case) without needing to parse a raw Postgres error message. It
does **not** provide the correctness guarantee. The `catch` block that inspects
`isOverlapConstraintViolation()` — which detects Postgres error `23P01` surfaced through
Prisma as `P2010` — is what handles the case where two requests raced past the app-level
check simultaneously; the loser gets its constraint violation translated into the same
friendly error. Both requests still get a fast, correct answer; only the DB constraint
decides who actually wins.

This is proven directly in `tests/concurrency.test.ts`: 15 requests fire
`Promise.all`-simultaneously for the exact same slot, and the test asserts exactly 1
succeeds and 14 get `BOOKING_CONFLICT` — with only 1 row ever actually persisted. A mock
can't prove this; it has to hit a real database.

## 2. Rescheduling

Same conflict check, with the booking's own current row excluded (`id: { not: bookingId }`
in the `WHERE`) so a booking never "conflicts with itself." Concurrency safety works the
same way: the exclusion constraint's `UPDATE`-time check is what actually decides the
outcome if two reschedules race for the same target slot
(`tests/concurrency.test.ts` covers this too).

## 3. Cursor pagination

Ordered by `(startTime, id)` rather than `startTime` alone. Multiple bookings can share
an identical `startTime`, and pagination purely by `startTime` would then be ambiguous —
you could skip or repeat rows depending on where a page boundary happened to fall among
tied rows. Adding `id` as a tiebreaker makes the ordering total (no ties), which is what
keyset pagination needs to be gap-free and duplicate-free across pages. The cursor is
just `base64(startTime + "|" + id)`, decoded back into a `WHERE (startTime, id) > (?, ?)`
clause — a standard keyset-pagination shape, not a `LIMIT/OFFSET`.

## 4. Availability

`availability(resourceId, from, to)` returns the *free* gaps in a window, not the
bookings. It fetches confirmed bookings overlapping `[from, to)` (already ordered and
non-overlapping with each other, thanks to the constraint), then walks them once,
emitting the gap before each booking and clipping to the query window at both ends. O(n)
in the number of bookings in range, no need to merge overlapping ranges since the DB
already guarantees there aren't any.

## 5. Indexing

- `@@index([resourceId, startTime])` — supports "bookings for resource X ordered by
  startTime" (the pagination query) and the `Resource.bookings` field resolver.
- `@@index([resourceId, status, startTime, endTime])` — supports the overlap
  pre-check and the availability query, which both filter on resource + status + a time
  range.
- The exclusion constraint's own GiST index does double duty as the enforcement
  mechanism *and* an index that could accelerate range-overlap lookups if needed later.

## 6. What I'd do with more time

- Rate limiting / auth were out of scope for the brief but would be the obvious next
  layer for a real deployment.
- The availability query currently loads all bookings in range into memory to walk them;
  fine at this scale, would push the gap computation into SQL with `LEAD()` for very
  high-volume resources.
- Optimistic concurrency (a `version` column) as an alternative to relying solely on the
  constraint, if the product ever needs "tell the user *why* their reschedule lost" richer
  than a flat conflict error.
