
create extension if not exists pgcrypto;

create table if not exists public.vaults (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  kdf jsonb not null,
  verifier jsonb not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  vault_id uuid not null references public.vaults(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[a-z0-9_.]{3,20}$'),
  display_name text check (display_name is null or char_length(display_name) <= 40),
  role text not null check (role in ('owner','member')),
  created_at timestamptz not null default now(),
  primary key (vault_id, user_id)
);

create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references public.vaults(id) on delete cascade,
  code_sha256 text not null unique,
  label text check (label is null or char_length(label) <= 40),
  role text not null default 'member' check (role in ('owner','member')),
  invited_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days'
);

create table if not exists public.entries (
  id uuid primary key,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  kind text not null check (kind in ('idea','project')),
  open boolean not null default false,
  plain jsonb,
  iv text,
  ct text,
  kid text,
  created_by uuid not null default auth.uid() references auth.users(id),
  updated_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint entries_body check ((open and plain is not null and ct is null) or (not open and plain is null and iv is not null and ct is not null))
);
create index if not exists entries_vault_idx on public.entries(vault_id);

create table if not exists public.updates (
  id uuid primary key,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  entry_id uuid not null references public.entries(id) on delete cascade,
  plain jsonb,
  iv text,
  ct text,
  kid text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  constraint updates_body check ((plain is not null and ct is null) or (plain is null and iv is not null and ct is not null))
);
create index if not exists updates_entry_idx on public.updates(entry_id);

create table if not exists public.messages (
  id uuid primary key,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  channel text not null default 'general' check (char_length(channel) <= 64),
  iv text not null,
  ct text not null,
  kid text,
  sender uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists messages_vault_idx on public.messages(vault_id, created_at desc);
alter table public.entries add column if not exists kid text;
alter table public.updates add column if not exists kid text;
alter table public.messages add column if not exists kid text;

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.connector_tokens (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references public.vaults(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 40),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create table if not exists public.app_secrets (
  key text primary key,
  value text not null
);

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

create or replace function public.remove_member(p_vault uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not private.is_owner(p_vault) then raise exception 'only owners can remove people'; end if;
  if p_user = auth.uid() then raise exception 'you cannot remove yourself'; end if;
  delete from public.members where vault_id = p_vault and user_id = p_user;
  delete from public.push_subscriptions where vault_id = p_vault and user_id = p_user;
  delete from public.connector_tokens where vault_id = p_vault and user_id = p_user;
end $$;

create or replace function public.touch_entry()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_setting('vault.rekey', true) = '1' then
    new.updated_at = old.updated_at;
    new.updated_by = old.updated_by;
  else
    new.updated_at = now();
    new.updated_by = coalesce(auth.uid(), new.updated_by);
  end if;
  new.created_by = old.created_by;
  new.created_at = old.created_at;
  new.vault_id = old.vault_id;
  return new;
end $$;
drop trigger if exists entries_touch on public.entries;
create trigger entries_touch before update on public.entries for each row execute function public.touch_entry();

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
drop policy if exists invites_owner_read on public.invites;
create policy invites_owner_read on public.invites for select to authenticated using (private.is_owner(vault_id));
drop policy if exists invites_owner_delete on public.invites;
create policy invites_owner_delete on public.invites for delete to authenticated using (private.is_owner(vault_id));
revoke insert, update on public.invites from authenticated;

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

revoke update on public.members from authenticated, anon;
grant update (display_name) on public.members to authenticated;
revoke update on public.vaults from authenticated, anon;
grant update (name) on public.vaults to authenticated;
revoke update on public.entries from authenticated, anon;
grant update (kind, open, plain, iv, ct, kid) on public.entries to authenticated;
revoke update on public.updates from authenticated, anon;
grant update (plain, iv, ct, kid) on public.updates to authenticated;
revoke update on public.connector_tokens from authenticated, anon;
revoke all on public.app_secrets from authenticated, anon;
revoke all on public.vaults, public.members, public.invites, public.entries, public.updates, public.messages, public.push_subscriptions, public.connector_tokens from anon;
revoke execute on function public.set_role(uuid, uuid, text) from anon, public;
revoke execute on function public.remove_member(uuid, uuid) from anon, public;
grant execute on function public.set_role(uuid, uuid, text) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
revoke execute on function private.is_member(uuid) from anon, public;
revoke execute on function private.is_owner(uuid) from anon, public;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.is_owner(uuid) to authenticated;
revoke execute on function public.touch_entry() from anon, authenticated, public;

create index if not exists members_user_idx on public.members(user_id);
create index if not exists vaults_created_by_idx on public.vaults(created_by);
create index if not exists invites_invited_by_idx on public.invites(invited_by);
create index if not exists invites_vault_idx on public.invites(vault_id);
create unique index if not exists members_username_idx on public.members(vault_id, username);
create index if not exists entries_created_by_idx on public.entries(created_by);
create index if not exists entries_updated_by_idx on public.entries(updated_by);
create index if not exists updates_vault_idx on public.updates(vault_id);
create index if not exists updates_created_by_idx on public.updates(created_by);
create index if not exists messages_sender_idx on public.messages(sender);
create index if not exists push_user_idx on public.push_subscriptions(user_id);
create index if not exists push_vault_idx on public.push_subscriptions(vault_id);
create index if not exists tokens_vault_idx on public.connector_tokens(vault_id);
create index if not exists tokens_user_idx on public.connector_tokens(user_id);

do $$ begin
  begin alter publication supabase_realtime add table public.entries; exception when others then null; end;
  begin alter publication supabase_realtime add table public.updates; exception when others then null; end;
  begin alter publication supabase_realtime add table public.messages; exception when others then null; end;
  begin alter publication supabase_realtime add table public.members; exception when others then null; end;
  begin alter publication supabase_realtime add table public.vaults; exception when others then null; end;
end $$;
alter table public.entries replica identity full;
alter table public.messages replica identity full;
alter table public.updates replica identity full;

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

drop function if exists public.is_member(uuid);
drop function if exists public.is_owner(uuid);
drop function if exists public.accept_invites();
drop function if exists public.hook_before_user_created(jsonb);

create or replace function private.norm_code(t text) returns text language sql immutable set search_path = public as $$
  select upper(regexp_replace(coalesce(t, ''), '[^A-Za-z0-9]', '', 'g'));
$$;

create or replace function private.login_email(p_username text) returns text language sql immutable set search_path = public as $$
  select lower(trim(p_username)) || '@idea-vault.invalid';
$$;

create or replace function private.make_login(p_username text, p_password text)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid := gen_random_uuid(); v_user text := lower(trim(coalesce(p_username, ''))); v_email text;
begin
  if v_user !~ '^[a-z0-9_.]{3,20}$' then raise exception 'Usernames are 3 to 20 letters, numbers, dots or underscores.'; end if;
  if char_length(coalesce(p_password, '')) < 10 then raise exception 'Use a password of at least 10 characters.'; end if;
  if octet_length(p_password) > 72 then raise exception 'That password is too long.'; end if;
  v_email := private.login_email(v_user);
  if exists (select 1 from auth.users where email = v_email) then raise exception 'That username is taken.'; end if;
  perform set_config('idea_vault.registering', 'on', true);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current,
    reauthentication_token, phone_change, phone_change_token, is_sso_user, is_anonymous)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('username', v_user), now(), now(),
    '', '', '', '', '', '', '', '', false, false);
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), 'email', now(), now(), now());
  perform set_config('idea_vault.registering', 'off', true);
  return v_id;
end $$;

create or replace function private.signup_gate() returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('idea_vault.registering', true), '') <> 'on' then
    raise exception 'This vault is invite only.';
  end if;
  return new;
end $$;
drop trigger if exists idea_vault_signup_gate on auth.users;
create trigger idea_vault_signup_gate before insert on auth.users for each row execute function private.signup_gate();

create or replace function private.server_ok(p_key text) returns boolean language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from public.app_secrets where key in ('server_key_sha256', 'server_key_cf_sha256') and value = encode(extensions.digest(coalesce(p_key, ''), 'sha256'), 'hex'));
$$;

revoke all on function private.norm_code(text), private.login_email(text), private.make_login(text, text), private.signup_gate(), private.server_ok(text) from public, anon, authenticated;
grant usage on schema private to supabase_auth_admin;
grant execute on function private.signup_gate() to supabase_auth_admin;

create or replace function public.vault_exists()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.vaults);
$$;

create or replace function public.register_owner(p_setup_code text, p_username text, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_hash text; v_id uuid;
begin
  perform pg_advisory_xact_lock(4242);
  if exists (select 1 from public.vaults) then raise exception 'This vault is already set up. Sign in instead.'; end if;
  select value into v_hash from public.app_secrets where key = 'setup_code_sha256';
  if v_hash is null then raise exception 'This vault already has an owner. Sign in instead.'; end if;
  if encode(extensions.digest(private.norm_code(p_setup_code), 'sha256'), 'hex') <> v_hash then raise exception 'That setup code is not right.'; end if;
  v_id := private.make_login(p_username, p_password);
  insert into public.app_secrets(key, value) values ('owner_user', v_id::text) on conflict (key) do update set value = excluded.value;
  delete from public.app_secrets where key = 'setup_code_sha256';
end $$;

drop function if exists public.create_vault(text, jsonb, jsonb, text, text);
drop function if exists public.create_vault(text, jsonb, jsonb, text);
create or replace function public.create_vault(p_name text, p_kdf jsonb, p_verifier jsonb, p_display_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_user text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  perform pg_advisory_xact_lock(4242);
  if exists (select 1 from public.vaults) then raise exception 'vault already exists'; end if;
  if not exists (select 1 from public.app_secrets where key = 'owner_user' and value = auth.uid()::text) then
    raise exception 'Only the account made with the setup code can create the vault.';
  end if;
  select raw_user_meta_data->>'username' into v_user from auth.users where id = auth.uid();
  insert into public.vaults(name, kdf, verifier, created_by) values (p_name, p_kdf, p_verifier, auth.uid()) returning id into v_id;
  insert into public.members(vault_id, user_id, username, display_name, role)
    values (v_id, auth.uid(), v_user, nullif(trim(p_display_name), ''), 'owner');
  delete from public.app_secrets where key = 'owner_user';
  return v_id;
end $$;

create or replace function public.create_invite(p_vault uuid, p_label text, p_role text default 'member')
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_alpha text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; v_bytes bytea := extensions.gen_random_bytes(12); v_code text := ''; i int;
begin
  if not private.is_owner(p_vault) then raise exception 'only owners can invite people'; end if;
  if p_role not in ('owner','member') then raise exception 'bad role'; end if;
  for i in 0..11 loop
    v_code := v_code || substr(v_alpha, (get_byte(v_bytes, i) % 31) + 1, 1);
    if i in (3, 7) then v_code := v_code || '-'; end if;
  end loop;
  insert into public.invites(vault_id, code_sha256, label, role, invited_by)
    values (p_vault, encode(extensions.digest(private.norm_code(v_code), 'sha256'), 'hex'), nullif(left(trim(coalesce(p_label, '')), 40), ''), p_role, auth.uid());
  return v_code;
end $$;

create or replace function public.join_with_invite(p_code text, p_username text, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_inv public.invites; v_id uuid;
begin
  select * into v_inv from public.invites
    where code_sha256 = encode(extensions.digest(private.norm_code(p_code), 'sha256'), 'hex') and expires_at > now()
    for update;
  if v_inv.id is null then raise exception 'That invite code is not right, or it has expired.'; end if;
  v_id := private.make_login(p_username, p_password);
  insert into public.members(vault_id, user_id, username, display_name, role)
    values (v_inv.vault_id, v_id, lower(trim(p_username)), v_inv.label, v_inv.role);
  delete from public.invites where id = v_inv.id;
end $$;

create or replace function public.reset_member_password(p_vault uuid, p_user uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not private.is_owner(p_vault) then raise exception 'only owners can reset passwords'; end if;
  if not exists (select 1 from public.members where vault_id = p_vault and user_id = p_user) then raise exception 'not in this vault'; end if;
  if char_length(coalesce(p_password, '')) < 10 then raise exception 'Use a password of at least 10 characters.'; end if;
  if octet_length(p_password) > 72 then raise exception 'That password is too long.'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now() where id = p_user;
end $$;

create or replace function public.push_targets(p_key text, p_vault uuid, p_exclude uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not private.server_ok(p_key) then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'vapid_public', (select value from public.app_secrets where key = 'vapid_public'),
    'vapid_private', (select value from public.app_secrets where key = 'vapid_private'),
    'subs', coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
      from public.push_subscriptions s where s.vault_id = p_vault and s.user_id <> p_exclude), '[]'::jsonb));
end $$;

create or replace function public.push_drop(p_key text, p_endpoint text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not private.server_ok(p_key) then raise exception 'forbidden'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;
end $$;

create or replace function public.push_vapid(p_key text, p_public text, p_private text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not private.server_ok(p_key) then raise exception 'forbidden'; end if;
  perform pg_advisory_xact_lock(4343);
  if not exists (select 1 from public.app_secrets where key = 'vapid_public') then
    insert into public.app_secrets(key, value) values ('vapid_public', p_public), ('vapid_private', p_private);
  end if;
  return (select value from public.app_secrets where key = 'vapid_public');
end $$;

create or replace function private.mcp_ctx(p_key text, out token_id uuid, out vault_id uuid, out user_id uuid, out label text)
language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_key is null or char_length(p_key) < 20 or char_length(p_key) > 200 then raise exception 'unknown key'; end if;
  select t.id, t.vault_id, t.user_id, t.label into token_id, vault_id, user_id, label
    from public.connector_tokens t
    join public.members m on m.vault_id = t.vault_id and m.user_id = t.user_id
    where t.token_hash = encode(extensions.digest(p_key, 'sha256'), 'hex');
  if token_id is null then raise exception 'unknown key'; end if;
end $$;
revoke all on function private.mcp_ctx(text) from public, anon, authenticated;

create or replace function public.mcp_call(p_key text, p_op text, p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; v_id uuid; v_out jsonb; v_kind text;
begin
  select * into c from private.mcp_ctx(p_key);
  update public.connector_tokens set last_used_at = now() where id = c.token_id;
  if p_op = 'whoami' then
    return jsonb_build_object('label', c.label);
  elsif p_op = 'list' then
    v_kind := nullif(p_args->>'kind', '');
    return jsonb_build_object(
      'shared', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'plain', e.plain, 'updated_at', e.updated_at, 'created_at', e.created_at) order by e.updated_at desc)
        from public.entries e where e.vault_id = c.vault_id and e.open and (v_kind is null or e.kind = v_kind)), '[]'::jsonb),
      'private_count', (select count(*) from public.entries e where e.vault_id = c.vault_id and not e.open and (v_kind is null or e.kind = v_kind)));
  end if;
  v_id := (p_args->>'id')::uuid;
  if p_op = 'add_idea' then
    insert into public.entries(id, vault_id, kind, open, plain, created_by, updated_by)
      values (v_id, c.vault_id, 'idea', true, p_args->'plain', c.user_id, c.user_id);
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  if not exists (select 1 from public.entries e where e.id = v_id and e.vault_id = c.vault_id and e.open) then
    raise exception 'No shared item with that id. It may be private.';
  end if;
  if p_op = 'get' then
    select jsonb_build_object('id', e.id, 'kind', e.kind, 'plain', e.plain, 'updated_at', e.updated_at, 'created_at', e.created_at,
      'notes', coalesce((select jsonb_agg(x.j) from (select jsonb_build_object('at', u.created_at, 'plain', u.plain) j from public.updates u
        where u.entry_id = e.id and u.plain is not null order by u.created_at desc limit 30) x), '[]'::jsonb))
      into v_out from public.entries e where e.id = v_id;
    return v_out;
  elsif p_op = 'set_plain' then
    update public.entries set plain = p_args->'plain', updated_by = c.user_id where id = v_id and open;
    return jsonb_build_object('ok', true);
  elsif p_op = 'add_note' then
    insert into public.updates(id, vault_id, entry_id, plain, created_by) values (gen_random_uuid(), c.vault_id, v_id, p_args->'plain', c.user_id);
    return jsonb_build_object('ok', true);
  end if;
  raise exception 'unknown op';
end $$;

revoke execute on function public.vault_exists(), public.register_owner(text, text, text), public.create_vault(text, jsonb, jsonb, text),
  public.create_invite(uuid, text, text), public.join_with_invite(text, text, text), public.reset_member_password(uuid, uuid, text),
  public.push_targets(text, uuid, uuid), public.push_drop(text, text), public.push_vapid(text, text, text), public.mcp_call(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.vault_exists(), public.register_owner(text, text, text), public.join_with_invite(text, text, text),
  public.push_targets(text, uuid, uuid), public.push_drop(text, text), public.push_vapid(text, text, text), public.mcp_call(text, text, jsonb)
  to anon, authenticated;
grant execute on function public.create_vault(text, jsonb, jsonb, text), public.create_invite(uuid, text, text), public.reset_member_password(uuid, uuid, text)
  to authenticated;

create or replace function private.check_kid()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.ct is null or current_setting('vault.rekey', true) = '1' then return new; end if;
  if new.kid is distinct from (select kdf->>'salt' from public.vaults where id = new.vault_id) then
    raise exception 'passphrase_changed: The vault passphrase was changed. Reopen the app and enter the new one.';
  end if;
  return new;
end $$;
drop trigger if exists entries_kid on public.entries;
create trigger entries_kid before insert or update on public.entries for each row execute function private.check_kid();
drop trigger if exists updates_kid on public.updates;
create trigger updates_kid before insert or update on public.updates for each row execute function private.check_kid();
drop trigger if exists messages_kid on public.messages;
create trigger messages_kid before insert or update on public.messages for each row execute function private.check_kid();

revoke all on function private.check_kid() from public, anon, authenticated;

create table if not exists public.stickers (
  id uuid primary key,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  iv text not null,
  ct text not null,
  kid text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists stickers_vault_idx on public.stickers(vault_id, created_at desc);
create index if not exists stickers_creator_idx on public.stickers(created_by);
alter table public.stickers enable row level security;
revoke all on public.stickers from anon;
drop policy if exists stickers_read on public.stickers;
create policy stickers_read on public.stickers for select to authenticated using (private.is_member(vault_id));
drop policy if exists stickers_insert on public.stickers;
create policy stickers_insert on public.stickers for insert to authenticated with check (private.is_member(vault_id) and created_by = (select auth.uid()));
drop policy if exists stickers_delete on public.stickers;
create policy stickers_delete on public.stickers for delete to authenticated using (private.is_member(vault_id));
drop trigger if exists stickers_kid on public.stickers;
create trigger stickers_kid before insert or update on public.stickers for each row execute function private.check_kid();
do $$ begin
  begin alter publication supabase_realtime add table public.stickers; exception when others then null; end;
end $$;
alter table public.stickers replica identity full;

update storage.buckets set file_size_limit = 27262976 where id = 'vault-files';

create table if not exists public.reactions (
  id uuid primary key,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id),
  iv text not null,
  ct text not null,
  kid text,
  created_at timestamptz not null default now(),
  unique (message_id, user_id)
);
create index if not exists reactions_vault_idx on public.reactions(vault_id);
create index if not exists reactions_user_idx on public.reactions(user_id);
alter table public.reactions enable row level security;
revoke all on public.reactions from anon;
revoke update on public.reactions from authenticated;
grant select, insert, delete on public.reactions to authenticated;
grant update (iv, ct, kid) on public.reactions to authenticated;
drop policy if exists reactions_read on public.reactions;
create policy reactions_read on public.reactions for select to authenticated using (private.is_member(vault_id));
drop policy if exists reactions_insert on public.reactions;
create policy reactions_insert on public.reactions for insert to authenticated with check (
  private.is_member(vault_id) and user_id = (select auth.uid())
  and exists (select 1 from public.messages m where m.id = message_id and m.vault_id = reactions.vault_id));
drop policy if exists reactions_update on public.reactions;
create policy reactions_update on public.reactions for update to authenticated using (user_id = (select auth.uid()) and private.is_member(vault_id)) with check (user_id = (select auth.uid()));
drop policy if exists reactions_delete on public.reactions;
create policy reactions_delete on public.reactions for delete to authenticated using (user_id = (select auth.uid()));
drop trigger if exists reactions_kid on public.reactions;
create trigger reactions_kid before insert or update on public.reactions for each row execute function private.check_kid();
do $$ begin
  begin alter publication supabase_realtime add table public.reactions; exception when others then null; end;
end $$;
alter table public.reactions replica identity full;

create table if not exists public.avatars (
  id uuid primary key,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  iv text not null,
  ct text not null,
  kid text,
  updated_at timestamptz not null default now(),
  unique (vault_id, user_id)
);
create index if not exists avatars_user_idx on public.avatars(user_id);
alter table public.avatars enable row level security;
revoke all on public.avatars from anon;
revoke update on public.avatars from authenticated;
grant select, insert, delete on public.avatars to authenticated;
grant update (iv, ct, kid, updated_at) on public.avatars to authenticated;
drop policy if exists avatars_read on public.avatars;
create policy avatars_read on public.avatars for select to authenticated using (private.is_member(vault_id));
drop policy if exists avatars_insert on public.avatars;
create policy avatars_insert on public.avatars for insert to authenticated with check (private.is_member(vault_id) and user_id = (select auth.uid()));
drop policy if exists avatars_update on public.avatars;
create policy avatars_update on public.avatars for update to authenticated using (user_id = (select auth.uid()) and private.is_member(vault_id)) with check (user_id = (select auth.uid()));
drop policy if exists avatars_delete on public.avatars;
create policy avatars_delete on public.avatars for delete to authenticated using (user_id = (select auth.uid()));
drop trigger if exists avatars_kid on public.avatars;
create trigger avatars_kid before insert or update on public.avatars for each row execute function private.check_kid();
do $$ begin
  begin alter publication supabase_realtime add table public.avatars; exception when others then null; end;
end $$;
alter table public.avatars replica identity full;

create table if not exists public.chat_reads (
  vault_id uuid not null references public.vaults(id) on delete cascade,
  channel text not null check (char_length(channel) <= 64),
  user_id uuid not null references auth.users(id) on delete cascade,
  delivered_upto timestamptz,
  seen_upto timestamptz,
  updated_at timestamptz not null default now(),
  primary key (vault_id, channel, user_id)
);
create index if not exists chat_reads_user_idx on public.chat_reads(user_id);
alter table public.chat_reads enable row level security;
revoke all on public.chat_reads from anon, authenticated;
grant select on public.chat_reads to authenticated;
drop policy if exists chat_reads_read on public.chat_reads;
create policy chat_reads_read on public.chat_reads for select to authenticated using (private.is_member(vault_id));
do $$ begin
  begin alter publication supabase_realtime add table public.chat_reads; exception when others then null; end;
end $$;

create or replace function private.bump_read(p_vault uuid, p_channel text, p_user uuid, p_delivered timestamptz, p_seen timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare d timestamptz := case when coalesce(p_delivered, p_seen) is null then null else least(greatest(p_delivered, p_seen), now()) end; s timestamptz := case when p_seen is null then null else least(p_seen, now()) end;
begin
  if d is null and s is null then return; end if;
  insert into public.chat_reads as r (vault_id, channel, user_id, delivered_upto, seen_upto, updated_at)
    values (p_vault, p_channel, p_user, d, s, now())
  on conflict (vault_id, channel, user_id) do update set
    delivered_upto = greatest(r.delivered_upto, excluded.delivered_upto),
    seen_upto = greatest(r.seen_upto, excluded.seen_upto),
    updated_at = now()
  where excluded.delivered_upto > coalesce(r.delivered_upto, '-infinity') or excluded.seen_upto > coalesce(r.seen_upto, '-infinity');
end $$;
revoke all on function private.bump_read(uuid, text, uuid, timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public.mark_chat(p_vault uuid, p_channel text, p_delivered timestamptz default null, p_seen timestamptz default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not private.is_member(p_vault) then raise exception 'forbidden'; end if;
  if p_channel is null or char_length(p_channel) > 64 then raise exception 'bad channel'; end if;
  perform private.bump_read(p_vault, p_channel, auth.uid(), p_delivered, p_seen);
end $$;
revoke all on function public.mark_chat(uuid, text, timestamptz, timestamptz) from public, anon;
grant execute on function public.mark_chat(uuid, text, timestamptz, timestamptz) to authenticated;

create or replace function public.push_targets(p_key text, p_vault uuid, p_exclude uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not private.server_ok(p_key) then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'vapid_public', (select value from public.app_secrets where key = 'vapid_public'),
    'vapid_private', (select value from public.app_secrets where key = 'vapid_private'),
    'subs', coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'user_id', s.user_id))
      from public.push_subscriptions s where s.vault_id = p_vault and s.user_id <> p_exclude), '[]'::jsonb));
end $$;

create or replace function public.push_delivered(p_key text, p_message uuid, p_users uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare m record; u uuid;
begin
  if not private.server_ok(p_key) then raise exception 'forbidden'; end if;
  select vault_id, channel, sender, created_at into m from public.messages where id = p_message;
  if m is null then return; end if;
  foreach u in array coalesce(p_users, '{}') loop
    if u <> m.sender and exists (select 1 from public.members x where x.vault_id = m.vault_id and x.user_id = u) then
      perform private.bump_read(m.vault_id, m.channel, u, m.created_at, null);
    end if;
  end loop;
end $$;
revoke all on function public.push_delivered(text, uuid, uuid[]) from public;
grant execute on function public.push_delivered(text, uuid, uuid[]) to anon, authenticated;

drop function if exists public.rekey_vault(uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb);
drop function if exists public.rekey_vault(uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb);
create or replace function public.rekey_vault(p_vault uuid, p_old_salt text, p_kdf jsonb, p_verifier jsonb, p_entries jsonb, p_updates jsonb, p_messages jsonb, p_stickers jsonb default '[]'::jsonb, p_reactions jsonb default '[]'::jsonb, p_avatars jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_salt text; v_new text := p_kdf->>'salt'; n int; want int;
begin
  if not private.is_owner(p_vault) then raise exception 'Only an owner can change the vault passphrase.'; end if;
  if p_kdf->>'alg' is distinct from 'PBKDF2' or p_kdf->>'hash' is distinct from 'SHA-256' or coalesce((p_kdf->>'iterations')::int, 0) < 100000 or coalesce(char_length(v_new), 0) < 16 then
    raise exception 'Bad key settings';
  end if;
  if jsonb_typeof(p_verifier->'iv') is distinct from 'string' or jsonb_typeof(p_verifier->'ct') is distinct from 'string' then raise exception 'Bad verifier'; end if;
  if jsonb_typeof(p_entries) <> 'array' or jsonb_typeof(p_updates) <> 'array' or jsonb_typeof(p_messages) <> 'array' or jsonb_typeof(p_stickers) <> 'array' or jsonb_typeof(p_reactions) <> 'array' or jsonb_typeof(p_avatars) <> 'array' then raise exception 'Bad payload'; end if;

  select kdf->>'salt' into v_salt from public.vaults where id = p_vault for update;
  if v_salt is null or v_salt is distinct from p_old_salt then raise exception 'changed_elsewhere'; end if;

  select count(*) into n from public.entries e where e.vault_id = p_vault and not e.open
    and not exists (select 1 from jsonb_array_elements(p_entries) x where (x->>'id')::uuid = e.id and not (x->>'open')::boolean and x->>'prev' = e.ct);
  if n > 0 then raise exception 'changed_elsewhere'; end if;
  select count(*) into n from public.updates u where u.vault_id = p_vault and u.plain is null
    and not exists (select 1 from jsonb_array_elements(p_updates) x where (x->>'id')::uuid = u.id and x->>'prev' = u.ct);
  if n > 0 then raise exception 'changed_elsewhere'; end if;
  select count(*) into n from public.messages m where m.vault_id = p_vault
    and not exists (select 1 from jsonb_array_elements(p_messages) x where (x->>'id')::uuid = m.id and x->>'prev' = m.ct);
  if n > 0 then raise exception 'changed_elsewhere'; end if;
  select count(*) into n from public.stickers s where s.vault_id = p_vault
    and not exists (select 1 from jsonb_array_elements(p_stickers) x where (x->>'id')::uuid = s.id and x->>'prev' = s.ct);
  if n > 0 then raise exception 'changed_elsewhere'; end if;
  select count(*) into n from public.reactions r where r.vault_id = p_vault
    and not exists (select 1 from jsonb_array_elements(p_reactions) x where (x->>'id')::uuid = r.id and x->>'prev' = r.ct);
  if n > 0 then raise exception 'changed_elsewhere'; end if;
  select count(*) into n from public.avatars a where a.vault_id = p_vault
    and not exists (select 1 from jsonb_array_elements(p_avatars) x where (x->>'id')::uuid = a.id and x->>'prev' = a.ct);
  if n > 0 then raise exception 'changed_elsewhere'; end if;

  perform set_config('vault.rekey', '1', true);

  select count(*) into want from jsonb_array_elements(p_entries) x where not (x->>'open')::boolean;
  update public.entries e set iv = x->>'iv', ct = x->>'ct', kid = v_new
    from jsonb_array_elements(p_entries) x
    where e.id = (x->>'id')::uuid and e.vault_id = p_vault and not e.open and not (x->>'open')::boolean and e.ct = x->>'prev';
  get diagnostics n = row_count;
  if n <> want then raise exception 'changed_elsewhere'; end if;

  select count(*) into want from jsonb_array_elements(p_entries) x where (x->>'open')::boolean;
  update public.entries e set plain = x->'plain'
    from jsonb_array_elements(p_entries) x
    where e.id = (x->>'id')::uuid and e.vault_id = p_vault and e.open and (x->>'open')::boolean and e.plain = x->'prev' and jsonb_typeof(x->'plain') = 'object';
  get diagnostics n = row_count;
  if n <> want then raise exception 'changed_elsewhere'; end if;

  update public.updates u set iv = x->>'iv', ct = x->>'ct', kid = v_new
    from jsonb_array_elements(p_updates) x
    where u.id = (x->>'id')::uuid and u.vault_id = p_vault and u.plain is null and u.ct = x->>'prev';
  get diagnostics n = row_count;
  if n <> jsonb_array_length(p_updates) then raise exception 'changed_elsewhere'; end if;

  update public.messages m set iv = x->>'iv', ct = x->>'ct', kid = v_new
    from jsonb_array_elements(p_messages) x
    where m.id = (x->>'id')::uuid and m.vault_id = p_vault and m.ct = x->>'prev';
  get diagnostics n = row_count;
  if n <> jsonb_array_length(p_messages) then raise exception 'changed_elsewhere'; end if;

  update public.stickers s set iv = x->>'iv', ct = x->>'ct', kid = v_new
    from jsonb_array_elements(p_stickers) x
    where s.id = (x->>'id')::uuid and s.vault_id = p_vault and s.ct = x->>'prev';
  get diagnostics n = row_count;
  if n <> jsonb_array_length(p_stickers) then raise exception 'changed_elsewhere'; end if;

  update public.reactions r set iv = x->>'iv', ct = x->>'ct', kid = v_new
    from jsonb_array_elements(p_reactions) x
    where r.id = (x->>'id')::uuid and r.vault_id = p_vault and r.ct = x->>'prev';
  get diagnostics n = row_count;
  if n <> jsonb_array_length(p_reactions) then raise exception 'changed_elsewhere'; end if;

  update public.avatars a set iv = x->>'iv', ct = x->>'ct', kid = v_new
    from jsonb_array_elements(p_avatars) x
    where a.id = (x->>'id')::uuid and a.vault_id = p_vault and a.ct = x->>'prev';
  get diagnostics n = row_count;
  if n <> jsonb_array_length(p_avatars) then raise exception 'changed_elsewhere'; end if;

  update public.vaults set kdf = p_kdf, verifier = p_verifier where id = p_vault;
  perform set_config('vault.rekey', '', true);
end $$;

revoke execute on function public.rekey_vault(uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.rekey_vault(uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;
