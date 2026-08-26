import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "../src/lib/prisma";
import { gql, firstErrorCode } from "./helpers";

const CREATE_RESOURCE = /* GraphQL */ `
  mutation ($input: CreateResourceInput!) {
    createResource(input: $input) {
      id
    }
  }
`;
const CREATE_BOOKING = /* GraphQL */ `
  mutation ($input: CreateBookingInput!) {
    createBooking(input: $input) {
      id
    }
  }
`;

let resourceId: string;

beforeEach(async () => {
  const res = await gql<{ createResource: { id: string } }>(CREATE_RESOURCE, {
    input: { name: "Contested Room", capacity: 4 },
  });
  resourceId = res.data!.createResource.id;
});

describe("concurrency safety", () => {
  it(
    "under N simultaneous requests for the exact same slot, exactly one succeeds",
    async () => {
      const N = 15;
      const attempts = Array.from({ length: N }, (_, i) =>
        gql(CREATE_BOOKING, {
          input: {
            resourceId,
            title: `Racer ${i}`,
            startTime: "2026-09-01T10:00:00.000Z",
            endTime: "2026-09-01T11:00:00.000Z",
          },
        }),
      );

      // Fire all requests concurrently -- this is the scenario a naive
      // "SELECT to check, then INSERT" implementation fails: every request
      // can pass the check before any of them commits their insert. Because
      // the mutation is backed by the `bookings_no_overlap_when_confirmed`
      // exclusion constraint, Postgres itself is the single source of truth
      // that decides which one wins, no matter how the requests interleave.
      const results = await Promise.all(attempts);

      const succeeded = results.filter((r) => !r.errors);
      const conflicted = results.filter((r) => firstErrorCode(r) === "BOOKING_CONFLICT");

      expect(succeeded).toHaveLength(1);
      expect(conflicted).toHaveLength(N - 1);

      const persisted = await prisma.booking.count({
        where: { resourceId, status: "CONFIRMED" },
      });
      expect(persisted).toBe(1);
    },
    20000,
  );

  it("concurrent requests for disjoint slots on the same resource all succeed", async () => {
    const N = 8;
    const attempts = Array.from({ length: N }, (_, i) =>
      gql(CREATE_BOOKING, {
        input: {
          resourceId,
          title: `Slot ${i}`,
          startTime: `2026-09-01T${String(9 + i).padStart(2, "0")}:00:00.000Z`,
          endTime: `2026-09-01T${String(10 + i).padStart(2, "0")}:00:00.000Z`,
        },
      }),
    );

    const results = await Promise.all(attempts);
    expect(results.every((r) => !r.errors)).toBe(true);

    const persisted = await prisma.booking.count({ where: { resourceId } });
    expect(persisted).toBe(N);
  });

  it(
    "concurrent reschedules of two different bookings into the same target slot: exactly one wins",
    async () => {
      const bookingA = await gql<{ createBooking: { id: string } }>(CREATE_BOOKING, {
        input: {
          resourceId,
          title: "A",
          startTime: "2026-09-01T08:00:00.000Z",
          endTime: "2026-09-01T08:30:00.000Z",
        },
      });
      const bookingB = await gql<{ createBooking: { id: string } }>(CREATE_BOOKING, {
        input: {
          resourceId,
          title: "B",
          startTime: "2026-09-01T09:00:00.000Z",
          endTime: "2026-09-01T09:30:00.000Z",
        },
      });

      const RESCHEDULE = /* GraphQL */ `
        mutation ($input: RescheduleBookingInput!) {
          rescheduleBooking(input: $input) {
            id
          }
        }
      `;
      const targetSlot = {
        startTime: "2026-09-01T15:00:00.000Z",
        endTime: "2026-09-01T16:00:00.000Z",
      };

      const [resA, resB] = await Promise.all([
        gql(RESCHEDULE, { input: { bookingId: bookingA.data!.createBooking.id, ...targetSlot } }),
        gql(RESCHEDULE, { input: { bookingId: bookingB.data!.createBooking.id, ...targetSlot } }),
      ]);

      const outcomes = [resA, resB];
      const succeeded = outcomes.filter((r) => !r.errors);
      const conflicted = outcomes.filter((r) => firstErrorCode(r) === "BOOKING_CONFLICT");

      expect(succeeded).toHaveLength(1);
      expect(conflicted).toHaveLength(1);
    },
    20000,
  );
});
