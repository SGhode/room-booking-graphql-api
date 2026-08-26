import { PrismaClient } from "@prisma/client";

// Bun's hot-reload during dev can otherwise spawn a fresh PrismaClient (and a
// fresh connection pool) on every reload. Cache it on globalThis so we reuse
// one instance/pool for the life of the process.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
