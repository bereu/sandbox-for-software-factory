output "bucket_name" {
  value       = google_storage_bucket.state.name
  description = "Pass this as `bucket` in envs/<name>/backend.hcl."
}
