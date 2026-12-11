/// <reference path="../rules.d.ts" />

const MODULE_MARKER_GLOB = "infra/terraform/modules/*/main.tf";
const ENV_MARKER_GLOB = "infra/terraform/envs/*/main.tf";
const CLOUD_RUN_RESOURCE = /resource\s+"google_cloud_run_v2_(?:service|job)"/;

function dirOf(mainTfPath: string): string {
  return mainTfPath.replace(/\/main\.tf$/, "");
}

export default {
  rules: {
    "module-has-version-pin": {
      description:
        "Every infra/terraform/modules/*/ and envs/*/ directory has a versions.tf pinning required_version and the google provider",
      async check(ctx) {
        const markers = [
          ...(await ctx.glob(MODULE_MARKER_GLOB)),
          ...(await ctx.glob(ENV_MARKER_GLOB)),
        ];
        await Promise.all(
          markers.map(async (marker) => {
            const dir = dirOf(marker);
            const versionsFiles = await ctx.glob(`${dir}/versions.tf`);
            const versionsFile = versionsFiles[0];
            if (versionsFile === undefined) {
              ctx.report.violation({
                message: `${dir} has no versions.tf. Every module and env must pin required_version and the google provider version (ADR INFRA-001).`,
                file: marker,
                fix: `Add ${dir}/versions.tf with a terraform { required_version = ">= 1.9"; required_providers { google = { source = "hashicorp/google"; version = "~> 8.12" } } } block.`,
              });
              return;
            }
            const versions = await ctx.readFile(versionsFile);
            const hasRequiredVersion = versions.includes("required_version");
            const hasGoogleProvider = versions.includes('"hashicorp/google"');
            if (!hasRequiredVersion || !hasGoogleProvider) {
              ctx.report.violation({
                message: `${versionsFile} is missing ${!hasRequiredVersion ? "required_version" : '"hashicorp/google" in required_providers'} (ADR INFRA-001).`,
                file: versionsFile,
                fix: 'versions.tf must declare both `required_version` and `required_providers.google.source = "hashicorp/google"`.',
              });
            }
          }),
        );
      },
    },

    "module-has-hermetic-tests": {
      description: "Every infra/terraform/modules/*/ directory has a tests/*.tftest.hcl suite",
      async check(ctx) {
        const markers = await ctx.glob(MODULE_MARKER_GLOB);
        await Promise.all(
          markers.map(async (marker) => {
            const dir = dirOf(marker);
            const tests = await ctx.glob(`${dir}/tests/*.tftest.hcl`);
            if (tests.length === 0) {
              ctx.report.violation({
                message: `${dir} has no tests/*.tftest.hcl. Every module needs a hermetic mock_provider test suite (ADR INFRA-001, mirroring GEN-004 for infra code).`,
                file: marker,
                fix: `Add ${dir}/tests/<name>.tftest.hcl using mock_provider "google" {} (and any other provider the module uses).`,
              });
            }
          }),
        );
      },
    },

    cloud_run_image_has_ignore_changes: {
      description:
        "A file defining google_cloud_run_v2_service/job also contains a lifecycle ignore_changes block (file-level heuristic, not a per-resource HCL parse)",
      async check(ctx) {
        const matches = await ctx.grepFiles(CLOUD_RUN_RESOURCE, "infra/terraform/**/*.tf");
        const files = [...new Set(matches.map((m) => m.file))];
        await Promise.all(
          files.map(async (file) => {
            const ignoreChanges = await ctx.grep(file, /ignore_changes/);
            if (ignoreChanges.length === 0) {
              ctx.report.violation({
                message: `${file} defines a google_cloud_run_v2_service or google_cloud_run_v2_job but has no ignore_changes anywhere in the file. A future deploy workflow's image updates will be reverted by the next terraform apply (ADR INFRA-001).`,
                file,
                fix: "Add lifecycle { ignore_changes = [template[0].containers[0].image] } (service) or [template[0].template[0].containers[0].image] (job) to the resource.",
              });
            }
          }),
        );
      },
    },
  },
} satisfies RuleSet;
