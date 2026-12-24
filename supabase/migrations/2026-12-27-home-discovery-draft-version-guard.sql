-- Home Discovery: an older app version can never overwrite a newer draft
-- (docs/home-discovery-vnext/draft-version-guard.md).
--
-- The live app reads a draft by dropping every field it does not know, then
-- saves what is left. When Home Discovery VNext starts saving richer drafts, an
-- old tab, an old deployment or a rolled-back app would erase those answers.
-- This is enforced on the table, so it also covers direct calls to the existing
-- functions and copies of the app that are already open.
--
-- Additive: one trigger function and one trigger on home_discovery_drafts. No
-- existing function, policy, grant, column or row changes. Every draft today is
-- version 1 or 2, and nothing is ever refused on those.
--
-- For a stored draft above version 2 that is still in progress:
--   save      refused when the new draft's `version` is lower than the stored
--             one's. A missing or malformed version counts as 0.
--   confirm   confirm_home_discovery_draft does not say which version its caller
--             understands, so it may confirm version 2 or lower. A function
--             written for newer drafts declares its version first, inside its own
--             transaction:
--               perform set_config('flh.discovery_writer_version', '4', true);
--             The API cannot set this. VNext drafts are version 4: 3 was used by
--             an unmerged experiment (PR 233).
--   delete    the same rule for a signed-in person's direct delete. Removing an
--             account or a search still removes its drafts.
-- A refusal is PT409 (HTTP 409) 'home_discovery_draft_newer_version' and changes
-- nothing. The caller must not retry it.
--
-- A CONFIRMED draft is not protected: its answers are already saved, and the
-- next round, or a Home Profile edit of places, replaces it as today.
--
-- Safe before or after the app release. Re-runnable.
-- Check: supabase/home-discovery-draft-version-guard-check.sql, before and after.
-- Rollback: drop trigger home_discovery_drafts_version_guard on
-- public.home_discovery_drafts; drop function
-- public.guard_home_discovery_draft_version(); Never once VNext drafts exist.
begin;
set local lock_timeout = '5s';

create or replace function public.guard_home_discovery_draft_version()
returns trigger
language plpgsql set search_path = '' as $$
declare
  v_stored numeric := case when jsonb_typeof(old.draft -> 'version') = 'number' then (old.draft ->> 'version')::numeric else 0 end;
  v_writer numeric;
begin
  if old.status = 'in_progress' and v_stored > 2 then
    if tg_op = 'UPDATE' and new.status = 'in_progress' then
      v_writer := case when jsonb_typeof(new.draft -> 'version') = 'number' then (new.draft ->> 'version')::numeric else 0 end;
    elsif tg_op = 'UPDATE' or current_user in ('anon', 'authenticated') then
      v_writer := coalesce(substring(current_setting('flh.discovery_writer_version', true) from '^[0-9]{1,4}$')::numeric, 2);
    end if;
    if v_stored > v_writer then
      raise exception 'home_discovery_draft_newer_version' using errcode = 'PT409';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_home_discovery_draft_version() from public, anon, authenticated, service_role;

drop trigger if exists home_discovery_drafts_version_guard on public.home_discovery_drafts;
create trigger home_discovery_drafts_version_guard
  before update or delete on public.home_discovery_drafts
  for each row execute function public.guard_home_discovery_draft_version();

commit;
