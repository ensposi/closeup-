-- Defense in depth: no direct client membership/profile updates, validate new content,
-- and stop exposing expired meeting addresses to unrelated accounts.
begin;

drop policy if exists "public profiles readable" on public.profiles;
drop policy if exists "own profile insert" on public.profiles;
drop policy if exists "own profile update" on public.profiles;
drop policy if exists "creator updates moments" on public.moments;
drop policy if exists "users join" on public.moment_participants;
drop policy if exists "users leave" on public.moment_participants;
drop policy if exists "own room membership" on public.chat_room_members;
drop policy if exists "own room membership update" on public.chat_room_members;

drop policy if exists "open moments readable" on public.moments;
create policy "open moments readable" on public.moments for select to authenticated
using (
  creator_id = (select auth.uid())
  or (
    status in ('open', 'full', 'started') and ends_at > now()
    and meeting_place is not null
    and not public.has_block_relationship(creator_id)
  )
);

-- New moments must satisfy the same validation on the database as in the app.
-- No change to existing Moment rows or timestamps.
drop policy if exists "creator creates moments" on public.moments;
create policy "creator creates moments" on public.moments for insert to authenticated
with check (
  creator_id = (select auth.uid())
  and status = 'open'
  and char_length(btrim(title)) between 1 and 70
  and char_length(coalesce(description, '')) <= 300
  and category in ('coffee','aperitif','concert','hike','food','sport')
  and max_participants between 2 and 20
  and starts_at > now()
  and ends_at > starts_at
  and meeting_place is not null
  and meeting_address is not null
  and char_length(btrim(meeting_address)) between 3 and 180
  and latitude between -90 and 90
  and longitude between -180 and 180
);

drop policy if exists "members send messages" on public.messages;
create policy "members send messages" on public.messages for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and char_length(btrim(body)) between 1 and 500
  and exists (
    select 1 from public.chat_room_members crm
    where crm.room_id = messages.room_id and crm.user_id = (select auth.uid())
  )
);

-- The validated join path is defined again with a fixed, empty search path,
-- and independently checks the meeting's time rather than waiting for the cron job.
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
