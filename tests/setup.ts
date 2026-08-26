import { config } from "dotenv";
config({ path: ".env.test" });

import { beforeEach, afterAll } from "vitest";
import { prisma } from "../src/lib/prisma";

beforeEach(async () => {
  // TRUNCATE ... CASCADE + RESTART IDENTITY keeps every test isolated
  // without paying for a schema recreation per test.
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE "bookings", "resources" RESTART IDENTITY CASCADE;`,
  );
});

afterAll(async () => {
  await prisma.$disconnect();
});
