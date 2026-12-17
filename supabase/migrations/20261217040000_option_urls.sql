-- Options built from real places found on the web carry a link.
alter table public.options add column url text check (url is null or url ~ '^https?://');
