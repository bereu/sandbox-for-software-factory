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
import { chatAgent } from "./agents/chat-agent";
import { weatherAgent } from "./agents/weather-agent";
import { weatherWorkflow } from "./workflows/weather-workflow";

// Cloud Run sets K_SERVICE on every service revision; it is unset on a developer machine.
const onCloudRun = process.env["K_SERVICE"] !== undefined;

// Cloud SQL when deployed; docker-compose Postgres in development (see docker-compose.yml).
// Deployed, a missing DATABASE_URL fails boot instead of silently pointing at localhost (DATA-001).
const databaseUrl =
  process.env["DATABASE_URL"] ??
  (onCloudRun ? undefined : "postgresql://postgres:postgres@localhost:5432/mastra");
if (databaseUrl === undefined) {
  throw new Error("DATABASE_URL is required on Cloud Run (ADR DATA-001)");
}

// Local-only: a DuckDB file on Cloud Run is lost on every restart; Langfuse is the
// deployed trace store (DATA-001, OBS-001).
const observabilityStore = onCloudRun
  ? undefined
  : await new DuckDBStore().getStore("observability");

export const mastra = new Mastra({
  workflows: { weatherWorkflow },
  agents: { chatAgent, weatherAgent },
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
          // Local Studio traces only; deployed, spans would otherwise land in Cloud SQL.
          ...(onCloudRun ? [] : [new MastraStorageExporter()]),
          new MastraPlatformExporter(), // Sends to Mastra Platform if MASTRA_PLATFORM_ACCESS_TOKEN is set
          new LangfuseExporter(), // Sends to Langfuse if LANGFUSE_PUBLIC_KEY/SECRET_KEY are set; disabled otherwise
        ],
        spanOutputProcessors: [new SensitiveDataFilter()], // Redacts passwords, tokens, keys
      },
    },
  }),
});
