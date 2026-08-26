import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createSchema } from "graphql-yoga";
import { execute, parse, type ExecutionResult } from "graphql";
import { resolvers } from "../src/graphql/resolvers";
import { createContext } from "../src/graphql/context";

const typeDefs = readFileSync(
  join(import.meta.dir, "../src/graphql/schema/schema.graphql"),
  "utf-8",
);

const schema = createSchema({ typeDefs, resolvers });

export async function gql<T = Record<string, unknown>>(
  query: string,
  variables?: Record<string, unknown>,
): Promise<ExecutionResult<T>> {
  return execute({
    schema,
    document: parse(query),
    variableValues: variables,
    contextValue: createContext(),
  }) as Promise<ExecutionResult<T>>;
}

export function firstErrorCode(result: ExecutionResult): string | undefined {
  const ext = result.errors?.[0]?.extensions;
  return typeof ext?.code === "string" ? ext.code : undefined;
}
