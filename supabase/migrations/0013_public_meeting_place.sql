-- Publish a chosen venue, never automatically publish current device coordinates.
-- Legacy Moments remain editable by their creators, but are no longer visible to other users.
alter table public.moments add column if not exists meeting_place text;

alter table public.moments drop constraint if exists moments_meeting_place_length;
alter table public.moments add constraint moments_meeting_place_length
  check (meeting_place is null or char_length(btrim(meeting_place)) between 3 and 100);

create or replace function public.require_moment_meeting_place()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.meeting_place is null or char_length(btrim(new.meeting_place)) not between 3 and 100 then
    raise exception 'Choisis un lieu public de rendez-vous';
  end if;
  if new.latitude not between -90 and 90 or new.longitude not between -180 and 180 then
    raise exception 'Coordonnées du lieu invalides';
  end if;
  new.meeting_place := btrim(new.meeting_place);
  return new;
end;
$$;

revoke execute on function public.require_moment_meeting_place() from public, anon, authenticated;
drop trigger if exists require_moment_meeting_place on public.moments;
create trigger require_moment_meeting_place
before insert on public.moments
for each row execute function public.require_moment_meeting_place();

drop policy if exists "open moments readable" on public.moments;
create policy "open moments readable" on public.moments for select to authenticated
using (status <> 'draft' and (meeting_place is not null or creator_id = (select auth.uid())));

notify pgrst, 'reload schema';
