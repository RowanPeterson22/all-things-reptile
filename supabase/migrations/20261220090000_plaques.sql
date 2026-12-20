-- Applied to the atr project (ledcvbyiqkygcdleucqo) on 20 Dec 2026 via the
-- Supabase MCP, at Rowan's go-ahead (feature/plaques, PR #2).
--
-- QR plaques (Lake Macquarie expo, 7 Feb 2027). Every plaque has a unique
-- 4-character code printed as HTTPS://ATR.PET/XXXX (20 characters: QR version
-- 1 at level M; never lengthen it). A scan is served by /api/plaque, which
-- looks the code up, logs the scan and 302s to the plaque's destination.
--
-- plaque_groups          species groups a plaque covers (data, editable later;
--                        the seed below is Rowan's draft, 19 Dec 2026).
-- plaques                one row per printed code.
-- plaque_scans           one row per scan. Never an IP address: city-level
--                        place from Vercel's geo headers, a coarse device type,
--                        camera vs in-app, and where we sent them.
-- plaque_registrations   the email waitlist until ATR logins exist (D7).
--
-- Same pattern as every ATR table: RLS on, no client access, service_role DML
-- only, explicit grants (projects created after 30 Oct 2026 don't expose new
-- tables to the Data API by themselves, and anon/authenticated get nothing).

-- Codes: 4 characters from 31 symbols (2-9 and A-Z without I, L, O; 0 and 1
-- are out too), so nothing on a plaque can be misread. 31^4 = 923,521 codes.

create table public.plaque_groups (
  slug          text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  name          text not null check (char_length(btrim(name)) between 1 and 80),
  species       text[] not null check (cardinality(species) between 1 and 20),
  sort_order    integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
comment on table public.plaque_groups is 'QR plaque species groups (e.g. Bearded Dragon → central, eastern, pygmy). species holds app slugs (D4). Server only.';

create table public.plaques (
  code          text primary key check (code ~ '^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{4}$'),
  group_slug    text not null references public.plaque_groups (slug) on update cascade on delete restrict,
  -- Optional override. Only our own sites, never an open redirect.
  destination   text check (destination is null or (char_length(destination) <= 300 and destination ~ '^https://(app\.)?allthingsreptile\.com\.au(/[A-Za-z0-9/_.~?=&%-]*)?$')),
  batch         text check (batch is null or char_length(batch) <= 80),
  status        text not null default 'active' check (status in ('active', 'retired')),
  created_at    timestamptz not null default now()
);
create index plaques_group on public.plaques (group_slug);
create index plaques_batch on public.plaques (batch);
comment on table public.plaques is 'One row per printed QR plaque code (HTTPS://ATR.PET/<code>). Retired codes get the friendly not-found page. Server only.';
comment on column public.plaques.destination is 'Overrides the group page. https://allthingsreptile.com.au or https://app.allthingsreptile.com.au only.';

create table public.plaque_scans (
  id            bigint generated always as identity primary key,
  code          text not null references public.plaques (code) on delete cascade,
  scanned_at    timestamptz not null default now(),
  city          text check (city is null or char_length(city) <= 80),
  region        text check (region is null or char_length(region) <= 10),
  country       text check (country is null or char_length(country) <= 2),
  device        text not null check (device in ('ios', 'android', 'mobile', 'tablet', 'desktop', 'bot', 'other')),
  source        text not null check (source in ('camera', 'app')),
  destination   text not null check (char_length(destination) <= 300)
);
create index plaque_scans_code on public.plaque_scans (code, scanned_at desc);
comment on table public.plaque_scans is 'QR plaque scans. No IP address or user agent is ever stored: city-level place, coarse device type, camera vs in-app (?src=app) and the destination served. Server only.';

create table public.plaque_registrations (
  id                    bigint generated always as identity primary key,
  code                  text not null references public.plaques (code) on delete cascade,
  email                 text not null check (char_length(email) between 3 and 254 and email = lower(email) and email ~ '^[!-?A-~]+@[!-?A-~]+\.[!-?A-~]+$'),
  species               text not null check (species ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(species) <= 100),
  marketing_consent     boolean not null default false,
  consent_at            timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (marketing_consent = (consent_at is not null)),
  unique (code, email)
);
comment on table public.plaque_registrations is 'Plaque registration waitlist until ATR logins exist (D7). marketing_consent is opt-in (unticked by default); consent_at is when it was given. Server only.';

-- Keep updated_at honest on plaque_groups and plaque_registrations.
create or replace function public.plaques_touch()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.plaques_touch() from public, anon, authenticated;
create trigger plaque_groups_touch before update on public.plaque_groups
  for each row execute function public.plaques_touch();
create trigger plaque_registrations_touch before update on public.plaque_registrations
  for each row execute function public.plaques_touch();

-- A repeat opt-in keeps the time consent was first given.
create or replace function public.plaque_registrations_keep_consent()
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
revoke all on function public.plaque_registrations_keep_consent() from public, anon, authenticated;
create trigger plaque_registrations_keep_consent before update on public.plaque_registrations
  for each row execute function public.plaque_registrations_keep_consent();

-- RLS on, no client access, service_role DML only (scans: no UPDATE, it's a log).
alter table public.plaque_groups enable row level security;
alter table public.plaques enable row level security;
alter table public.plaque_scans enable row level security;
alter table public.plaque_registrations enable row level security;
create policy "no client access" on public.plaque_groups as restrictive for all to anon, authenticated using (false) with check (false);
create policy "no client access" on public.plaques as restrictive for all to anon, authenticated using (false) with check (false);
create policy "no client access" on public.plaque_scans as restrictive for all to anon, authenticated using (false) with check (false);
create policy "no client access" on public.plaque_registrations as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on table public.plaque_groups, public.plaques, public.plaque_scans, public.plaque_registrations from anon, authenticated, public;
revoke all on table public.plaque_groups, public.plaques, public.plaque_scans, public.plaque_registrations from service_role;
grant select, insert, update, delete on table public.plaque_groups to service_role;
grant select, insert, update, delete on table public.plaques to service_role;
grant select, insert, delete on table public.plaque_scans to service_role;
grant select, insert, update, delete on table public.plaque_registrations to service_role;

-- Draft starter groups (Rowan, 19 Dec 2026; he may change them). Slugs are the
-- app's (src/data/speciesContent.json). Black-headed Python is the snake, not
-- the monitor.
insert into public.plaque_groups (slug, name, species, sort_order) values
  ('bearded-dragon',     'Bearded Dragon',      array['central-bearded-dragon', 'eastern-bearded-dragon', 'pygmy-bearded-dragon'], 10),
  ('blue-tongue-skink',  'Blue-tongue Skink',   array['eastern-blue-tongue-skink', 'northern-blue-tongue-skink', 'blotched-blue-tongue-skink'], 20),
  ('carpet-python',      'Carpet Python',       array['carpet-python', 'jungle-carpet-python', 'diamond-python', 'bredli-python'], 30),
  ('childrens-python',   'Children''s Python',  array['childrens-python', 'stimsons-python', 'spotted-python', 'pygmy-python'], 40),
  ('woma-python',        'Woma Python',         array['woma-python'], 50),
  ('black-headed-python','Black-headed Python', array['black-headed-python'], 60),
  ('thick-tailed-gecko', 'Thick-tailed Gecko',  array['thick-tailed-gecko'], 70),
  ('eastern-water-dragon','Eastern Water Dragon', array['eastern-water-dragon'], 80),
  ('ackie-monitor',      'Ackie Monitor',       array['ackie-monitor'], 90),
  ('green-tree-frog',    'Green Tree Frog',     array['green-tree-frog'], 100);
