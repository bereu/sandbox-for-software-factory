mock_provider "google" {}

variables {
  project_id                   = "test-project"
  region                       = "us-central1"
  server_service_account_email = "server@test-project.iam.gserviceaccount.com"
  runner_service_account_email = "runner@test-project.iam.gserviceaccount.com"
  cloudsql_connection_name     = "test-project:us-central1:factory"
}

run "server_uses_instance_based_billing_explicitly" {
  command = plan

  assert {
    condition     = google_cloud_run_v2_service.server.template[0].containers[0].resources[0].cpu_idle == false
    error_message = "cpu_idle must be explicitly false: ack-first background work (Mastra Channels, task dispatch) needs CPU after the HTTP response (OVERVIEW.md D7)."
  }
}

run "server_accepts_public_traffic_for_webhooks" {
  command = plan

  assert {
    condition     = google_cloud_run_v2_service.server.ingress == "INGRESS_TRAFFIC_ALL"
    error_message = "Slack/Linear webhooks must reach the service; do not restrict ingress here (protection for /internal/* is at the app layer)."
  }

  assert {
    condition     = google_cloud_run_v2_service_iam_member.server_public.member == "allUsers"
    error_message = "roles/run.invoker must be granted to allUsers, or webhook calls are rejected before the app ever verifies anything."
  }
}

run "server_is_capped_at_one_instance_until_redis_lands" {
  command = plan

  assert {
    condition     = google_cloud_run_v2_service.server.template[0].scaling[0].min_instance_count == 1
    error_message = "min_instance_count must default to 1 (OVERVIEW.md D7: avoid a cold start on Linear's 10s deadline)."
  }

  assert {
    condition     = google_cloud_run_v2_service.server.template[0].scaling[0].max_instance_count == 1
    error_message = "max_instance_count must default to 1 (OVERVIEW.md D8: multi-instance needs Redis pub/sub first)."
  }
}

run "only_the_service_mounts_cloud_sql_the_runner_never_does" {
  command = plan

  assert {
    condition     = length(google_cloud_run_v2_service.server.template[0].volumes) == 1
    error_message = "The server must mount exactly one volume (the Cloud SQL instance)."
  }

  assert {
    # `instances` is a set, not a list: it has no index to select, only membership.
    condition     = contains(google_cloud_run_v2_service.server.template[0].volumes[0].cloud_sql_instance[0].instances, "test-project:us-central1:factory")
    error_message = "The mounted Cloud SQL instance must be the connection_name passed in."
  }

  assert {
    condition     = length(google_cloud_run_v2_job.runner.template[0].template[0].containers[0].volume_mounts) == 0
    error_message = "The runner must never mount Cloud SQL: it holds no DB credentials (OVERVIEW.md D6)."
  }
}

run "runner_job_has_no_secret_backed_env_vars" {
  command = plan

  assert {
    condition     = length([for e in google_cloud_run_v2_job.runner.template[0].template[0].containers[0].env : e if length(e.value_source) > 0]) == 0
    error_message = "The runner has no secret_env equivalent; it must never read a Secret Manager value directly (OVERVIEW.md D6)."
  }
}

run "server_can_execute_the_job_with_least_privilege" {
  command = plan

  assert {
    condition     = google_cloud_run_v2_job_iam_member.server_can_run_job.role == "roles/run.invoker"
    error_message = "roles/run.invoker is the least-privileged role that still grants run.jobs.run; do not widen this to run.developer."
  }

  assert {
    condition     = google_cloud_run_v2_job_iam_member.server_can_run_job.member == "serviceAccount:server@test-project.iam.gserviceaccount.com"
    error_message = "Only the server service account should be able to start task executions."
  }
}

run "job_command_overrides_the_shared_image_to_run_the_runner_entrypoint" {
  command = plan

  assert {
    condition     = google_cloud_run_v2_job.runner.template[0].template[0].containers[0].command[0] == "bun"
    error_message = "The job must override command so the one shared image runs src/runner.ts, not the server's default command (OVERVIEW.md §5.1)."
  }
}
