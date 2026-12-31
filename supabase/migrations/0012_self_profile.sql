-- Restrict account profile access to its owner and expose only editable fields.
create or replace function public.get_my_profile()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_profile jsonb;
begin
  if v_user_id is null then raise exception 'Non authentifié'; end if;
  select jsonb_build_object('display_name', p.display_name, 'bio', p.bio, 'mode', p.mode)
  into v_profile from public.profiles p where p.id = v_user_id;
  if not found then raise exception 'Profil introuvable'; end if;
  return v_profile;
end;
$$;

create or replace function public.update_my_profile(
  p_display_name text, p_bio text, p_mode text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_profile jsonb;
begin
  if v_user_id is null then raise exception 'Non authentifié'; end if;
  if p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 30 then
    raise exception 'Le prénom ou pseudo doit contenir entre 1 et 30 caractères';
  end if;
  if char_length(coalesce(p_bio, '')) > 300 then raise exception 'La bio est trop longue'; end if;
  if p_mode is null or p_mode not in ('local', 'traveler') then raise exception 'Mode invalide'; end if;
  update public.profiles p set
    display_name = btrim(p_display_name),
    bio = nullif(btrim(p_bio), ''),
    mode = p_mode::public.app_mode
  where p.id = v_user_id
  returning jsonb_build_object('display_name', p.display_name, 'bio', p.bio, 'mode', p.mode)
  into v_profile;
  if not found then raise exception 'Profil introuvable'; end if;
  return v_profile;
end;
$$;

revoke execute on function public.get_my_profile() from public, anon;
revoke execute on function public.update_my_profile(text, text, text) from public, anon;
grant execute on function public.get_my_profile() to authenticated;
grant execute on function public.update_my_profile(text, text, text) to authenticated;
notify pgrst, 'reload schema';
