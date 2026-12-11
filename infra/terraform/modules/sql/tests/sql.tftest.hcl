mock_provider "google" {}
mock_provider "random" {}

variables {
  project_id = "test-project"
  region     = "us-central1"
}

run "shared_core_tier_requires_enterprise_edition" {
  command = plan

  variables {
    tier = "db-f1-micro"
  }

  assert {
    condition     = google_sql_database_instance.factory.settings[0].edition == "ENTERPRISE"
    error_message = "db-f1-micro (and other shared-core tiers) only work with edition=ENTERPRISE; the v16+ default ENTERPRISE_PLUS requires a db-perf-optimized-* tier and would fail to apply."
  }
}

run "dev_defaults_are_zonal_and_backed_up_without_pitr" {
  command = plan

  assert {
    condition     = google_sql_database_instance.factory.settings[0].availability_type == "ZONAL"
    error_message = "Default availability_type must be ZONAL; prod overrides to REGIONAL explicitly."
  }

  assert {
    condition     = google_sql_database_instance.factory.settings[0].backup_configuration[0].point_in_time_recovery_enabled == false
    error_message = "PITR should not be on for a ZONAL (dev) instance by default."
  }
}

run "regional_availability_turns_on_point_in_time_recovery" {
  command = plan

  variables {
    availability_type = "REGIONAL"
  }

  assert {
    condition     = google_sql_database_instance.factory.settings[0].backup_configuration[0].point_in_time_recovery_enabled == true
    error_message = "PITR must follow availability_type = REGIONAL automatically, not require a second flag."
  }
}

run "rejects_an_invalid_availability_type" {
  command = plan

  variables {
    availability_type = "MULTI_REGIONAL" # not a valid Cloud SQL availability_type
  }

  expect_failures = [var.availability_type]
}

run "no_public_ingress_is_opened_on_the_instance" {
  command = plan

  assert {
    condition     = length(google_sql_database_instance.factory.settings[0].ip_configuration[0].authorized_networks) == 0
    error_message = "No authorized_networks should be opened; the only intended path in is the Cloud Run-managed Cloud SQL Auth Proxy."
  }
}

run "database_url_targets_the_unix_socket_cloud_run_mounts" {
  # Composed from computed attributes (random_password, connection_name), which
  # stay unknown under `plan` even with a mock provider; `apply` here still only
  # touches the mock, never a real API.
  command = apply

  assert {
    condition     = can(regex("\\?host=/cloudsql/", output.database_url))
    error_message = "database_url must use the ?host=/cloudsql/<connection_name> form the Cloud Run volume mount expects, not a TCP host:port."
  }

  assert {
    condition     = can(regex("^postgresql://", output.database_url))
    error_message = "database_url must be a postgresql:// connection string (what @mastra/pg's PostgresStore expects)."
  }
}
