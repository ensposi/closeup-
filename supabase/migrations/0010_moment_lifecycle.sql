-- Leave/cancel operations are transactional and authorized by the caller's identity.
create or replace function public.leave_moment(p_moment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_moment public.moments%rowtype;
begin
  if v_user_id is null then raise exception 'Non authentifié'; end if;
  select * into v_moment from public.moments
    where id = p_moment_id for update;
  if not found then raise exception 'Moment introuvable'; end if;
  if v_moment.creator_id = v_user_id then
    raise exception 'L’organisateur doit annuler le Moment plutôt que le quitter';
  end if;
  if v_moment.status not in ('open', 'full', 'started') then
    raise exception 'Ce Moment n’est plus actif';
  end if;
  delete from public.moment_participants
    where moment_id = p_moment_id and user_id = v_user_id;
  if not found then raise exception 'Tu ne participes pas à ce Moment'; end if;
  delete from public.chat_room_members crm
    using public.chat_rooms cr
    where crm.room_id = cr.id and cr.moment_id = p_moment_id
      and crm.user_id = v_user_id;
  if v_moment.status = 'full' then
    update public.moments
    set status = case
      when v_moment.ends_at <= now() then 'expired'::public.moment_status
      when v_moment.starts_at <= now() then 'started'::public.moment_status
      else 'open'::public.moment_status
    end
    where id = p_moment_id;
  end if;
end;
$$;

create or replace function public.cancel_moment(p_moment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_moment public.moments%rowtype;
begin
  if v_user_id is null then raise exception 'Non authentifié'; end if;
  select * into v_moment from public.moments
    where id = p_moment_id for update;
  if not found or v_moment.creator_id <> v_user_id then
    raise exception 'Moment introuvable ou action non autorisée';
  end if;
  if v_moment.status not in ('open', 'full', 'started') then
    raise exception 'Ce Moment n’est plus actif';
  end if;
  update public.moments set status = 'cancelled' where id = p_moment_id;
  -- Keep the conversation and its history, with an explicit cancellation label.
  update public.chat_rooms set name = 'Annulé — ' || v_moment.title, updated_at = now()
    where moment_id = p_moment_id;
end;
$$;

revoke execute on function public.leave_moment(uuid) from public, anon;
revoke execute on function public.cancel_moment(uuid) from public, anon;
grant execute on function public.leave_moment(uuid) to authenticated;
grant execute on function public.cancel_moment(uuid) to authenticated;
notify pgrst, 'reload schema';
