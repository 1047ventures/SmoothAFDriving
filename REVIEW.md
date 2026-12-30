# What to look for when reviewing a change

`/code-review` reads this. A push to `main` ships to the web and TestFlight, so review before pushing. Worst first.

**Stop the change for these**
- Someone could read, change or delete a drive that isn't theirs, or see where or when another person drives.
- A new table, function or endpoint is open wider than it needs to be.
- A real name, email, phone number, key or token is added. The repo is public.
- The app could ask a moving driver to read, decide or tap.
- A drive could be lost: recovery after iOS closes the app, `stopRecording()` order, or saving before upload.
- A score or number is shown that wasn't really measured.
- A test or demo drive could reach the live database.

**Check these too**
- `package.json` changed: both lock files changed with it.
- A scoring constant changed: the rubric in `docs/values.html` changed too.
- Services don't import from `ui/`.
- One failing start-up step can't leave the app dead (`safeInit`).
- The commit has a `What-changed:` line if a driver would notice.

**Leave alone:** shared mutable state in `state.js`, and the old `v1` CSS blocks. Both are on purpose.
