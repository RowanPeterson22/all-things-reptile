-- NOT YET APPLIED. Written 20 Dec 2026 (feature/accounts); Rowan applies it to
-- the atr project (ledcvbyiqkygcdleucqo) after review, then merges
-- feature/accounts straight away: the new code reads the columns added here
-- (scans fail until it's applied), and main's code doesn't use them. The old
-- email waitlist is dropped by the next migration, after the merge.
--
-- ATR keeper accounts (D7 step 1), My animals and plaque ownership.
-- Decided by Rowan, 20 Dec 2026:
--   * Registering a plaque needs an ATR account (Supabase Auth: email code or
--     link, plus passkeys). The plaque email waitlist goes.
--   * One owner per plaque, proven by a private claim code packed with the
--     plaque (not printed on it). Only its hash is stored here.
--   * A claimed plaque becomes an animal in the keeper's My animals; animals
--     can also be added without a plaque.
--
-- Accounts live in Supabase Auth (auth.users). The app signs in with the
-- publishable key; every read and write of these tables still goes through
-- the server (/api/plaque, secret key) after it checks the keeper's access
-- token. Same pattern as every ATR table: RLS on, no client access,
-- service_role DML only, explicit grants.

-- One row per keeper: settings that aren't part of the login itself.
create table public.keepers (
  user_id            uuid primary key references auth.users (id) on delete cascade,
  display_name       text check (display_name is null or char_length(btrim(display_name)) between 1 and 60),
  marketing_consent  boolean not null default false,
  consent_at         timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (marketing_consent = (consent_at is not null))
);
comment on table public.keepers is 'ATR keeper settings (D7). One row per Supabase Auth user. marketing_consent is opt-in, unticked by default; consent_at is when it was first given. Server only.';

-- My animals.
create table public.animals (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  species      text not null check (species ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(species) <= 100),
  name         text check (name is null or char_length(btrim(name)) between 1 and 40),
  plaque_code  text unique references public.plaques (code) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index animals_user on public.animals (user_id, created_at);
comment on table public.animals is 'My animals: a keeper''s animals (species = app slug, D4), optionally linked to the plaque they claimed. Server only.';

-- Per-species plaques (Rowan, 20 Dec 2026): each species gets its own plaque
-- (a keeper with all three beardies wants the right one on each tank). A
-- plaque names one species, or a group for generic plaques; at least one.
-- Only a few are pre-printed; the rest are printed on demand.
alter table public.plaques
  add column species text check (species is null or (species ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(species) <= 100)),
  alter column group_slug drop not null,
  add constraint plaques_species_or_group check (species is not null or group_slug is not null);
create index plaques_species on public.plaques (species);
comment on column public.plaques.species is 'The one species this plaque is for (app slug, D4). Null for a generic group plaque.';

-- Plaque ownership. claim_code_hash: PBKDF2-SHA256 of the packed claim code
-- (lib/claimCode.js format "pbkdf2-sha256$<iterations>$<salt>$<hash>").
-- A plaque without one can't be claimed (e.g. test plaques made before this).
alter table public.plaques
  add column claim_code_hash text check (claim_code_hash is null or (char_length(claim_code_hash) <= 200 and claim_code_hash ~ '^pbkdf2-sha256\$[0-9]{5,7}\$[A-Za-z0-9_-]{16,64}\$[A-Za-z0-9_-]{32,128}$')),
  add column owner_user_id uuid references auth.users (id) on delete set null,
  add column claimed_at timestamptz;
-- No (owner is null) = (claimed_at is null) check: deleting an account nulls
-- owner_user_id through the foreign key, and this trigger clears claimed_at
-- with it, so the plaque can be claimed again (with its claim code).
create or replace function public.plaques_owner_cleared()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.owner_user_id is null then
    new.claimed_at := null;
  end if;
  return new;
end;
$$;
revoke all on function public.plaques_owner_cleared() from public, anon, authenticated;
create trigger plaques_owner_cleared before insert or update on public.plaques
  for each row execute function public.plaques_owner_cleared();
create index plaques_owner on public.plaques (owner_user_id);
comment on column public.plaques.claim_code_hash is 'Hash of the private claim code packed with the plaque. Never store the code itself.';

-- Keep updated_at honest (plaques_touch() comes from the plaques migration).
create trigger keepers_touch before update on public.keepers
  for each row execute function public.plaques_touch();
create trigger animals_touch before update on public.animals
  for each row execute function public.plaques_touch();

-- A repeat opt-in keeps the time consent was first given.
create or replace function public.keepers_keep_consent()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.marketing_consent and new.marketing_consent then
    new.consent_at := old.consent_at;
  end if;
  return new;
end;
$$;
revoke all on function public.keepers_keep_consent() from public, anon, authenticated;
create trigger keepers_keep_consent before update on public.keepers
  for each row execute function public.keepers_keep_consent();

-- RLS on, no client access, service_role DML only.
alter table public.keepers enable row level security;
alter table public.animals enable row level security;
create policy "no client access" on public.keepers as restrictive for all to anon, authenticated using (false) with check (false);
create policy "no client access" on public.animals as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on table public.keepers, public.animals from anon, authenticated, public;
revoke all on table public.keepers, public.animals from service_role;
grant select, insert, update, delete on table public.keepers to service_role;
grant select, insert, update, delete on table public.animals to service_role;

-- My animals and Account become built sections. Their seeded rows said
-- "soon / testers" (placeholders); switch them on: before launch a tester
-- still needs each section ticked in /admin → Testers (admins see them), and
-- after launch everyone can register plaques (the expo is 7 Feb 2027).
update public.app_sections set status = 'live', audience = 'everyone', updated_at = now() where key in ('collection', 'account');

-- They can be given to testers one by one.
alter table public.beta_testers drop constraint beta_testers_sections_known;
alter table public.beta_testers add constraint beta_testers_sections_known
  check (sections <@ array['id', 'species', 'care', 'licensing', 'glossary', 'search', 'credits', 'collection', 'account']::text[]);
alter table public.beta_settings drop constraint beta_settings_sections_known;
alter table public.beta_settings add constraint beta_settings_sections_known
  check (default_sections <@ array['id', 'species', 'care', 'licensing', 'glossary', 'search', 'credits', 'collection', 'account']::text[]);
