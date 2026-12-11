# The Touring Experience — Work Package D1: lifecycle and preparation

(Draft; completed below as D1 lands.)

## Rollback

Only before anything depends on it (D2). It drops the touring table and its
functions; `home_member_state` keeps whatever Toured / Favorite values
reflections set, exactly as if the buyer had set them.

```sql
-- Rollback for migrations/2026-12-11-home-tour-reflections.sql
begin;
drop trigger if exists search_members_revoke_reflection_shares on public.search_members;
drop function if exists public.start_home_tour(uuid, integer, uuid, boolean);
drop function if exists public.complete_home_reflection(uuid, integer, uuid, text, text);
drop function if exists public.resolve_shared_tour_reflections(uuid, uuid[]);
drop table if exists public.home_tour_reflections;
drop function if exists public.home_tour_reflections_guard();
drop function if exists public.revoke_departed_reflection_shares();
commit;
```
