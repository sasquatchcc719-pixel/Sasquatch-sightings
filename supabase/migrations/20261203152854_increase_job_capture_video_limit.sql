-- The project-wide Storage limit must be at least this high for large originals.
update storage.buckets
set file_size_limit = 250000000
where id = 'job-capture';
