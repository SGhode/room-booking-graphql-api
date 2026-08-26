import { describe, it, expect, beforeEach } from "vitest";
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
const RESCHEDULE = /* GraphQL */ `
  mutation ($input: RescheduleBookingInput!) {
    rescheduleBooking(input: $input) {
      id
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

describe("rescheduleBooking", () => {
  it("moves a booking to a free slot", async () => {
    const created = await gql<{ createBooking: { id: string } }>(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Standup",
        startTime: "2026-09-01T09:00:00.000Z",
        endTime: "2026-09-01T09:30:00.000Z",
      },
    });
    const id = created.data!.createBooking.id;

    const res = await gql<{ rescheduleBooking: { startTime: string; endTime: string } }>(
      RESCHEDULE,
      {
        input: {
          bookingId: id,
          startTime: "2026-09-01T14:00:00.000Z",
          endTime: "2026-09-01T14:30:00.000Z",
        },
      },
    );
    expect(res.errors).toBeUndefined();
    expect(res.data!.rescheduleBooking.startTime).toBe("2026-09-01T14:00:00.000Z");
  });

  it("excludes the booking's own current slot from the conflict check (no-op reschedule succeeds)", async () => {
    const created = await gql<{ createBooking: { id: string } }>(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Standup",
        startTime: "2026-09-01T09:00:00.000Z",
        endTime: "2026-09-01T09:30:00.000Z",
      },
    });
    const id = created.data!.createBooking.id;

    // "Reschedule" to a slightly shifted but still self-overlapping window --
    // without self-exclusion this would incorrectly conflict with itself.
    const res = await gql(RESCHEDULE, {
      input: {
        bookingId: id,
        startTime: "2026-09-01T09:00:00.000Z",
        endTime: "2026-09-01T09:45:00.000Z",
      },
    });
    expect(res.errors).toBeUndefined();
  });

  it("rejects a reschedule that would collide with a different booking", async () => {
    await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Fixed meeting",
        startTime: "2026-09-01T14:00:00.000Z",
        endTime: "2026-09-01T15:00:00.000Z",
      },
    });
    const movable = await gql<{ createBooking: { id: string } }>(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Movable",
        startTime: "2026-09-01T09:00:00.000Z",
        endTime: "2026-09-01T09:30:00.000Z",
      },
    });
    const id = movable.data!.createBooking.id;

    const res = await gql(RESCHEDULE, {
      input: {
        bookingId: id,
        startTime: "2026-09-01T14:30:00.000Z",
        endTime: "2026-09-01T15:30:00.000Z",
      },
    });
    expect(firstErrorCode(res)).toBe("BOOKING_CONFLICT");
  });

  it("allows rescheduling to be exactly back-to-back with another booking", async () => {
    await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Fixed",
        startTime: "2026-09-01T14:00:00.000Z",
        endTime: "2026-09-01T15:00:00.000Z",
      },
    });
    const movable = await gql<{ createBooking: { id: string } }>(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Movable",
        startTime: "2026-09-01T09:00:00.000Z",
        endTime: "2026-09-01T09:30:00.000Z",
      },
    });
    const id = movable.data!.createBooking.id;

    const res = await gql(RESCHEDULE, {
      input: {
        bookingId: id,
        startTime: "2026-09-01T13:00:00.000Z",
        endTime: "2026-09-01T14:00:00.000Z", // ends exactly when "Fixed" starts
      },
    });
    expect(res.errors).toBeUndefined();
  });

  it("rejects rescheduling a cancelled booking", async () => {
    const created = await gql<{ createBooking: { id: string } }>(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "To cancel",
        startTime: "2026-09-01T09:00:00.000Z",
        endTime: "2026-09-01T09:30:00.000Z",
      },
    });
    const id = created.data!.createBooking.id;

    await gql(
      /* GraphQL */ `
        mutation ($id: ID!) {
          cancelBooking(id: $id) {
            id
          }
        }
      `,
      { id },
    );

    const res = await gql(RESCHEDULE, {
      input: {
        bookingId: id,
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T10:30:00.000Z",
      },
    });
    expect(firstErrorCode(res)).toBe("BAD_USER_INPUT");
  });
});
