/// <reference path="../rules.d.ts" />

const INDEX = "src/mastra/index.ts";

export default {
  rules: {
    "no-libsql-import": {
      description: "src/ never imports @mastra/libsql",
      async check(ctx) {
        const matches = await ctx.grepFiles(/from\s+["']@mastra\/libsql/, "src/**/*.ts");
        for (const match of matches) {
          ctx.report.violation({
            message:
              "@mastra/libsql is imported, but storage is Postgres. A LibSQL file is lost on every Cloud Run restart and cannot be shared between instances (ADR DATA-001).",
            file: match.file,
            line: match.line,
            fix: 'Use PostgresStore from "@mastra/pg" with DATABASE_URL; in tests use InMemoryStore.',
          });
        }
      },
    },
    "no-libsql-dependency": {
      description: "package.json does not list @mastra/libsql",
      async check(ctx) {
        const pkg = await ctx.readJSON("package.json");
        if (
          (pkg.dependencies?.["@mastra/libsql"] ?? pkg.devDependencies?.["@mastra/libsql"]) !==
          undefined
        ) {
          ctx.report.violation({
            message:
              "@mastra/libsql is listed in package.json; storage is Postgres (ADR DATA-001).",
            file: "package.json",
            fix: "Run `bun remove @mastra/libsql`.",
          });
        }
      },
    },
    "no-turso-env": {
      description: "src/ never reads TURSO_* environment variables",
      async check(ctx) {
        const matches = await ctx.grepFiles(/\bTURSO_[A-Z_]+/, "src/**/*.ts");
        for (const match of matches) {
          ctx.report.violation({
            message:
              "Turso configuration found; hosted storage is Cloud SQL Postgres (ADR DATA-001).",
            file: match.file,
            line: match.line,
            fix: "Read the connection string from DATABASE_URL instead.",
          });
        }
      },
    },
    "postgres-default-store": {
      description: "src/mastra/index.ts uses PostgresStore configured from DATABASE_URL",
      async check(ctx) {
        const index = await ctx.readFile(INDEX);
        const importsPg =
          /import\s*\{[^}]*\bPostgresStore\b[^}]*\}\s*from\s*["']@mastra\/pg["']/.test(index);
        if (!importsPg || !index.includes("DATABASE_URL")) {
          ctx.report.violation({
            message: `${INDEX} must build the default store with PostgresStore from @mastra/pg and a DATABASE_URL connection string (ADR DATA-001).`,
            file: INDEX,
            fix: 'new PostgresStore({ id: "mastra-storage", connectionString: process.env["DATABASE_URL"] ?? "<local docker URL>" })',
          });
        }
      },
    },
  },
} satisfies RuleSet;
