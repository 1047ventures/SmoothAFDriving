# Security: Smooth AF Driving

This repo is **public**. Anyone can read the code, the history, the pull requests and this page.

## What matters most, in order
1. **Where people drive.** A GPS track shows someone's home. Only the owner of a drive can read it.
2. **Who people are.** Names, emails and phone numbers of drivers, learners, parents or partners never go into the repo,
   a screenshot, a test or a log.
3. **An honest leaderboard.** It's built in the database from saved drives. Nobody sends in their own rank or total.
4. **The keys.** The Supabase service key, admin password, App Store key and signing certificate live in Cloudflare and
   GitHub secrets only. The Supabase "anon" key in the code is public on purpose; the database rules do the protecting.

## Rules for code
- A new table starts closed: row-level security on, no grants, no policies. Open only the exact thing the app needs, or
  go through a function that returns named fields. `20261212180000_crews.sql` is the example to copy.
- Taking access away from `public` isn't enough in Supabase. Take it from `anon` and `authenticated` too.
- Reading, claiming or deleting a drive needs proof: the signed-in account, or the phone's private secret. An id alone
  is never proof.
- Crewmates see a name, whole-number miles and improvement. Never a place, a time or an email.
- Endpoints in `functions/api/` check who's asking before touching the service key, and answer errors without details.
- Test and demo drives never reach the live database (`CLOUD_WRITES`). Keep that true.
- Prove a fix from outside: call the live address with only the public key and show it refuses.
- Deleting an account deletes everything held for it, including the raw motion files.

## Found a hole?
Don't describe it in a commit, a pull request or the public roadmap until it's fixed. Tell the owner directly.
