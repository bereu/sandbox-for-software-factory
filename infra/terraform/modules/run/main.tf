resource "google_cloud_run_v2_service" "server" {
  project  = var.project_id
  name     = "factory-server"
  location = var.region

  # Slack/Linear webhooks must reach this service; /internal/* is verified in app
  # code via the runner's OIDC identity token, not at the Cloud Run ingress layer
  # (OVERVIEW.md D6, §3.4) — the whole service has to accept public traffic.
  ingress = "INGRESS_TRAFFIC_ALL"

  deletion_protection = var.deletion_protection

  template {
    service_account = var.server_service_account_email

    scaling {
      min_instance_count = var.server_min_instances
      max_instance_count = var.server_max_instances
    }

    containers {
      image = var.image

      resources {
        # Explicitly false, not omitted: instance-based billing (OVERVIEW.md D7) so
        # the ack-first background work (Channels, task dispatch) keeps CPU after
        # the HTTP response returns. The provider silently treats an *omitted*
        # cpu_idle as request-based-plus-side-effects once this block exists at
        # all, so leaving it out is not equivalent to "default" — see README.md.
        cpu_idle          = false
        startup_cpu_boost = true
      }

      dynamic "env" {
        for_each = var.server_env
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.secret_env
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = env.value
              version = "latest"
            }
          }
        }
      }

      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }
    }

    volumes {
      name = "cloudsql"
      cloud_sql_instance {
        instances = [var.cloudsql_connection_name]
      }
    }
  }

  lifecycle {
    # The (future) deploy workflow updates the running image digest directly
    # (OVERVIEW.md §5.3: build once, promote the same digest); re-applying this
    # config must not revert a deployed revision back to the placeholder image.
    ignore_changes = [template[0].containers[0].image]
  }
}

resource "google_cloud_run_v2_service_iam_member" "server_public" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.server.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_run_v2_job" "runner" {
  project  = var.project_id
  name     = "factory-runner"
  location = var.region

  deletion_protection = var.deletion_protection

  template {
    template {
      service_account = var.runner_service_account_email
      max_retries     = var.job_max_retries
      timeout         = var.job_timeout

      containers {
        image   = var.image
        command = var.job_command

        dynamic "env" {
          for_each = var.job_env
          content {
            name  = env.key
            value = env.value
          }
        }
      }

      # Deliberately no volumes/volume_mounts block: the runner never gets the
      # Cloud SQL volume (OVERVIEW.md D6 — no DB credentials in the sandbox).
    }
  }

  lifecycle {
    ignore_changes = [template[0].template[0].containers[0].image]
  }
}

# Least privilege for the server to start task executions: roles/run.invoker grants
# run.jobs.run without the broader create/update/delete access of run.developer.
resource "google_cloud_run_v2_job_iam_member" "server_can_run_job" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_job.runner.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${var.server_service_account_email}"
}
