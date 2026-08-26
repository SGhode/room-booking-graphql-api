import { describe, it, expect, beforeEach } from "vitest";
import { gql } from "./helpers";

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
const AVAILABILITY = /* GraphQL */ `
  query ($resourceId: ID!, $from: DateTime!, $to: DateTime!) {
    availability(resourceId: $resourceId, from: $from, to: $to) {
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

describe("availability", () => {
  it("returns the whole window as free when there are no bookings", async () => {
    const res = await gql<{ availability: { startTime: string; endTime: string }[] }>(
      AVAILABILITY,
      { resourceId, from: "2026-09-01T09:00:00.000Z", to: "2026-09-01T17:00:00.000Z" },
    );
    expect(res.data!.availability).toEqual([
      { startTime: "2026-09-01T09:00:00.000Z", endTime: "2026-09-01T17:00:00.000Z" },
    ]);
  });

  it("carves out a gap around a single booking", async () => {
    await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Standup",
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T11:00:00.000Z",
      },
    });

    const res = await gql<{ availability: { startTime: string; endTime: string }[] }>(
      AVAILABILITY,
      { resourceId, from: "2026-09-01T09:00:00.000Z", to: "2026-09-01T17:00:00.000Z" },
    );
    expect(res.data!.availability).toEqual([
      { startTime: "2026-09-01T09:00:00.000Z", endTime: "2026-09-01T10:00:00.000Z" },
      { startTime: "2026-09-01T11:00:00.000Z", endTime: "2026-09-01T17:00:00.000Z" },
    ]);
  });

  it("ignores cancelled bookings entirely", async () => {
    const created = await gql<{ createBooking: { id: string } }>(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Will cancel",
        startTime: "2026-09-01T10:00:00.000Z",
        endTime: "2026-09-01T11:00:00.000Z",
      },
    });
    await gql(
      /* GraphQL */ `
        mutation ($id: ID!) {
          cancelBooking(id: $id) {
            id
          }
        }
      `,
      { id: created.data!.createBooking.id },
    );

    const res = await gql<{ availability: { startTime: string; endTime: string }[] }>(
      AVAILABILITY,
      { resourceId, from: "2026-09-01T09:00:00.000Z", to: "2026-09-01T17:00:00.000Z" },
    );
    expect(res.data!.availability).toEqual([
      { startTime: "2026-09-01T09:00:00.000Z", endTime: "2026-09-01T17:00:00.000Z" },
    ]);
  });

  it("clips bookings that extend beyond the query window", async () => {
    await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "Starts before window, ends inside it",
        startTime: "2026-09-01T08:00:00.000Z",
        endTime: "2026-09-01T09:30:00.000Z",
      },
    });

    const res = await gql<{ availability: { startTime: string; endTime: string }[] }>(
      AVAILABILITY,
      { resourceId, from: "2026-09-01T09:00:00.000Z", to: "2026-09-01T17:00:00.000Z" },
    );
    expect(res.data!.availability).toEqual([
      { startTime: "2026-09-01T09:30:00.000Z", endTime: "2026-09-01T17:00:00.000Z" },
    ]);
  });

  it("returns no free slots when a booking fully covers the window", async () => {
    await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: "All day",
        startTime: "2026-09-01T00:00:00.000Z",
        endTime: "2026-09-02T00:00:00.000Z",
      },
    });

    const res = await gql<{ availability: { startTime: string; endTime: string }[] }>(
      AVAILABILITY,
      { resourceId, from: "2026-09-01T09:00:00.000Z", to: "2026-09-01T17:00:00.000Z" },
    );
    expect(res.data!.availability).toEqual([]);
  });
});
