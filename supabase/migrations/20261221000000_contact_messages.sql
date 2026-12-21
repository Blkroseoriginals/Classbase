-- Contact page messages (omnichalk.com/contact).
--
-- Anyone can send a message through submit_contact_message(); nobody can read
-- them except the owner (teachers.role = 'owner'), from the Supabase dashboard
-- or /admin. The table itself has no insert policy: the function validates the
-- input and limits each email address to 5 messages an hour.

create table public.contact_messages (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  name text not null check (char_length(name) between 1 and 120),
  email text not null check (char_length(email) between 3 and 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text not null default '' check (char_length(role) <= 60),
  topic text not null default '' check (char_length(topic) <= 60),
  school text not null default '' check (char_length(school) <= 160),
  message text not null check (char_length(message) between 1 and 5000),
  handled boolean not null default false
);

alter table public.contact_messages enable row level security;

create policy "owner reads contact messages" on public.contact_messages
  for select using ((select public.is_owner()));
create policy "owner updates contact messages" on public.contact_messages
  for update using ((select public.is_owner())) with check ((select public.is_owner()));
create policy "owner deletes contact messages" on public.contact_messages
  for delete using ((select public.is_owner()));

create or replace function public.submit_contact_message(
  p_name text, p_email text, p_role text, p_topic text, p_school text, p_message text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if (select count(*) from public.contact_messages
      where email = v_email and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many messages. Wait a bit and try again.' using errcode = 'P0001';
  end if;
  insert into public.contact_messages (name, email, role, topic, school, message)
  values (trim(coalesce(p_name, '')), v_email, left(trim(coalesce(p_role, '')), 60),
          left(trim(coalesce(p_topic, '')), 60), left(trim(coalesce(p_school, '')), 160),
          trim(coalesce(p_message, '')));
end;
$$;

revoke all on function public.submit_contact_message(text, text, text, text, text, text) from public;
grant execute on function public.submit_contact_message(text, text, text, text, text, text) to anon, authenticated;
