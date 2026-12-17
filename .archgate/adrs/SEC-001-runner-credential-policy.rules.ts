/// <reference path="../rules.d.ts" />

const RUNNER = "src/runner.ts";
const INDEX = "src/mastra/index.ts";
const IAM_MAIN = "infra/terraform/modules/iam/main.tf";
const RUN_MAIN = "infra/terraform/modules/run/main.tf";
const FORBIDDEN_SECRET = /\b(?:DATABASE_URL|SLACK_\w+|LINEAR_\w+|GITHUB_APP_\w+|OPENAI_API_KEY)\b/;
const RUNNER_ROLE = "roles/aiplatform.user";

function resourceBlocks(source: string): string[] {
  return source.split(/\n(?=resource\s+")/);
}

export default {
  rules: {
    "runner-reads-no-platform-secrets": {
      description: "The runner entrypoint reads no DB, platform, or vendor-model secret",
      async check(ctx) {
        const matches = (
          await Promise.all(
            [RUNNER, "src/runner/**/*.ts"].map(async (g) => ctx.grepFiles(FORBIDDEN_SECRET, g)),
          )
        ).flat();
        for (const match of matches) {
          ctx.report.violation({
            message:
              "Runner code references a DB, platform, or vendor-model secret. Generated code in the Job can read anything the runner holds (ADR SEC-001, OVERVIEW D6).",
            file: match.file,
            line: match.line,
            fix: "Move the operation to the server behind /internal/runs/:id/* and call that instead.",
          });
        }
      },
    },
    "runner-uses-in-memory-store": {
      description: "Once src/runner.ts exists, src/mastra/index.ts branches on CLOUD_RUN_JOB",
      async check(ctx) {
        if ((await ctx.glob(RUNNER)).length === 0) return;
        const index = await ctx.readFile(INDEX);
        if (!index.includes("CLOUD_RUN_JOB")) {
          ctx.report.violation({
            message: `${RUNNER} exists but ${INDEX} does not switch to InMemoryStore inside a Cloud Run Job, so the runner would try to open Postgres (ADR SEC-001, DATA-001).`,
            file: INDEX,
            fix: 'Use new InMemoryStore() when process.env["CLOUD_RUN_JOB"] is set.',
          });
        }
      },
    },
    "runner-sa-minimal-grants": {
      description: "The runner service account receives only roles/aiplatform.user",
      async check(ctx) {
        const iam = await ctx.readFile(IAM_MAIN);
        for (const block of resourceBlocks(iam)) {
          if (
            !/member\s*=\s*"serviceAccount:\$\{google_service_account\.runner\.email\}"/.test(block)
          ) {
            continue;
          }
          const role = /role\s*=\s*"([^"]+)"/.exec(block)?.[1];
          if (role !== RUNNER_ROLE) {
            const name = /resource\s+"[^"]+"\s+"([^"]+)"/.exec(block)?.[1] ?? "unknown";
            ctx.report.violation({
              message: `${name} grants ${role ?? "an unknown role"} to the runner service account. The runner may hold ${RUNNER_ROLE} only (ADR SEC-001, OVERVIEW §3.4).`,
              file: IAM_MAIN,
              fix: "Remove the grant and route the capability through the server's /internal/runs/:id/* API.",
            });
          }
        }
      },
    },
    "runner-job-no-db-or-secrets": {
      description:
        "The runner Job mounts no Cloud SQL volume and references no Secret Manager secret",
      async check(ctx) {
        const run = await ctx.readFile(RUN_MAIN);
        const job = resourceBlocks(run).find((b) =>
          b.startsWith('resource "google_cloud_run_v2_job"'),
        );
        if (job === undefined) return;
        for (const token of ["cloud_sql_instance", "secret_key_ref"]) {
          if (job.includes(token)) {
            ctx.report.violation({
              message: `google_cloud_run_v2_job.runner uses ${token}. The Job must hold no DB access and no Secret Manager secret; per-run secrets come from /internal/runs/:id/spec (ADR SEC-001).`,
              file: RUN_MAIN,
              fix: `Remove ${token} from the Job and deliver the value through the server.`,
            });
          }
        }
      },
    },
  },
} satisfies RuleSet;
