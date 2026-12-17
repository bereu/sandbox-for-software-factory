/// <reference path="../rules.d.ts" />

const RUN_MAIN = "infra/terraform/modules/run/main.tf";
const RUN_VARS = "infra/terraform/modules/run/variables.tf";
const SINGLE_DEFAULTS = ["server_min_instances", "server_max_instances", "job_max_retries"];

function variableDefault(source: string, name: string): string | undefined {
  const block = new RegExp(`variable\\s+"${name}"\\s*\\{[^}]*?default\\s*=\\s*(\\S+)`).exec(source);
  return block?.[1];
}

export default {
  rules: {
    "server-instance-based-billing": {
      description: "factory-server keeps CPU allocated after the response (cpu_idle = false)",
      async check(ctx) {
        const main = await ctx.readFile(RUN_MAIN);
        if (!/cpu_idle\s*=\s*false/.test(main)) {
          ctx.report.violation({
            message: `${RUN_MAIN} does not set cpu_idle = false. With request-based billing, CPU is throttled after the ack and Mastra Channels' background turns stall (ADR ARCH-002, OVERVIEW D7).`,
            file: RUN_MAIN,
            fix: "Set resources { cpu_idle = false } on google_cloud_run_v2_service.server.",
          });
        }
      },
    },
    "server-scaling-defaults": {
      description: "server min/max instances and job max retries default to 1",
      async check(ctx) {
        const vars = await ctx.readFile(RUN_VARS);
        for (const name of SINGLE_DEFAULTS) {
          const value = variableDefault(vars, name);
          if (value !== "1") {
            ctx.report.violation({
              message: `${name} defaults to ${value ?? "nothing"}, expected 1 (ADR ARCH-002, OVERVIEW D7/D8/§4).`,
              file: RUN_VARS,
              fix: `Set default = 1 on variable "${name}", or amend ARCH-002 first.`,
            });
          }
        }
      },
    },
    "server-max-instances-not-raised": {
      description: "No env root raises server_max_instances above 1",
      async check(ctx) {
        const matches = await ctx.grepFiles(
          /server_max_instances\s*=\s*\d+/,
          "infra/terraform/envs/*/main.tf",
        );
        for (const match of matches) {
          const value = Number(/=\s*(\d+)/.exec(match.content)?.[1]);
          if (value > 1) {
            ctx.report.violation({
              message: `server_max_instances = ${value}. More than one instance needs Redis for Mastra Channels dedup, or replies are duplicated (ADR ARCH-002, OVERVIEW D8).`,
              file: match.file,
              line: match.line,
              fix: "Add Memorystore Redis and amend ARCH-002 in the same change.",
            });
          }
        }
      },
    },
  },
} satisfies RuleSet;
