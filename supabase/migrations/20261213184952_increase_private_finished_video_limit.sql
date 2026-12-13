-- Finished exports go directly to this private bucket. Match the app limit
-- without changing its privacy setting, MIME allowlist, or access policies.
update storage.buckets
  set file_size_limit = greatest(coalesce(file_size_limit, 0), 150000000)
  where id = 'daily-edits' and public = false;
