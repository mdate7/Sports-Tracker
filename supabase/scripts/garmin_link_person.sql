-- Links one more person's Garmin import. Run in the SQL Editor, after the
-- 20261229120000_garmin_per_person.sql migration AND the garmin-sync deploy.
--
-- They need a Clubhouse account first. Fill in the two values below: the email
-- they sign in with, and the link code testGarmin gave them. The code is safe
-- to send: it can't be used to upload anything. Don't commit the filled-in
-- version. Safe to run again, for example with a new code.

do $$
declare
  their_email text := 'THEIR EMAIL';
  link_code   text := 'THEIR LINK CODE';
  person      uuid;
begin
  select p.id into person
  from auth.users u join public.profiles p on p.id = u.id
  where lower(u.email) = lower(trim(their_email));
  if person is null then
    raise exception 'No Clubhouse account uses that email';
  end if;
  insert into public.garmin_links (user_id, token_hash)
  values (person, lower(trim(link_code)))
  on conflict (user_id) do update set token_hash = excluded.token_hash;
end
$$;

-- Should list everyone who is linked.
select p.display_name, l.token_hash is not null as own_token, l.last_synced_at
from public.garmin_links l join public.profiles p on p.id = l.user_id;
