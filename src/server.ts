import { createSchema, createYoga } from "graphql-yoga";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolvers } from "./graphql/resolvers";
import { createContext } from "./graphql/context";

const typeDefs = readFileSync(
  join(import.meta.dir, "graphql/schema/schema.graphql"),
  "utf-8",
);

const schema = createSchema({ typeDefs, resolvers });

const yoga = createYoga({
  schema,
  context: createContext,
  graphqlEndpoint: "/graphql",
});

const port = Number(process.env.PORT ?? 4000);

Bun.serve({
  port,
  fetch: yoga.fetch as (req: Request) => Response | Promise<Response>,
});

// eslint-disable-next-line no-console
console.log(`🚀 Room Booking GraphQL API ready at http://localhost:${port}/graphql`);
