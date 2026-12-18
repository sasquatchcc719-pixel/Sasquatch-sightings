-- Preserve the effective limit for image buckets that inherit the project
-- default before raising the project Storage limit to 1,000,000,000 bytes.
update storage.buckets
set file_size_limit = 250000000
where id in ('job-images', 'sighting-images') and file_size_limit is null;

update storage.buckets
set file_size_limit = 1000000000
where id = 'job-capture' and public = false;
