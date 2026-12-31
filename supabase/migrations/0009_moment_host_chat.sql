-- Create one group chat per Moment and include its organizer.
-- The organizer's chat membership does not alter participant capacity.
create unique index if not exists chat_rooms_one_per_moment_idx
  on public.chat_rooms (moment_id) where moment_id is not null;

create or replace function public.add_moment_host_to_chat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room_id uuid;
begin
  if new.status not in ('open', 'full', 'started') then
    return new;
  end if;

  insert into public.chat_rooms (name, moment_id)
  values (new.title, new.id)
  on conflict (moment_id) where moment_id is not null do nothing;

  select cr.id into v_room_id
  from public.chat_rooms cr where cr.moment_id = new.id;

  insert into public.chat_room_members (room_id, user_id)
  values (v_room_id, new.creator_id)
  on conflict (room_id, user_id) do nothing;

  return new;
end;
$$;

revoke execute on function public.add_moment_host_to_chat() from public, anon, authenticated;

drop trigger if exists moment_host_chat on public.moments;
create trigger moment_host_chat
after insert on public.moments
for each row execute function public.add_moment_host_to_chat();

-- Backfill active existing Moments without deleting chat history.
insert into public.chat_rooms (name, moment_id)
select m.title, m.id
from public.moments m
where m.status in ('open', 'full', 'started')
on conflict (moment_id) where moment_id is not null do nothing;

insert into public.chat_room_members (room_id, user_id)
select cr.id, m.creator_id
from public.moments m
join public.chat_rooms cr on cr.moment_id = m.id
where m.status in ('open', 'full', 'started')
on conflict (room_id, user_id) do nothing;
