-- Google Classroom, Drive and Calendar connections (Teacher Hub > Google Workspace).
-- One row per teacher per service. token_cipher is Google's refresh token, encrypted
-- by the Worker (src/google.js) with a key that never reaches the database or browser.
-- Nobody but the teacher can read a row, not even the owner console.

create table public.google_connections (
  teacher_id uuid not null default auth.uid() references public.teachers (id) on delete cascade,
  service text not null check (service in ('classroom', 'drive', 'calendar')),
  google_email text not null default '' check (length(google_email) <= 320),
  token_cipher text not null check (length(token_cipher) <= 4000),
  -- classroom: { links: { <class id>: <Google course id> } }, drive: { folder }, calendar: { calendar }
  meta jsonb not null default '{}' check (pg_column_size(meta) <= 16000),
  connected_at timestamptz not null default now(),
  primary key (teacher_id, service)
);

alter table public.google_connections enable row level security;
create policy google_connections_select on public.google_connections for select to authenticated
  using (teacher_id = (select auth.uid()));
create policy google_connections_insert on public.google_connections for insert to authenticated
  with check (teacher_id = (select auth.uid()) and (select public.teacher_can_write()));
create policy google_connections_update on public.google_connections for update to authenticated
  using (teacher_id = (select auth.uid()))
  with check (teacher_id = (select auth.uid()) and (select public.teacher_can_write()));
-- Disconnecting always works, even after a trial ends.
create policy google_connections_delete on public.google_connections for delete to authenticated
  using (teacher_id = (select auth.uid()));
revoke all on public.google_connections from anon;
