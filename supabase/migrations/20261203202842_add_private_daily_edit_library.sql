insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'daily-edit-library',
  'daily-edit-library',
  false,
  25000000,
  array['audio/mpeg', 'audio/mp4', 'video/mp4', 'application/json']
);
