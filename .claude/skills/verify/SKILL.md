---
name: verify
description: Test a Smooth AF Driving change for real before calling it done. Runs the tests and the build, then opens every screen at phone size and plays a full demo drive through to the recap. Use after any change to src/, index.html, public/ or functions/, and before every push to main, because a push ships.
---

# Verify a change

Works in a cloud session and on the Mac. A page opened from `localhost` never writes to the live database
(`CLOUD_WRITES` in `src/services/supabase.js`), so a demo drive here can't reach the leaderboard.

1. **Install once:** `npm ci` (about 10 seconds in the cloud).
2. **Tests and build, together:** `npm test` and `npm run build`. In a cloud session run them all: about 15 seconds. On
   the Mac the full suite is slow, so run only the test files that cover your change, as `CLAUDE.md` says.
3. **See it.** Save the script below and run it:
   ```bash
   sed -n '/^```js$/,/^```$/p' .claude/skills/verify/SKILL.md | sed '1d;$d' > /tmp/smooth-shots.cjs
   npx vite preview --port 4182 --strictPort & sleep 3
   NODE_PATH="$(npm root -g)" node /tmp/smooth-shots.cjs http://localhost:4182 /tmp/smooth-shots; kill %1
   ```
   Every line should say `ok`. Then open the pictures of the screens you touched and look at them properly.
4. **Something that only shows mid-drive or in one state?** Force that state with `page.evaluate` and take one more picture.
5. **Server or database change?** Check the live thing, read-only: the REST answer, the auth settings, the workflow log.
   For a migration, start "Supabase Setup" with `dry_run=true` and read what it would do.
6. **Changed `package.json`?** Both `package-lock.json` and `bun.lock` must change with it.
7. Say what you checked and what you could not.

## Only a real phone or car can check these
Say so, and leave a one-line "still to check on the phone" note.
- GPS, motion sensors, the screen locked, Bluetooth and the OBD reader, Dynamic Island, the voice call.
- The iOS build. It runs on GitHub after a push to `main`, and that push also goes to TestFlight.
- Map pictures: a cloud session can't reach the map servers, so the map shows the route on a blank background.

## Keep this folder to `.md` files
TestFlight builds skip changes to `.md` files and `docs/`. A script file here would send a new build to testers.

## The script
```js
// node smooth-shots.cjs <base url> <out folder>: every screen at phone size, then a full demo drive.
const fs = require('fs'); const { chromium } = require('playwright');
const exe = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && fs.existsSync(p));
const [base, out] = process.argv.slice(2);
(async () => {
  fs.mkdirSync(out, { recursive: true }); let bad = 0; const errors = [];
  const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  page.on('pageerror', e => errors.push(e.message));
  // Hosts a cloud session can't reach (maps, live data) fail quietly instead of hanging.
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  const shot = async name => { await page.waitForTimeout(500); await page.screenshot({ path: `${out}/${name}.png` });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 1) errors.push(`scrolls sideways by ${wide}px`);
    console.log(errors.length ? 'FAIL ' : 'ok   ', name, errors.join('; ')); bad |= errors.length > 0; errors.length = 0; };
  await page.goto(base, { waitUntil: 'load' }); await shot('intro');
  await page.evaluate(() => localStorage.setItem('smoothaf.intro_seen', '1')); await page.reload({ waitUntil: 'load' }); await shot('home');
  for (const s of ['leaderboard', 'corridors', 'trends', 'crew', 'rewards']) {
    await page.evaluate(s => { document.querySelectorAll('.screen').forEach(e => e.classList.toggle('active', e.id === 'screen-' + s)); }, s); await shot(s); }
  await page.reload({ waitUntil: 'load' });
  const demo = page.locator('#btn-demo-drive');
  if (await demo.count()) { await demo.click({ force: true }); await page.waitForTimeout(2500); await shot('driving'); await page.waitForSelector('#screen-review.active', { timeout: 40000 }); await page.waitForTimeout(1500); await shot('recap'); }
  else { bad = 1; console.log('FAIL  the demo drive button is gone from an empty Home'); }
  await browser.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL ', e.message.split('\n')[0]); process.exit(1); });
```
