-- CloseUp beta: least-privilege client access and self-service account deletion.
begin;

-- Keep database operations limited to the currently used client features.
-- Writes to participation, membership and profiles must go through validated RPCs.
revoke all on public.profiles, public.public_profiles, public.moments,
  public.moment_participants, public.chat_rooms, public.chat_room_members,
  public.messages from public, anon, authenticated;
grant select on public.moments, public.moment_participants, public.chat_rooms,
  public.chat_room_members, public.messages to authenticated;
grant insert (creator_id, title, description, category, starts_at, ends_at,
  max_participants, meeting_place, meeting_address, latitude, longitude, location, status)
  on public.moments to authenticated;
grant insert (room_id, sender_id, body) on public.messages to authenticated;

-- Maintenance RPCs and triggers are not public API operations.
revoke execute on function public.advance_moment_statuses(),
  public.recalculate_safe_score(uuid), public.handle_new_user()
  from public, anon, authenticated;

-- A deleted user's previously issued JWT must not retain table access.
create or replace function public.has_active_account()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from auth.users u where u.id = auth.uid());
$$;
revoke execute on function public.has_active_account() from public, anon;
grant execute on function public.has_active_account() to authenticated;

create policy "active account required" on public.moments as restrictive for all to authenticated
  using ((select public.has_active_account())) with check ((select public.has_active_account()));
create policy "active account required" on public.moment_participants as restrictive for all to authenticated
  using ((select public.has_active_account())) with check ((select public.has_active_account()));
create policy "active account required" on public.chat_rooms as restrictive for all to authenticated
  using ((select public.has_active_account())) with check ((select public.has_active_account()));
create policy "active account required" on public.chat_room_members as restrictive for all to authenticated
  using ((select public.has_active_account())) with check ((select public.has_active_account()));
create policy "active account required" on public.messages as restrictive for all to authenticated
  using ((select public.has_active_account())) with check ((select public.has_active_account()));

-- Require a current authenticated user's own session. No target ID is accepted.
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null or not exists (
    select 1 from auth.sessions s where s.user_id = v_user_id
      and s.id::text = auth.jwt()->>'session_id'
  ) then raise exception 'Session invalide. Reconnecte-toi.'; end if;

  -- Preserve other members' conversation history, but remove the deleted host's title.
  update public.chat_rooms cr
    set name = 'Moment supprimé', updated_at = now()
    from public.moments m where cr.moment_id = m.id and m.creator_id = v_user_id;

  -- Release capacity for the Moments the user leaves.
  update public.moments m set status = case
    when m.ends_at <= now() then 'expired'::public.moment_status
    when m.starts_at <= now() then 'started'::public.moment_status
    else 'open'::public.moment_status end
  where m.status = 'full' and m.creator_id <> v_user_id
    and exists (select 1 from public.moment_participants mp where mp.moment_id = m.id and mp.user_id = v_user_id)
    and (select count(*) from public.moment_participants mp where mp.moment_id = m.id and mp.user_id <> v_user_id) < m.max_participants;

  -- Remove empty rooms belonging to this user before cascading account data.
  delete from public.chat_rooms cr where
    (exists (select 1 from public.moments m where m.id = cr.moment_id and m.creator_id = v_user_id)
      or exists (select 1 from public.chat_room_members cm where cm.room_id = cr.id and cm.user_id = v_user_id))
    and not exists (select 1 from public.chat_room_members cm where cm.room_id = cr.id and cm.user_id <> v_user_id);

  -- Existing foreign keys cascade profile, hosted Moments, messages, memberships and blocks.
  -- Moderation evidence is retained with deleted account identifiers detached.
  delete from auth.users where id = v_user_id;
  if not found then raise exception 'Compte introuvable'; end if;
end;
$$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

notify pgrst, 'reload schema';
commit;
