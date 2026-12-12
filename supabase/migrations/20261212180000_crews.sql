-- Crews: up to 8 people, invite only, one weekly goal in smooth miles.
--
-- ADDITIVE ONLY. Four new tables and their functions. Nothing existing is
-- altered or dropped; public.drives is only ever read.
--
-- What a crewmate may see: display name, smooth miles this week, improvement.
-- Nothing else, and the database is what enforces that:
--   * The tables have row-level security on, no policies, and no grants. The app
--     cannot read or write them directly, signed in or not.
--   * Everything goes through the functions below. crew_view() builds its answer
--     field by field. It never returns an account id, an email, a place or a time.
--   * Crewmates' miles are whole numbers, frozen once a day. Live numbers would
--     tell a crewmate when you had just been driving. So would a late upload, or
--     the time it takes to count a fresh drive, so neither happens until tomorrow.
--   * Smooth miles are worked out here from the drives themselves. Nobody sends
--     in their own total.

create table if not exists public.crews (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(name) between 2 and 24),
  code       text not null unique,
  owner_id   uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.crew_members (
  id           uuid primary key default gen_random_uuid(),   -- what crewmates see instead of an account id
  crew_id      uuid not null references public.crews(id) on delete cascade,
  user_id      uuid not null unique references auth.users(id) on delete cascade,  -- one crew each
  display_name text not null check (length(display_name) between 1 and 24),
  joined_at    timestamptz not null default now(),
  -- What crewmates see, and the day it was frozen.
  seen_day     timestamptz,
  seen_miles   int not null default 0,
  seen_better  int,
  seen_last    int not null default 0
);
create index if not exists crew_members_crew_idx on public.crew_members (crew_id);

-- Every try at joining or starting a crew, for the rate limit. Cleared after a day.
create table if not exists public.crew_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists crew_attempts_user_idx on public.crew_attempts (user_id, at);

-- One row per crew member's drive, so a GPS track is only walked once.
create table if not exists public.crew_drive_miles (
  user_id    uuid not null references auth.users(id) on delete cascade,
  start_time bigint not null,
  smooth_mi  double precision not null,
  total_mi   double precision not null,
  primary key (user_id, start_time)
);

alter table public.crews            enable row level security;
alter table public.crew_members     enable row level security;
alter table public.crew_attempts    enable row level security;
alter table public.crew_drive_miles enable row level security;
revoke all on public.crews, public.crew_members, public.crew_attempts, public.crew_drive_miles
  from public, anon, authenticated;

-- ── Helpers (not callable by the app) ─────────────────────────────────────────

-- 10 characters from 32 that can't be misread: 50 bits, from a secure source.
create or replace function public.crew_new_code() returns text
language plpgsql volatile set search_path = public, extensions, pg_temp as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  raw text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  out text := '';
begin
  -- Hex pairs 1-6 and 10-13 of a v4 uuid are fully random; skip the fixed bits.
  for i in 1..6 loop
    out := out || substr(alphabet, (('x' || substr(raw, i * 2 - 1, 2))::bit(8)::int % 32) + 1, 1);
  end loop;
  for i in 1..4 loop
    out := out || substr(alphabet, (('x' || substr(raw, 32 + i * 2 - 1, 2))::bit(8)::int % 32) + 1, 1);
  end loop;
  return out;
end $$;

-- A tidy name, or null if it isn't usable. No "@": an email must never end up
-- here. Nothing invisible, and no Cyrillic or Greek mixed into Latin letters:
-- both make one person's name look like another's.
create or replace function public.crew_clean_name(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case when length(n) between 1 and 24
               and n !~ '[@<>[:cntrl:]]'
               and n !~ '[­͏؜ᅟᅠ឴឵᠋-᠏​-‏ -‮⁠-⁯⠀ㅤ︀-️﻿ﾠ￰-￻]'
               and not (n ~ '[A-Za-z]' and n ~ '[Ͱ-ϿЀ-ԯ]') then n end
  from (select trim(regexp_replace(replace(coalesce(p, ''), U&'\FE0F', ''),
                                   '[\s   -   　]+', ' ', 'g')) as n) x
$$;

-- Is this name already somebody else's in the crew?
create or replace function public.crew_name_taken(p_crew uuid, p_user uuid, p_name text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from crew_members where crew_id = p_crew and user_id <> p_user
                    and lower(normalize(display_name, NFKC)) = lower(normalize(p_name, NFKC)))
$$;

-- Same rule as smoothMiles() in src/services/points.js: road within 8 seconds of
-- any recorded event isn't smooth; no track means scale by how smooth it scored.
-- So does a track too big to be real (5+ hours): walking it could stall the page.
create or replace function public.crew_smooth_miles(p_samples jsonb, p_events jsonb, p_meters double precision, p_eff double precision)
returns double precision
language plpgsql stable set search_path = public, pg_temp as $$
declare
  mi double precision := greatest(0, least(coalesce(p_meters, 0) / 1609.344, 1000));
  ev double precision[];
  walked double precision; clean double precision; n int;
begin
  if jsonb_typeof(p_samples) = 'array' and jsonb_array_length(p_samples) <= 20000
     and (jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events) <= 2000) then
    select coalesce(array_agg((e->>'t')::float8 order by (e->>'t')::float8), '{}') into ev
      from jsonb_array_elements(case when jsonb_typeof(p_events) = 'array' then p_events else '[]'::jsonb end) e
     where jsonb_typeof(e->'t') = 'number';

    with pts as materialized (
      select ord, (s->>'lat')::float8 lat, (s->>'lon')::float8 lon, (s->>'t')::float8 t
        from jsonb_array_elements(p_samples) with ordinality x(s, ord)
       where jsonb_typeof(s->'lat') = 'number' and jsonb_typeof(s->'lon') = 'number' and jsonb_typeof(s->'t') = 'number'
    ), legs as (
      select (lag(t) over w + t) / 2 as mid,
             sqrt(power((lat - lag(lat) over w) * 111195, 2)
                + power((lon - lag(lon) over w) * 111195 * cos(radians(lat)), 2)) as d
        from pts window w as (order by ord)
    ), near as (
      select d, mid, case when cardinality(ev) = 0 then 0 else width_bucket(mid, ev) end as k
        from legs where d is not null
    )
    select count(*), sum(d),
           sum(d) filter (where not (coalesce(abs(ev[k] - mid) <= 8000, false) or coalesce(abs(ev[k + 1] - mid) <= 8000, false)))
      into n, walked, clean from near;
    if n >= 1 then
      return case when walked > 0 then mi * coalesce(clean, 0) / walked else 0 end;
    end if;
  end if;
  return mi * greatest(0, least((coalesce(p_eff, 0) - 50) / 40, 1));
end $$;

-- Weeks start Monday 08:00 UTC: the small hours across the Americas.
create or replace function public.crew_week_start(p timestamptz) returns timestamptz
language sql immutable set search_path = public, pg_temp as $$
  select (date_trunc('week', (p at time zone 'UTC') - interval '8 hours') + interval '8 hours') at time zone 'UTC'
$$;

-- A crew always has an owner while anyone is in it: the longest-standing member.
create or replace function public.crew_tidy(p_crew uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from crew_members where crew_id = p_crew) then
    delete from crews where id = p_crew;
  else
    update crews c set owner_id = (select user_id from crew_members where crew_id = p_crew order by joined_at, id limit 1)
     where c.id = p_crew
       and not exists (select 1 from crew_members m where m.crew_id = p_crew and m.user_id = c.owner_id);
  end if;
end $$;

-- True if this account may try again now. 10 tries an hour; the lock stops a
-- burst of simultaneous requests from all slipping through.
create or replace function public.crew_may_try(p_user uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from auth.users where id = p_user) then return false; end if;  -- account since deleted
  perform pg_advisory_xact_lock(hashtextextended('crew:' || p_user::text, 0));
  delete from crew_attempts where user_id = p_user and at < now() - interval '1 day';
  if (select count(*) from crew_attempts where user_id = p_user and at > now() - interval '1 hour') >= 10 then
    return false;
  end if;
  insert into crew_attempts (user_id) values (p_user);
  return true;
end $$;

-- ── What the app can call ─────────────────────────────────────────────────────
-- Refusals come back as { ok: false, error } instead of an exception, because an
-- exception would also undo the record of the attempt.

create or replace function public.crew_create(p_name text, p_display text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); nm text := crew_clean_name(p_name); dn text := crew_clean_name(p_display); cid uuid;
begin
  if uid is null then return '{"ok":false,"error":"signed_out"}'; end if;
  if nm is null or length(nm) < 2 then return '{"ok":false,"error":"bad_crew_name"}'; end if;
  if dn is null then return '{"ok":false,"error":"bad_name"}'; end if;
  if not crew_may_try(uid) then return '{"ok":false,"error":"slow_down"}'; end if;
  if exists (select 1 from crew_members where user_id = uid) then return '{"ok":false,"error":"already_in"}'; end if;
  delete from crews c where c.created_at < now() - interval '1 day'
     and not exists (select 1 from crew_members m where m.crew_id = c.id);   -- everyone deleted their account
  insert into crews (name, code, owner_id) values (nm, crew_new_code(), uid) returning id into cid;
  insert into crew_members (crew_id, user_id, display_name) values (cid, uid, dn);
  return '{"ok":true}';
end $$;

create or replace function public.crew_join(p_code text, p_display text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); dn text := crew_clean_name(p_display); cid uuid;
begin
  if uid is null then return '{"ok":false,"error":"signed_out"}'; end if;
  if dn is null then return '{"ok":false,"error":"bad_name"}'; end if;
  if not crew_may_try(uid) then return '{"ok":false,"error":"slow_down"}'; end if;
  if exists (select 1 from crew_members where user_id = uid) then return '{"ok":false,"error":"already_in"}'; end if;
  -- The lock on the crew row keeps two people from taking the last seat at once.
  select id into cid from crews
   where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) for update;
  if cid is null then return '{"ok":false,"error":"no_such_code"}'; end if;
  if (select count(*) from crew_members where crew_id = cid) >= 8 then return '{"ok":false,"error":"full"}'; end if;
  if crew_name_taken(cid, uid, dn) then return '{"ok":false,"error":"name_taken"}'; end if;
  insert into crew_members (crew_id, user_id, display_name) values (cid, uid, dn);
  perform crew_tidy(cid);
  return '{"ok":true}';
end $$;

-- The code changes when anyone goes, or they could look back in whenever they liked.
create or replace function public.crew_leave() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); cid uuid;
begin
  if uid is null then return '{"ok":false,"error":"signed_out"}'; end if;
  select crew_id into cid from crew_members where user_id = uid;
  if cid is null then return '{"ok":true}'; end if;
  perform 1 from crews where id = cid for update;
  delete from crew_members where user_id = uid;
  delete from crew_drive_miles where user_id = uid;
  update crews set code = crew_new_code() where id = cid;
  perform crew_tidy(cid);
  return '{"ok":true}';
end $$;

-- Creator only. The code changes too, or the person could walk straight back in.
create or replace function public.crew_remove(p_member uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); cid uuid; gone uuid;
begin
  select id into cid from crews where owner_id = uid for update;
  if cid is null then return '{"ok":false,"error":"not_allowed"}'; end if;
  delete from crew_members where id = p_member and crew_id = cid and user_id <> uid returning user_id into gone;
  if gone is null then return '{"ok":false,"error":"not_allowed"}'; end if;
  delete from crew_drive_miles where user_id = gone;
  update crews set code = crew_new_code() where id = cid;
  return '{"ok":true}';
end $$;

-- One person's numbers from drives that started before p_upto: smooth miles this
-- week, how much smoother than the four weeks before, smooth miles last week.
-- Nobody counts for more than 40, so a pointless extra trip is worth nothing.
create or replace function public.crew_tally(p_user uuid, p_wk bigint, p_upto bigint, out miles int, out better int, out last int)
language sql stable security definer set search_path = public, pg_temp as $$
  select least(40, floor(sm))::int,
         -- Share of miles driven smoothly. Needs enough of both to mean something.
         -- Getting worse is nobody else's business.
         case when tot >= 5 and btot >= 10 then nullif(greatest(0, round((sm / tot - bsm / btot) * 100)), 0)::int end,
         least(40, floor(lsm))::int
    from (
      select coalesce(sum(smooth_mi) filter (where start_time >= p_wk), 0) sm,
             coalesce(sum(total_mi)  filter (where start_time >= p_wk), 0) tot,
             coalesce(sum(smooth_mi) filter (where start_time <  p_wk), 0) bsm,
             coalesce(sum(total_mi)  filter (where start_time <  p_wk), 0) btot,
             coalesce(sum(smooth_mi) filter (where start_time <  p_wk and start_time >= p_wk - 604800000), 0) lsm
        from crew_drive_miles k
       where k.user_id = p_user and k.start_time >= p_wk - 2419200000 and k.start_time < p_upto
         and exists (select 1 from drives d where d.user_id = k.user_id and d.start_time = k.start_time)  -- not since deleted
    ) x
$$;

-- The caller's own crew, or { ok: true, crew: null }. p_display renames the
-- caller; a refusal comes back as name_error. The goal is 20 smooth miles a head.
create or replace function public.crew_view(p_display text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid(); c crews; dn text; name_error text;
  wk timestamptz := crew_week_start(now()); today timestamptz;
  wk_ms bigint; day_ms bigint; now_ms bigint := extract(epoch from now()) * 1000;
  r record; me record; behind uuid[] := '{}'; people jsonb; team int; goal int; was jsonb;
begin
  if uid is null then return '{"ok":false,"error":"signed_out"}'; end if;
  select cr.* into c from crews cr join crew_members m on m.crew_id = cr.id where m.user_id = uid;
  if c.id is null then return '{"ok":true,"crew":null}'; end if;
  -- One view of a crew at a time. Then look again: the caller may have just been removed.
  perform 1 from crews where id = c.id for update;
  if not exists (select 1 from crew_members where user_id = uid and crew_id = c.id) then return '{"ok":true,"crew":null}'; end if;
  perform crew_tidy(c.id);
  select * into c from crews where id = c.id;

  if p_display is not null then
    dn := crew_clean_name(p_display);
    if dn is null then name_error := 'bad_name';
    elsif crew_name_taken(c.id, uid, dn) then name_error := 'name_taken';
    else update crew_members set display_name = dn where user_id = uid;
    end if;
  end if;

  today  := (date_trunc('day', (now() at time zone 'UTC') - interval '8 hours') + interval '8 hours') at time zone 'UTC';
  wk_ms  := extract(epoch from wk) * 1000;
  day_ms := extract(epoch from today) * 1000;

  -- Walk tracks not counted yet, newest first, 5 a person per call so nobody's
  -- backlog holds up anyone else's. The caller's are always up to date; a
  -- crewmate's are only touched once a day, and never today's.
  for r in
    select * from (
      select t.*, row_number() over (partition by t.user_id order by t.st desc) as rn
        from (select distinct on (d.user_id, d.start_time) d.user_id, d.start_time::bigint as st, d.id
                from crew_members m join drives d on d.user_id = m.user_id
               where m.crew_id = c.id
                 and (m.user_id = uid or (m.seen_day is distinct from today and d.start_time < day_ms))
                 and d.start_time >= wk_ms - 2419200000 and d.start_time <= now_ms
                 and d.score is not null and coalesce(d.simulated, false) = false
                 and not exists (select 1 from crew_drive_miles x where x.user_id = d.user_id and x.start_time = d.start_time)
               order by d.user_id, d.start_time) t) q
     where rn <= 6 order by user_id, rn
  loop
    if r.rn = 6 then behind := behind || r.user_id; continue; end if;
    begin
      insert into crew_drive_miles (user_id, start_time, smooth_mi, total_mi)
      select r.user_id, r.st,
             crew_smooth_miles(to_jsonb(d.samples), to_jsonb(d.events), d.distance_meters::float8, coalesce(d.efficiency, d.score)::float8),
             greatest(0, least(coalesce(d.distance_meters, 0)::float8 / 1609.344, 1000))
        from drives d where d.id = r.id
      on conflict do nothing;
    exception when others then                       -- one unreadable drive can't break the crew page
      insert into crew_drive_miles values (r.user_id, r.st, 0, 0) on conflict do nothing;
    end;
  end loop;

  -- Freeze today's numbers for anyone who is counted up and not frozen yet.
  for r in select user_id from crew_members
            where crew_id = c.id and seen_day is distinct from today and user_id <> all (behind) loop
    delete from crew_drive_miles k where k.user_id = r.user_id
       and (k.start_time < wk_ms - 2419200000
            or not exists (select 1 from drives d where d.user_id = k.user_id and d.start_time = k.start_time));
    update crew_members m set seen_day = today, seen_miles = t.miles, seen_better = t.better, seen_last = t.last
      from crew_tally(r.user_id, wk_ms, day_ms) t where m.user_id = r.user_id;
  end loop;

  select * into me from crew_tally(uid, wk_ms, now_ms + 1);   -- the caller's own, live

  select jsonb_agg(jsonb_build_object('id', id, 'name', display_name, 'me', user_id = uid, 'miles', miles, 'better', better)
                   order by (user_id = uid) desc, joined_at, id),
         sum(miles), count(*) * 20
    into people, team, goal
    from (select id, user_id, display_name, joined_at,
                 case when user_id = uid then me.miles  when seen_day >= wk then seen_miles else 0 end as miles,
                 case when user_id = uid then me.better when seen_day >= wk then seen_better end as better
            from crew_members where crew_id = c.id) x;

  -- How last week finished, for whoever was in the crew then. Sunday only shows up here.
  select case when count(*) > 0 and bool_and(seen_day >= wk)
              then jsonb_build_object('miles', sum(seen_last), 'goal', count(*) * 20) end
    into was from crew_members where crew_id = c.id and joined_at < wk;

  return jsonb_strip_nulls(jsonb_build_object('ok', true, 'name_error', name_error)) || jsonb_build_object('crew', jsonb_build_object(
    'name', c.name, 'code', c.code, 'owner', c.owner_id = uid, 'miles', team, 'goal', goal, 'cap', 40,
    'last', was, 'catching_up', cardinality(behind) > 0, 'members', people));
end $$;

-- New functions are callable by everyone until told otherwise.
revoke all on function public.crew_new_code(), public.crew_clean_name(text), public.crew_week_start(timestamptz),
  public.crew_smooth_miles(jsonb, jsonb, double precision, double precision),
  public.crew_name_taken(uuid, uuid, text), public.crew_tally(uuid, bigint, bigint),
  public.crew_tidy(uuid), public.crew_may_try(uuid) from public, anon, authenticated;
revoke all on function public.crew_create(text, text), public.crew_join(text, text), public.crew_leave(),
  public.crew_remove(uuid), public.crew_view(text) from public, anon;
grant execute on function public.crew_create(text, text), public.crew_join(text, text), public.crew_leave(),
  public.crew_remove(uuid), public.crew_view(text) to authenticated;
