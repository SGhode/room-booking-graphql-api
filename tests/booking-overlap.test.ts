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
      status
      startTime
      endTime
    }
  }
`;

let resourceId: string;

beforeEach(async () => {
  const res = await gql<{ createResource: { id: string } }>(CREATE_RESOURCE, {
    input: { name: "Room A", capacity: 4 },
  });
  resourceId = res.data!.createResource.id;
});

describe("overlap prevention", () => {
  it("creates a booking on an open resource", async () => {
    const res = await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Standup",
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T11:00:00.000Z",
      },
    });
    expect(res.errors).toBeUndefined();
  });

  it("rejects a booking that overlaps an existing confirmed booking", async () => {
    await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Standup",
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T11:00:00.000Z",
      },
    });

    const overlapping = await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Design review",
        startTime: "2026-09-01T10:30:00.000Z",
        endTime: "2026-09-01T10:45:00.000Z",
      },
    });

    expect(overlapping.errors).toBeDefined();
    expect(firstErrorCode(overlapping)).toBe("BOOKING_CONFLICT");

    const count = await prisma.booking.count({ where: { resourceId } });
    expect(count).toBe(1); // the conflicting booking must not have been persisted
  });

  it("rejects when the new booking fully contains an existing one", async () => {
    await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Inner",
        startTime: "2026-09-01T10:15:00.000Z",
        endTime: "2026-09-01T10:45:00.000Z",
      },
    });
    const outer = await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Outer",
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T11:00:00.000Z",
      },
    });
    expect(firstErrorCode(outer)).toBe("BOOKING_CONFLICT");
  });

  it("allows back-to-back bookings sharing a boundary instant", async () => {
    const first = await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "First",
        startTime: "2026-09-01T09:00:00.000Z",
        endTime: "2026-09-01T10:00:00.000Z",
      },
    });
    expect(first.errors).toBeUndefined();

    const second = await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Second, starts exactly when first ends",
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T11:00:00.000Z",
      },
    });
    expect(second.errors).toBeUndefined();

    const count = await prisma.booking.count({ where: { resourceId } });
    expect(count).toBe(2);
  });

  it("allows re-booking a slot that was previously cancelled", async () => {
    const created = await gql<{ createBooking: { id: string } }>(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Will be cancelled",
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T11:00:00.000Z",
      },
    });
    const bookingId = created.data!.createBooking.id;

    await gql(
      /* GraphQL */ `
        mutation ($id: ID!) {
          cancelBooking(id: $id) {
            id
            status
          }
        }
      `,
      { id: bookingId },
    );

    const reBooked = await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Reuses the exact same slot",
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T11:00:00.000Z",
      },
    });
    expect(reBooked.errors).toBeUndefined();
  });

  it("does not let two different resources' bookings conflict with each other", async () => {
    const otherResource = await gql<{ createResource: { id: string } }>(CREATE_RESOURCE, {
      input: { name: "Room B", capacity: 2 },
    });
    const otherId = otherResource.data!.createResource.id;

    await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Room A booking",
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T11:00:00.000Z",
      },
    });

    const sameTimeOtherRoom = await gql(CREATE_BOOKING, {
      input: {
        resourceId: otherId,
        title: "Room B booking, same time",
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T11:00:00.000Z",
      },
    });
    expect(sameTimeOtherRoom.errors).toBeUndefined();
  });

  it("rejects endTime <= startTime", async () => {
    const res = await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Backwards",
        startTime: "2026-09-01T11:00:00.000Z",
        endTime: "2026-09-01T10:00:00.000Z",
      },
    });
    expect(firstErrorCode(res)).toBe("BAD_USER_INPUT");
  });

  it("returns NOT_FOUND for a booking on a nonexistent resource", async () => {
    const res = await gql(CREATE_BOOKING, {
      input: {
        resourceId: "00000000-0000-0000-0000-000000000000",
        title: "Ghost room",
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T11:00:00.000Z",
      },
    });
    expect(firstErrorCode(res)).toBe("NOT_FOUND");
  });
});
