import { prisma } from "../lib/prisma";

export function createContext() {
  return { prisma };
}

export type GraphQLContext = ReturnType<typeof createContext>;
