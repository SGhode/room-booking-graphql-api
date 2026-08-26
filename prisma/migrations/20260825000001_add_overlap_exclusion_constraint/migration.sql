-- Prisma's schema language has no concept of PostgreSQL exclusion constraints,
-- so this migration is written by hand (a standard, documented Prisma pattern:
-- `prisma migrate dev --create-only` then edit the generated empty SQL file).
--
-- This is the piece that makes overlap-prevention concurrency-safe. Without it,
-- two simultaneous requests could both pass an application-level "check for
-- conflicts" query before either has inserted its row, and both would succeed,
-- producing a double-booking. Postgres checks this constraint as part of the
-- row insert/update itself, inside the same atomic operation, so there is no
-- window for a race condition -- the second transaction gets a constraint
-- violation (Postgres error code 23P01) instead of silently corrupting data.

-- Required for the GiST index below to support an equality operator (=) on a
-- plain scalar column (resource_id) alongside a range overlap operator (&&).
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Only CONFIRMED bookings should block a time slot -- cancelled bookings must
-- free the slot back up, hence the partial WHERE clause.
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_no_overlap_when_confirmed"
  EXCLUDE USING gist (
    "resource_id" WITH =,
    tsrange("start_time", "end_time", '[)') WITH &&
  )
  WHERE (status = 'CONFIRMED');
