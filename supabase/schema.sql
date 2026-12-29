-- Idea Vault database schema
-- Paste this whole file into Supabase: SQL Editor > New query > Run.
-- Safe to run again if you change something.

create extension if not exists pgcrypto;

-- One vault per deployment (the schema supports more later).
create table if not exists public.vaults (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  kdf jsonb not null,          -- {alg, hash, iterations, salt}: how phones turn the passphrase into a key
  verifier jsonb not null,     -- {iv, ct}: lets a phone check the passphrase without the server knowing it
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  vault_id uuid not null references public.vaults(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  display_name text check (display_name is null or char_length(display_name) <= 40),
  role text not null check (role in ('owner','member')),
  created_at timestamptz not null default now(),
  primary key (vault_id, user_id)
);

create table if not exists public.invites (
  vault_id uuid not null references public.vaults(id) on delete cascade,
  email text not null check (email = lower(email) and position('@' in email) > 1),
  role text not null default 'member' check (role in ('owner','member')),
  invited_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (vault_id, email)
);

-- Ideas and projects. Everything a person types lives in ct, encrypted on the phone.
create table if not exists public.entries (
  id uuid primary key,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  kind text not null check (kind in ('idea','project')),
  -- open = true means "Claude can read": stored as plain JSON so connectors can use it.
  open boolean not null default false,
  plain jsonb,
  iv text,
  ct text,
  created_by uuid not null default auth.uid() references auth.users(id),
  updated_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint entries_body check ((open and plain is not null and ct is null) or (not open and plain is null and iv is not null and ct is not null))
);
create index if not exists entries_vault_idx on public.entries(vault_id);

-- Progress notes on a project.
create table if not exists public.updates (
  id uuid primary key,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  entry_id uuid not null references public.entries(id) on delete cascade,
  plain jsonb,
  iv text,
  ct text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  constraint updates_body check ((plain is not null and ct is null) or (plain is null and iv is not null and ct is not null))
);
create index if not exists updates_entry_idx on public.updates(entry_id);

-- Chat. channel is 'general' or a project id.
create table if not exists public.messages (
  id uuid primary key,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  channel text not null default 'general' check (char_length(channel) <= 64),
  iv text not null,
  ct text not null,
  sender uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists messages_vault_idx on public.messages(vault_id, created_at desc);

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

-- Connector keys for Claude and Lovable. Only a hash is stored; the key is shown once.
create table if not exists public.connector_tokens (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references public.vaults(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 40),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

-- Server only settings (push keys). No policies, so only the server key can read it.
create table if not exists public.app_secrets (
  key text primary key,
  value text not null
);

-- Helpers ---------------------------------------------------------------

-- Access-rule helpers live in a schema the API doesn't expose, so they can't be called as endpoints.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_member(v uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members m where m.vault_id = v and m.user_id = auth.uid());
$$;

create or replace function private.is_owner(v uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members m where m.vault_id = v and m.user_id = auth.uid() and m.role = 'owner');
$$;

create or replace function public.vault_exists()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.vaults);
$$;

-- First person to sign in on a fresh deployment creates the vault and becomes its owner.
-- If app_secrets holds setup_code_sha256, they must also enter that one-time setup code,
-- so a stranger who finds the address first can't claim the vault.
drop function if exists public.create_vault(text, jsonb, jsonb, text);
create or replace function public.create_vault(p_name text, p_kdf jsonb, p_verifier jsonb, p_display_name text, p_setup_code text default null)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid; v_email text; v_hash text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  perform pg_advisory_xact_lock(4242);
  if exists (select 1 from public.vaults) then raise exception 'vault already exists'; end if;
  select value into v_hash from public.app_secrets where key = 'setup_code_sha256';
  if v_hash is not null and (p_setup_code is null or encode(extensions.digest(upper(trim(p_setup_code)), 'sha256'), 'hex') <> v_hash) then
    raise exception 'That setup code is not right.';
  end if;
  select email into v_email from auth.users where id = auth.uid();
  insert into public.vaults(name, kdf, verifier, created_by) values (p_name, p_kdf, p_verifier, auth.uid()) returning id into v_id;
  insert into public.members(vault_id, user_id, email, display_name, role)
    values (v_id, auth.uid(), lower(v_email), nullif(trim(p_display_name), ''), 'owner');
  delete from public.app_secrets where key = 'setup_code_sha256';
  return v_id;
end $$;

-- Sign-up gate (Supabase Auth "Before User Created" hook). Once the vault exists,
-- only invited emails can create an account. Turn it on under Authentication > Hooks.
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_email text := lower(coalesce(event->'user'->>'email', ''));
begin
  if not exists (select 1 from public.vaults) then return '{}'::jsonb; end if;
  if exists (select 1 from public.invites where email = v_email) then return '{}'::jsonb; end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'This vault is invite only.'));
end $$;
revoke execute on function public.hook_before_user_created(jsonb) from anon, authenticated, public;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;

-- Turns any invites for the signed in email into memberships.
create or replace function public.accept_invites()
returns integer language plpgsql security definer set search_path = public as $$
declare v_email text; n integer;
begin
  if auth.uid() is null then return 0; end if;
  select lower(email) into v_email from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if v_email is null then return 0; end if;
  insert into public.members(vault_id, user_id, email, role)
    select i.vault_id, auth.uid(), v_email, i.role from public.invites i where i.email = v_email
    on conflict (vault_id, user_id) do nothing;
  get diagnostics n = row_count;
  delete from public.invites where email = v_email;
  return n;
end $$;

-- Owners change roles; the last owner can't step down.
create or replace function public.set_role(p_vault uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not private.is_owner(p_vault) then raise exception 'only owners can change roles'; end if;
  if p_role not in ('owner','member') then raise exception 'bad role'; end if;
  if p_role = 'member' and (select count(*) from public.members where vault_id = p_vault and role = 'owner' and user_id <> p_user) = 0 then
    raise exception 'a vault needs at least one owner';
  end if;
  update public.members set role = p_role where vault_id = p_vault and user_id = p_user;
end $$;

-- Owners remove people. Their push subscriptions go with them.
create or replace function public.remove_member(p_vault uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not private.is_owner(p_vault) then raise exception 'only owners can remove people'; end if;
  if p_user = auth.uid() then raise exception 'you cannot remove yourself'; end if;
  delete from public.members where vault_id = p_vault and user_id = p_user;
  delete from public.push_subscriptions where vault_id = p_vault and user_id = p_user;
  delete from public.connector_tokens where vault_id = p_vault and user_id = p_user;
end $$;

-- Keep updated_at honest.
create or replace function public.touch_entry()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  new.updated_by = coalesce(auth.uid(), new.updated_by);
  new.created_by = old.created_by;
  new.created_at = old.created_at;
  new.vault_id = old.vault_id;
  return new;
end $$;
drop trigger if exists entries_touch on public.entries;
create trigger entries_touch before update on public.entries for each row execute function public.touch_entry();

-- Row level security ------------------------------------------------------

alter table public.vaults enable row level security;
alter table public.members enable row level security;
alter table public.invites enable row level security;
alter table public.entries enable row level security;
alter table public.updates enable row level security;
alter table public.messages enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.app_secrets enable row level security;
alter table public.connector_tokens enable row level security;

drop policy if exists vaults_read on public.vaults;
create policy vaults_read on public.vaults for select to authenticated using (private.is_member(id));
drop policy if exists vaults_rename on public.vaults;
create policy vaults_rename on public.vaults for update to authenticated using (private.is_owner(id)) with check (private.is_owner(id));

drop policy if exists members_read on public.members;
create policy members_read on public.members for select to authenticated using (private.is_member(vault_id));
drop policy if exists members_self_update on public.members;
create policy members_self_update on public.members for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists invites_owner on public.invites;
create policy invites_owner on public.invites for all to authenticated using (private.is_owner(vault_id)) with check (private.is_owner(vault_id) and invited_by = (select auth.uid()));

drop policy if exists entries_read on public.entries;
create policy entries_read on public.entries for select to authenticated using (private.is_member(vault_id));
drop policy if exists entries_insert on public.entries;
create policy entries_insert on public.entries for insert to authenticated with check (private.is_member(vault_id) and created_by = (select auth.uid()));
drop policy if exists entries_update on public.entries;
create policy entries_update on public.entries for update to authenticated using (private.is_member(vault_id)) with check (private.is_member(vault_id));
drop policy if exists entries_delete on public.entries;
create policy entries_delete on public.entries for delete to authenticated using (private.is_member(vault_id));

drop policy if exists updates_read on public.updates;
create policy updates_read on public.updates for select to authenticated using (private.is_member(vault_id));
drop policy if exists updates_insert on public.updates;
create policy updates_insert on public.updates for insert to authenticated with check (
  private.is_member(vault_id) and created_by = (select auth.uid())
  and exists (select 1 from public.entries e where e.id = entry_id and e.vault_id = updates.vault_id));
drop policy if exists updates_update on public.updates;
create policy updates_update on public.updates for update to authenticated using (private.is_member(vault_id)) with check (private.is_member(vault_id));
drop policy if exists updates_delete on public.updates;
create policy updates_delete on public.updates for delete to authenticated using (created_by = (select auth.uid()) or private.is_owner(vault_id));

drop policy if exists messages_read on public.messages;
create policy messages_read on public.messages for select to authenticated using (private.is_member(vault_id));
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated with check (private.is_member(vault_id) and sender = (select auth.uid()));
drop policy if exists messages_delete on public.messages;
create policy messages_delete on public.messages for delete to authenticated using (sender = (select auth.uid()));

drop policy if exists push_own on public.push_subscriptions;
create policy push_own on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and private.is_member(vault_id));

drop policy if exists tokens_own on public.connector_tokens;
create policy tokens_own on public.connector_tokens for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and private.is_member(vault_id));

-- Column level limits: members can only change their own display name.
revoke update on public.members from authenticated, anon;
grant update (display_name) on public.members to authenticated;
revoke update on public.vaults from authenticated, anon;
grant update (name) on public.vaults to authenticated;
revoke update on public.entries from authenticated, anon;
grant update (kind, open, plain, iv, ct) on public.entries to authenticated;
revoke update on public.updates from authenticated, anon;
grant update (plain, iv, ct) on public.updates to authenticated;
revoke update on public.connector_tokens from authenticated, anon;
revoke all on public.app_secrets from authenticated, anon;
revoke all on public.vaults, public.members, public.invites, public.entries, public.updates, public.messages, public.push_subscriptions, public.connector_tokens from anon;
revoke execute on function public.create_vault(text, jsonb, jsonb, text, text) from anon, public;
revoke execute on function public.accept_invites() from anon, public;
revoke execute on function public.set_role(uuid, uuid, text) from anon, public;
revoke execute on function public.remove_member(uuid, uuid) from anon, public;
revoke execute on function public.vault_exists() from anon, public;
grant execute on function public.create_vault(text, jsonb, jsonb, text, text) to authenticated;
grant execute on function public.accept_invites() to authenticated;
grant execute on function public.set_role(uuid, uuid, text) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
grant execute on function public.vault_exists() to authenticated;
revoke execute on function private.is_member(uuid) from anon, public;
revoke execute on function private.is_owner(uuid) from anon, public;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.is_owner(uuid) to authenticated;
revoke execute on function public.touch_entry() from anon, authenticated, public;

-- Indexes for foreign keys and the lookups the access rules make.
create index if not exists members_user_idx on public.members(user_id);
create index if not exists vaults_created_by_idx on public.vaults(created_by);
create index if not exists invites_invited_by_idx on public.invites(invited_by);
create index if not exists invites_email_idx on public.invites(email);
create index if not exists entries_created_by_idx on public.entries(created_by);
create index if not exists entries_updated_by_idx on public.entries(updated_by);
create index if not exists updates_vault_idx on public.updates(vault_id);
create index if not exists updates_created_by_idx on public.updates(created_by);
create index if not exists messages_sender_idx on public.messages(sender);
create index if not exists push_user_idx on public.push_subscriptions(user_id);
create index if not exists push_vault_idx on public.push_subscriptions(vault_id);
create index if not exists tokens_vault_idx on public.connector_tokens(vault_id);
create index if not exists tokens_user_idx on public.connector_tokens(user_id);

-- Live updates for the app.
do $$ begin
  begin alter publication supabase_realtime add table public.entries; exception when others then null; end;
  begin alter publication supabase_realtime add table public.updates; exception when others then null; end;
  begin alter publication supabase_realtime add table public.messages; exception when others then null; end;
  begin alter publication supabase_realtime add table public.members; exception when others then null; end;
end $$;
alter table public.entries replica identity full;
alter table public.messages replica identity full;
alter table public.updates replica identity full;

-- Encrypted photo storage. Files are encrypted on the phone before upload.
insert into storage.buckets (id, name, public) values ('vault-files', 'vault-files', false)
  on conflict (id) do nothing;

drop policy if exists vault_files_read on storage.objects;
create policy vault_files_read on storage.objects for select to authenticated
  using (bucket_id = 'vault-files' and private.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists vault_files_write on storage.objects;
create policy vault_files_write on storage.objects for insert to authenticated
  with check (bucket_id = 'vault-files' and private.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists vault_files_delete on storage.objects;
create policy vault_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'vault-files' and private.is_member(((storage.foldername(name))[1])::uuid));

-- Older copies of this schema kept the helpers in public.
drop function if exists public.is_member(uuid);
drop function if exists public.is_owner(uuid);
