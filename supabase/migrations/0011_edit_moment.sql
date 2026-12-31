-- Allow only the organizer to edit a future Moment, without changing its location or time.
create or replace function public.edit_moment(
  p_moment_id uuid,
  p_title text,
  p_description text,
  p_category text,
  p_max_participants integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_moment public.moments%rowtype;
  v_count integer;
begin
  if v_user_id is null then raise exception 'Non authentifié'; end if;
  select * into v_moment from public.moments
    where id = p_moment_id for update;
  if not found or v_moment.creator_id <> v_user_id then
    raise exception 'Moment introuvable ou action non autorisée';
  end if;
  if v_moment.status not in ('open', 'full') or v_moment.starts_at <= now() then
    raise exception 'Ce Moment ne peut plus être modifié';
  end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 70 then
    raise exception 'Le titre doit contenir entre 1 et 70 caractères';
  end if;
  if char_length(coalesce(p_description, '')) > 300 then
    raise exception 'La description est trop longue';
  end if;
  if p_category is null or p_category not in ('coffee','aperitif','concert','hike','food','sport') then
    raise exception 'Catégorie invalide';
  end if;
  select count(*) into v_count from public.moment_participants
    where moment_id = p_moment_id;
  if p_max_participants is null or p_max_participants not between 2 and 20 or p_max_participants < v_count then
    raise exception 'La capacité doit être entre 2 et 20 et ne peut pas exclure des inscrits';
  end if;
  update public.moments set
    title = btrim(p_title), description = nullif(btrim(p_description), ''),
    category = p_category, max_participants = p_max_participants,
    status = case when v_count >= p_max_participants then 'full'::public.moment_status else 'open'::public.moment_status end
    where id = p_moment_id;
  update public.chat_rooms set name = btrim(p_title), updated_at = now()
    where moment_id = p_moment_id;
end;
$$;

revoke execute on function public.edit_moment(uuid, text, text, text, integer) from public, anon;
grant execute on function public.edit_moment(uuid, text, text, text, integer) to authenticated;
notify pgrst, 'reload schema';
