alter table public.moments add column if not exists meeting_address text;
alter table public.moments drop constraint if exists moments_meeting_address_length;
alter table public.moments add constraint moments_meeting_address_length
  check (meeting_address is null or char_length(meeting_address) <= 180);
notify pgrst, 'reload schema';
