import { GraphQLError } from "graphql";

export function notFoundError(entity: string, id: string): GraphQLError {
  return new GraphQLError(`${entity} with id "${id}" was not found`, {
    extensions: { code: "NOT_FOUND" },
  });
}

export function validationError(message: string): GraphQLError {
  return new GraphQLError(message, {
    extensions: { code: "BAD_USER_INPUT" },
  });
}

export function bookingConflictError(): GraphQLError {
  return new GraphQLError(
    "This resource is already booked for part of the requested time range.",
    { extensions: { code: "BOOKING_CONFLICT" } },
  );
}

/**
 * Postgres exclusion-constraint violations surface through Prisma as
 * PrismaClientKnownRequestError P2010 (raw constraint failure) with the
 * underlying Postgres SQLSTATE 23P01 in `meta.code` / the error message.
 * This is the *authoritative* conflict signal -- the app-level pre-check
 * (see booking-service.ts) exists only to give a fast, friendly error in the
 * common case; this catch is what actually guarantees correctness under
 * concurrent requests, since it inspects the outcome of the atomic insert.
 */
export function isOverlapConstraintViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: string; message?: string };
  return (
    e.code === "P2010" &&
    typeof e.message === "string" &&
    e.message.includes("bookings_no_overlap_when_confirmed")
  );
}
