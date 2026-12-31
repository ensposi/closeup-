-- User safety: private reports, reciprocal visibility limits, and self-managed blocks.
create table if not exists public.user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists user_blocks_blocked_idx on public.user_blocks(blocked_id);

create table if not exists public.moderation_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references auth.users(id) on delete set null,
  reported_user_id uuid references auth.users(id) on delete set null,
  moment_id uuid references public.moments(id) on delete set null,
  message_id uuid references public.messages(id) on delete set null,
  reason text not null check (reason in ('harassment', 'unsafe', 'spam', 'other')),
  reported_content text,
  status text not null default 'pending' check (status in ('pending','reviewed','resolved')),
  created_at timestamptz not null default now()
);
create unique index if not exists moderation_reports_moment_unique on public.moderation_reports(reporter_id, moment_id) where moment_id is not null;
create unique index if not exists moderation_reports_message_unique on public.moderation_reports(reporter_id, message_id) where message_id is not null;

alter table public.user_blocks enable row level security;
alter table public.moderation_reports enable row level security;
revoke all on public.user_blocks, public.moderation_reports from public, anon, authenticated;

create or replace function public.has_block_relationship(p_other_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = auth.uid() and b.blocked_id = p_other_id)
       or (b.blocked_id = auth.uid() and b.blocker_id = p_other_id)
  );
$$;

create or replace function public.block_user(p_user_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or p_user_id is null or p_user_id = auth.uid() then
    raise exception 'Action non autorisée';
  end if;
  if not exists(select 1 from public.profiles where id = p_user_id) then
    raise exception 'Utilisateur introuvable';
  end if;
  insert into public.user_blocks(blocker_id, blocked_id)
  values (auth.uid(), p_user_id) on conflict do nothing;
end;
$$;

create or replace function public.unblock_user(p_user_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Non authentifié'; end if;
  delete from public.user_blocks where blocker_id = auth.uid() and blocked_id = p_user_id;
end;
$$;

create or replace function public.list_my_blocks()
returns table(user_id uuid, display_name text)
language sql stable security definer set search_path = ''
as $$
  select b.blocked_id, coalesce(p.display_name, 'Utilisateur')
  from public.user_blocks b left join public.profiles p on p.id = b.blocked_id
  where b.blocker_id = auth.uid()
  order by b.created_at desc;
$$;

create or replace function public.report_moment(p_moment_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_moment public.moments%rowtype;
begin
  if auth.uid() is null then raise exception 'Non authentifié'; end if;
  if p_reason is null or p_reason not in ('harassment','unsafe','spam','other') then raise exception 'Motif invalide'; end if;
  select * into v_moment from public.moments where id = p_moment_id;
  if not found or v_moment.creator_id = auth.uid() or v_moment.status = 'draft' or v_moment.meeting_place is null or public.has_block_relationship(v_moment.creator_id) then
    raise exception 'Moment non accessible';
  end if;
  insert into public.moderation_reports(reporter_id, reported_user_id, moment_id, reason, reported_content)
  values (auth.uid(), v_moment.creator_id, p_moment_id, p_reason, concat_ws(E'\n', v_moment.title, v_moment.description))
  on conflict do nothing;
end;
$$;

create or replace function public.report_message(p_message_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_message public.messages%rowtype;
begin
  if auth.uid() is null then raise exception 'Non authentifié'; end if;
  if p_reason is null or p_reason not in ('harassment','unsafe','spam','other') then raise exception 'Motif invalide'; end if;
  select * into v_message from public.messages where id = p_message_id;
  if not found or v_message.sender_id = auth.uid() or not exists (
    select 1 from public.chat_room_members where room_id = v_message.room_id and user_id = auth.uid()
  ) then raise exception 'Message non accessible'; end if;
  insert into public.moderation_reports(reporter_id, reported_user_id, message_id, reason, reported_content)
  values (auth.uid(), v_message.sender_id, p_message_id, p_reason, v_message.body)
  on conflict do nothing;
end;
$$;

revoke execute on function public.has_block_relationship(uuid), public.block_user(uuid), public.unblock_user(uuid), public.list_my_blocks(), public.report_moment(uuid,text), public.report_message(uuid,text) from public, anon;
grant execute on function public.has_block_relationship(uuid), public.block_user(uuid), public.unblock_user(uuid), public.list_my_blocks(), public.report_moment(uuid,text), public.report_message(uuid,text) to authenticated;

drop policy if exists "open moments readable" on public.moments;
create policy "open moments readable" on public.moments for select to authenticated
using (status <> 'draft' and (meeting_place is not null or creator_id = (select auth.uid())) and not public.has_block_relationship(creator_id));

drop policy if exists "messages by members" on public.messages;
create policy "messages by members" on public.messages for select to authenticated
using (not public.has_block_relationship(sender_id) and exists (
  select 1 from public.chat_room_members crm where crm.room_id=messages.room_id and crm.user_id=(select auth.uid())
));

-- When a user joins a Moment, create/find its group chat and add the user.
create or replace function public.join_moment(p_moment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  m moments%rowtype;
  n integer;
  v_room_id uuid;
begin
  if current_user_id is null then raise exception 'Non authentifié'; end if;

  select * into m from moments where id = p_moment_id for update;
  if not found then raise exception 'Moment introuvable'; end if;
  if m.creator_id <> current_user_id and (m.meeting_place is null or public.has_block_relationship(m.creator_id)) then
    raise exception 'Moment non disponible';
  end if;
  if m.status <> 'open' then raise exception 'Moment non disponible'; end if;

  select count(*) into n from moment_participants where moment_id = p_moment_id;
  if n >= m.max_participants then raise exception 'Moment complet'; end if;

  insert into moment_participants(moment_id, user_id)
  values (p_moment_id, current_user_id)
  on conflict (moment_id, user_id) do nothing;

  if not found then raise exception 'Déjà inscrit'; end if;

  if n + 1 >= m.max_participants then
    update moments set status = 'full' where id = p_moment_id;
  end if;

  select id into v_room_id from chat_rooms where moment_id = p_moment_id limit 1;
  if v_room_id is null then
    insert into chat_rooms(name, moment_id)
    values (m.title, p_moment_id)
    returning id into v_room_id;
  end if;

  insert into chat_room_members(room_id, user_id)
  values (v_room_id, current_user_id)
  on conflict (room_id, user_id) do nothing;

  return jsonb_build_object('ok', true, 'participants', n + 1, 'room_id', v_room_id);
end;
$$;

revoke execute on function public.join_moment(uuid) from public, anon;
grant execute on function public.join_moment(uuid) to authenticated;
notify pgrst, 'reload schema';
