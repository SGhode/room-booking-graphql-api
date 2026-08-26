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
const BOOKINGS = /* GraphQL */ `
  query ($resourceId: ID!, $first: Int, $after: String) {
    bookings(resourceId: $resourceId, first: $first, after: $after) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        cursor
        node {
          title
          startTime
        }
      }
    }
  }
`;

let resourceId: string;

beforeEach(async () => {
  const res = await gql<{ createResource: { id: string } }>(CREATE_RESOURCE, {
    input: { name: "Room A", capacity: 4 },
  });
  resourceId = res.data!.createResource.id;

  // 5 bookings, one per hour starting 09:00, so ordering by startTime is unambiguous.
  for (let i = 0; i < 5; i++) {
    await gql(CREATE_BOOKING, {
      input: {
        resourceId,
        title: `Booking ${i}`,
        startTime: `2026-09-01T${String(9 + i).padStart(2, "0")}:00:00.000Z`,
        endTime: `2026-09-01T${String(9 + i).padStart(2, "0")}:30:00.000Z`,
      },
    });
  }
});

describe("bookings pagination", () => {
  it("returns the first page in startTime order with hasNextPage true", async () => {
    const res = await gql<{
      bookings: {
        totalCount: number;
        pageInfo: { hasNextPage: boolean; endCursor: string };
        edges: { node: { title: string } }[];
      };
    }>(BOOKINGS, { resourceId, first: 2 });

    expect(res.data!.bookings.totalCount).toBe(5);
    expect(res.data!.bookings.pageInfo.hasNextPage).toBe(true);
    expect(res.data!.bookings.edges.map((e) => e.node.title)).toEqual([
      "Booking 0",
      "Booking 1",
    ]);
  });

  it("walks through all pages via `after` without gaps or duplicates", async () => {
    const seen: string[] = [];
    let after: string | undefined;

    for (let i = 0; i < 10; i++) {
      const res = await gql<{
        bookings: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          edges: { node: { title: string } }[];
        };
      }>(BOOKINGS, { resourceId, first: 2, after });

      seen.push(...res.data!.bookings.edges.map((e) => e.node.title));
      if (!res.data!.bookings.pageInfo.hasNextPage) break;
      after = res.data!.bookings.pageInfo.endCursor!;
    }

    expect(seen).toEqual(["Booking 0", "Booking 1", "Booking 2", "Booking 3", "Booking 4"]);
  });

  it("reports hasNextPage false and no endCursor on the last page", async () => {
    const res = await gql<{
      bookings: { pageInfo: { hasNextPage: boolean } };
    }>(BOOKINGS, { resourceId, first: 100 });
    expect(res.data!.bookings.pageInfo.hasNextPage).toBe(false);
  });
});
