import { Mastra } from "@mastra/core/mastra";
import { MastraCompositeStore } from "@mastra/core/storage";
import { DuckDBStore } from "@mastra/duckdb";
import { LangfuseExporter } from "@mastra/langfuse";
import { PinoLogger } from "@mastra/loggers";
import { PostgresStore } from "@mastra/pg";
import {
  MastraPlatformExporter,
  MastraStorageExporter,
  Observability,
  SensitiveDataFilter,
} from "@mastra/observability";
import { weatherAgent } from "./agents/weather-agent";
import { weatherWorkflow } from "./workflows/weather-workflow";

// Cloud SQL when deployed; docker-compose Postgres in development (see docker-compose.yml).
const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://postgres:postgres@localhost:5432/mastra";

const observabilityStore = await new DuckDBStore().getStore("observability");

export const mastra = new Mastra({
  workflows: { weatherWorkflow },
  agents: { weatherAgent },
  storage: new MastraCompositeStore({
    id: "composite-storage",
    default: new PostgresStore({ id: "mastra-storage", connectionString: databaseUrl }),
    domains: observabilityStore ? { observability: observabilityStore } : {},
  }),
  logger: new PinoLogger({ name: "Mastra", level: "info" }),
  observability: new Observability({
    configs: {
      default: {
        serviceName: "mastra",
        exporters: [
          new MastraStorageExporter(), // Persists observability events to Mastra Storage
          new MastraPlatformExporter(), // Sends to Mastra Platform if MASTRA_PLATFORM_ACCESS_TOKEN is set
          new LangfuseExporter(), // Sends to Langfuse if LANGFUSE_PUBLIC_KEY/SECRET_KEY are set; disabled otherwise
        ],
        spanOutputProcessors: [new SensitiveDataFilter()], // Redacts passwords, tokens, keys
      },
    },
  }),
});
