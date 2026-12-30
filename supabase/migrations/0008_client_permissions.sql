GRANT SELECT, INSERT ON public.moments TO authenticated;
GRANT SELECT ON public.moment_participants TO authenticated;
GRANT SELECT ON public.chat_rooms TO authenticated;
GRANT SELECT ON public.chat_room_members TO authenticated;
GRANT SELECT, INSERT ON public.messages TO authenticated;
NOTIFY pgrst, 'reload schema';
