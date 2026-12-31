-- Participant management: public counts, private organizer roster, and organizer-only removal.
-- Capacity continues to count guest registrations, not the organizer.
begin;

alter table public.moments add column if not exists participant_count integer not null default 0;

create or replace function public.refresh_moment_participant_count()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_moment_id uuid;
  v_delta integer;
begin
  if tg_op = 'DELETE' then v_moment_id := old.moment_id; v_delta := -1;
  else v_moment_id := new.moment_id; v_delta := 1; end if;
  update public.moments m
    set participant_count = m.participant_count + v_delta
    where m.id = v_moment_id;
  return null;
end;
$$;
revoke execute on function public.refresh_moment_participant_count() from public, anon, authenticated;
drop trigger if exists refresh_moment_participant_count on public.moment_participants;
create trigger refresh_moment_participant_count
after insert or delete on public.moment_participants
for each row execute function public.refresh_moment_participant_count();

update public.moments m set participant_count = (
  select count(*)::integer from public.moment_participants p where p.moment_id = m.id
);

-- No client may write removal records. A removed guest can read only their own record.
create table if not exists public.moment_removed_participants (
  moment_id uuid not null references public.moments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  removed_at timestamptz not null default now(),
  primary key (moment_id, user_id)
);
alter table public.moment_removed_participants enable row level security;
revoke all on public.moment_removed_participants from public, anon, authenticated;
grant select (moment_id, user_id) on public.moment_removed_participants to authenticated;
create policy "read own moment removal" on public.moment_removed_participants for select to authenticated
using (user_id = (select auth.uid()) and (select public.has_active_account()));

create or replace function public.list_moment_participants(p_moment_id uuid)
returns table(user_id uuid, display_name text, joined_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not public.has_active_account() or not exists (
    select 1 from public.moments m where m.id = p_moment_id and m.creator_id = auth.uid()
  ) then raise exception 'Action non autorisée'; end if;
  return query
    select mp.user_id,
      case when public.has_block_relationship(mp.user_id) then 'Participant masqué'::text
      else coalesce(nullif(btrim(p.display_name), ''), 'Participant') end,
      mp.joined_at
    from public.moment_participants mp
    join public.profiles p on p.id = mp.user_id
    where mp.moment_id = p_moment_id and mp.user_id <> auth.uid()
    order by mp.joined_at, mp.user_id;
end;
$$;

create or replace function public.remove_moment_participant(p_moment_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_moment public.moments%rowtype;
begin
  if auth.uid() is null or not public.has_active_account() or p_user_id is null or p_user_id = auth.uid()
    then raise exception 'Action non autorisée'; end if;
  select * into v_moment from public.moments where id = p_moment_id for update;
  if not found or v_moment.creator_id <> auth.uid() then raise exception 'Action non autorisée'; end if;
  if v_moment.status not in ('open', 'full', 'started') or v_moment.ends_at <= now()
    then raise exception 'Ce Moment n’est plus actif'; end if;

  delete from public.moment_participants
    where moment_id = p_moment_id and user_id = p_user_id;
  if not found then raise exception 'Ce participant n’est plus inscrit'; end if;

  insert into public.moment_removed_participants(moment_id, user_id)
    values (p_moment_id, p_user_id) on conflict do nothing;
  delete from public.chat_room_members crm using public.chat_rooms cr
    where crm.room_id = cr.id and cr.moment_id = p_moment_id and crm.user_id = p_user_id;

  -- Reopen the place only while registrations are still allowed.
  if v_moment.status = 'full' then
    update public.moments m set status = case
      when m.starts_at <= now() then 'started'::public.moment_status
      when m.participant_count < m.max_participants then 'open'::public.moment_status
      else 'full'::public.moment_status end
    where m.id = p_moment_id;
  end if;
end;
$$;

revoke execute on function public.list_moment_participants(uuid), public.remove_moment_participant(uuid,uuid) from public, anon;
grant execute on function public.list_moment_participants(uuid), public.remove_moment_participant(uuid,uuid) to authenticated;

create or replace function public.join_moment(p_moment_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  m public.moments%rowtype;
  n integer;
  v_room_id uuid;
begin
  if current_user_id is null or not public.has_active_account() then
    raise exception 'Non authentifié'; end if;
  select * into m from public.moments where id = p_moment_id for update;
  if not found or m.creator_id = current_user_id
    or m.meeting_place is null or public.has_block_relationship(m.creator_id)
    or m.status <> 'open' or m.starts_at <= now() or m.ends_at <= now() then
    raise exception 'Moment non disponible';
  end if;
  if exists (select 1 from public.moment_removed_participants r
      where r.moment_id = p_moment_id and r.user_id = current_user_id) then
    raise exception 'L’organisateur t’a retiré de ce Moment';
  end if;
  select count(*) into n from public.moment_participants where moment_id = p_moment_id;
  if n >= m.max_participants then raise exception 'Moment complet'; end if;
  insert into public.moment_participants(moment_id, user_id)
    values (p_moment_id, current_user_id) on conflict do nothing;
  if not found then raise exception 'Déjà inscrit'; end if;
  if n + 1 >= m.max_participants then
    update public.moments set status = 'full' where id = p_moment_id;
  end if;
  insert into public.chat_rooms(name, moment_id)
    values (m.title, p_moment_id)
    on conflict (moment_id) where moment_id is not null do nothing;
  select id into v_room_id from public.chat_rooms where moment_id = p_moment_id;
  insert into public.chat_room_members(room_id, user_id)
    values (v_room_id, m.creator_id), (v_room_id, current_user_id)
    on conflict (room_id, user_id) do nothing;
  return jsonb_build_object('ok', true, 'participants', n + 1, 'room_id', v_room_id);
end;
$$;
revoke execute on function public.join_moment(uuid) from public, anon;
grant execute on function public.join_moment(uuid) to authenticated;


notify pgrst, 'reload schema';
commit;
