import { GraphQLScalarType, Kind } from "graphql";
import type { GraphQLContext } from "../context";
import {
  cancelBooking,
  createBooking,
  deleteBooking,
  getAvailability,
  listBookings,
  rescheduleBooking,
} from "../../lib/booking-service";
import { validationError } from "../../lib/errors";

const DateTimeScalar = new GraphQLScalarType({
  name: "DateTime",
  description: "ISO-8601 date-time string, always UTC.",
  serialize(value) {
    if (value instanceof Date) return value.toISOString();
    if (typeof value === "string") return new Date(value).toISOString();
    throw validationError("DateTime must serialize from a Date or ISO string");
  },
  parseValue(value) {
    if (typeof value !== "string") throw validationError("DateTime must be an ISO-8601 string");
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw validationError(`Invalid DateTime: "${value}"`);
    return date;
  },
  parseLiteral(ast) {
    if (ast.kind !== Kind.STRING) throw validationError("DateTime must be a string literal");
    const date = new Date(ast.value);
    if (Number.isNaN(date.getTime())) throw validationError(`Invalid DateTime: "${ast.value}"`);
    return date;
  },
});

export const resolvers = {
  DateTime: DateTimeScalar,

  Query: {
    resources: (_: unknown, __: unknown, ctx: GraphQLContext) =>
      ctx.prisma.resource.findMany({ orderBy: { createdAt: "asc" } }),

    resource: (_: unknown, args: { id: string }, ctx: GraphQLContext) =>
      ctx.prisma.resource.findUnique({ where: { id: args.id } }),

    bookings: (
      _: unknown,
      args: {
        resourceId?: string;
        status?: "CONFIRMED" | "CANCELLED";
        from?: Date;
        to?: Date;
        first?: number;
        after?: string;
      },
    ) => listBookings(args),

    availability: (_: unknown, args: { resourceId: string; from: Date; to: Date }) =>
      getAvailability(args.resourceId, args.from, args.to),
  },

  Mutation: {
    createResource: (
      _: unknown,
      args: { input: { name: string; capacity: number } },
      ctx: GraphQLContext,
    ) => {
      if (args.input.capacity <= 0) throw validationError("capacity must be a positive integer");
      return ctx.prisma.resource.create({ data: args.input });
    },

    createBooking: (
      _: unknown,
      args: { input: { resourceId: string; title: string; startTime: Date; endTime: Date } },
    ) => createBooking(args.input),

    rescheduleBooking: (
      _: unknown,
      args: { input: { bookingId: string; startTime: Date; endTime: Date } },
    ) => rescheduleBooking(args.input),

    cancelBooking: (_: unknown, args: { id: string }) => cancelBooking(args.id),

    deleteBooking: (_: unknown, args: { id: string }) => deleteBooking(args.id),
  },

  Resource: {
    bookings: (
      parent: { id: string },
      args: { first?: number; after?: string; status?: "CONFIRMED" | "CANCELLED" },
    ) => listBookings({ resourceId: parent.id, ...args }),
  },

  Booking: {
    resource: (parent: { resourceId: string }, _: unknown, ctx: GraphQLContext) =>
      ctx.prisma.resource.findUnique({ where: { id: parent.resourceId } }),
  },
};
