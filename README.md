# Room Booking GraphQL API

A GraphQL API for booking shared resources (meeting rooms, desks, projectors) with
database-enforced, concurrency-safe overlap prevention.

**Stack:** Bun + TypeScript (strict) · GraphQL Yoga (schema-first) · Prisma · PostgreSQL

See [`WALKTHROUGH.md`](./WALKTHROUGH.md) for the design write-up (the 5–10 minute
"walkthrough" deliverable) — start there if you want the *why*, not just the *how*.

## Setup

### 1. Prerequisites

- [Bun](https://bun.sh) v1.1+
- A PostgreSQL 14+ instance (a `docker-compose.yml` is included if you don't have one)

### 2. Install & configure

```bash
bun install
cp .env.example .env   # already points at the docker-compose defaults; edit if needed
```

### 3. Database

```bash
docker compose up -d          # skip if you already have Postgres running locally
bunx prisma generate
bunx prisma migrate deploy    # applies both migrations, including the overlap
                               # exclusion constraint (see WALKTHROUGH.md)
bun run db:seed               # optional: a couple of resources + bookings to poke at
```

### 4. Run

```bash
bun run dev      # http://localhost:4000/graphql  (GraphiQL UI included)
```

### 5. Test

Tests run against a **real Postgres database** (not mocks) — that's the only way to
actually exercise the exclusion constraint and prove the concurrency guarantee holds.

```bash
createdb roombooking_test     # or: docker exec -it <container> createdb -U postgres roombooking_test
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/roombooking_test?schema=public" \
  bunx prisma migrate deploy
bun test
```

(`.env.test` already points `DATABASE_URL` at `roombooking_test`; tests truncate all
tables before each test, so a single test database is reused throughout.)

## Project layout

```
prisma/
  schema.prisma              # Resource, Booking models
  migrations/
    .../migration.sql        # base schema
    .../migration.sql        # hand-written: adds the overlap exclusion constraint
  seed.ts
src/
  graphql/
    schema/schema.graphql    # SDL — source of truth for the API shape
    resolvers/index.ts
    context.ts
  lib/
    booking-service.ts       # all booking business logic lives here, resolvers stay thin
    cursor.ts                # pagination cursor encode/decode
    errors.ts
    prisma.ts                # PrismaClient singleton
  server.ts                  # Bun.serve + GraphQL Yoga
tests/
  booking-overlap.test.ts
  reschedule.test.ts
  concurrency.test.ts        # fires simultaneous conflicting requests
  availability.test.ts
  pagination.test.ts
```

## API at a glance

**Queries:** `resources`, `resource(id)`, `bookings(resourceId?, status?, from?, to?, first, after)`,
`availability(resourceId, from, to)`

**Mutations:** `createResource`, `createBooking`, `rescheduleBooking`, `cancelBooking`, `deleteBooking`

Example:

```graphql
mutation {
  createBooking(input: {
    resourceId: "…"
    title: "Sprint planning"
    startTime: "2026-09-01T09:00:00.000Z"
    endTime: "2026-09-01T09:30:00.000Z"
  }) {
    id
    status
  }
}
```

A conflicting booking returns a `BOOKING_CONFLICT` GraphQL error instead of a 200 with
partial success — see `src/lib/errors.ts`.

## A note on how this was built

This scaffold was generated with AI assistance. Before submitting, make sure you can
personally explain — without notes — these points, since they're the crux of the
assignment and the most likely follow-up questions:

- **Why the app-level check in `hasConflict()` (`booking-service.ts`) is not, by itself,
  enough to prevent double-booking under concurrent requests** — walk through the race:
  two requests both `SELECT count(*)` before either has `INSERT`ed.
- **Why the exclusion constraint closes that race** — it's checked by Postgres as part
  of the same atomic `INSERT`/`UPDATE`, so there's no window between "check" and "write."
- **The half-open interval overlap condition** `aStart < bEnd AND bStart < aEnd` and why
  it allows back-to-back bookings.
- **Why cancelling a booking doesn't need a conflict check** — it only removes a row from
  the constraint's `WHERE status = 'CONFIRMED'` partial scope, which can never conflict
  with anything.
- Re-run the concurrency test (`tests/concurrency.test.ts`) yourself and read through
  what it's actually asserting — it's the test most likely to come up in discussion.

Recommend replacing this section (and rehearsing the points above) before recording your
walkthrough — see `WALKTHROUGH.md` for a full write-up of these decisions to study from.
