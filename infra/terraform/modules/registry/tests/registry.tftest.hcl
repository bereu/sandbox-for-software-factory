mock_provider "google" {}

variables {
  project_id    = "test-project"
  region        = "us-central1"
  repository_id = "factory"
}

run "creates_a_docker_repository_with_the_given_id" {
  command = plan

  assert {
    condition     = google_artifact_registry_repository.factory.format == "DOCKER"
    error_message = "The repository must be DOCKER format; the image build (OVERVIEW.md §5.1) is a Dockerfile."
  }

  assert {
    condition     = google_artifact_registry_repository.factory.repository_id == "factory"
    error_message = "repository_id must pass through from the input variable."
  }
}

run "prunes_untagged_and_old_images_so_storage_cost_does_not_grow_unbounded" {
  command = plan

  assert {
    condition     = length(google_artifact_registry_repository.factory.cleanup_policies) == 2
    error_message = "Expected both a keep-recent and a delete-untagged cleanup policy."
  }
}

run "repository_url_composes_region_project_and_id" {
  command = plan

  assert {
    condition     = output.repository_url == "us-central1-docker.pkg.dev/test-project/factory"
    error_message = "repository_url must be <region>-docker.pkg.dev/<project>/<repository_id>, the form `docker push` expects."
  }
}
