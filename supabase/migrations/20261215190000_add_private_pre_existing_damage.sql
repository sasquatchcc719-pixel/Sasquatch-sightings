-- Keep visit documentation in its own bucket. Job Capture permission and its
-- marketing source readers apply only to the existing job-capture bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'job-pre-existing-damage',
  'job-pre-existing-damage',
  false,
  50000000,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
);

-- Staff access goes through the appointment-checked API. Guard against other
-- permissive storage policies granting direct access to this bucket.
create policy "Pre-existing damage requires server access"
on storage.objects as restrictive for all to anon, authenticated
using (bucket_id <> 'job-pre-existing-damage')
with check (bucket_id <> 'job-pre-existing-damage');
