# TT Umpire — Table Tennis Scoreboard

A mobile-first scoreboard for table tennis umpires. It's plain HTML, CSS and JavaScript with no dependencies and no build step. Everything is stored in `localStorage`, and once the page has loaded it works with no internet.

## Run it

- **Locally:** open `index.html` in a browser, or serve the folder (`python3 -m http.server`) and open `http://localhost:8000`.
- **On a phone:** host the folder anywhere static (GitHub Pages, Netlify, etc.), open it once, then use *Add to Home Screen*. A service worker caches the app so it opens offline in full screen.

## Features

**Simple and Advanced view**
- **Simple** (default) shows only names, scores, serve and big **+ / −** buttons. **Advanced** adds cards, time-outs, timers, expedite, match details, all rule options and detailed stats.
- The toggle is on every screen (home, new match, scoreboard toolbar, match summary, settings) and is remembered.

**Scoring**
- Big **+** and **−** buttons under each score. Only the buttons change the score: tapping a player's name or score does nothing, so stray touches can't add points.
- Unlimited **undo / redo** (also kept across page reloads).
- Games won, game-by-game strip, and **DEUCE / GAME POINT / MATCH POINT** banners.
- Removing a game-winning point re-opens that game automatically.

**Rules you can configure**
- Best of 1 / 3 / 5 / 7 / 9 games; 11, 21, 15 or 7 points per game.
- Deuce (win by 2) on or off (off means golden point).
- Serves per turn, change of ends, time-outs per side, expedite on/off and when it starts, warm-up and break lengths.
- Presets: Best of 5/7/3 to 11, Classic 21, single game.

**Service order**
- Automatic server indicator (ball) and serve-number dots.
- Service alternates every point at deuce and under the expedite system.
- **Choose the server on the scoreboard** before the match (with a coin toss) and before every later game, where the player due by the rules is preselected.
- **Doubles (ITTF):** the receiving pair picks who receives first in game 1; in later games the serving pair picks its server and the receiver follows the rule (the player who served to them last game). Full rotation with a receiver (RCV) tag, and the receiving-order switch at 5 points in the deciding game.

**Timers (multiple stopwatches)**
- Match clock, game clock, expedite countdown (10 min), warm-up (2 min), break between games (1 min), time-out (1 min) and medical (10 min).
- Add as many custom stopwatches or countdowns as you like, per match or on the standalone **Timers** page (Advanced view).
- Alarm sound, vibration and a screen flash when a countdown ends. Timers keep running across reloads.

**Cards**
- Yellow, Yellow+Red (1 penalty point), Yellow+Red (2 penalty points), Red, and coach yellow/red.
- White card = time-out, limited by the configured number per side.
- The next card in the escalation is suggested, and penalty points go to the opponent automatically. Points left over when a game ends carry into the next game.
- Disqualification, retirement and walkover outcomes.

**Expedite system**
- Prompt when the expedite timer runs out (not offered if both players have 9+ points).
- A **Returns** counter in the middle of the board: at 13 returns the point goes to the receiver.

**Match history**
- Any number of matches, live and finished. Leave a match and resume it later.
- Search and filter by status, grouped by day.
- Summary page: game scores and durations, a momentum chart per game, points won on serve and on receive, longest run, cards and time-outs.
- Share or copy the result, rematch, and export/import as JSON (all matches or a single one).

**Usability**
- Big touch targets, layouts for portrait and landscape, dark and light themes.
- Screen kept awake (Wake Lock), full-screen mode, haptics and sounds (each can be turned off).
- Keyboard shortcuts: ←/→ (or A/L) add a point, Shift+arrow removes one, Z undo, Y redo, S swap ends, R count a return, Space start / next game.

## More table tennis tools

`tools.html` introduces the other free table tennis apps and sites by @kipergil (Table Tennis Tools, TT Umpire Study, SnapScoreCard, RallyTrack, TT Bench, Masa Tenisi Türkiye, TT Venues, Table Tennis Camps, Awesome Table Tennis). It's linked from the footer menu on the home screen and the guide, Settings → About and the scoreboard's More menu. Preview images are in `icons/tools/` and cached for offline use.

## Feedback

Users can send ideas, problems or thanks from the home screen, **Settings → About**, the scoreboard's **More** menu and the guide. It uses the shared [feedback widget](https://github.com/kipergil/kipergil.github.io/tree/master/feedback), loaded from `kipergil.github.io` with `data-trigger="none"` (no floating button over the scoreboard). Messages go to the `feedback` collection in Directus with app name **TT Umpire Scoreboard**. The widget needs internet; offline, the app shows a short note instead and everything else keeps working. The endpoint is set in the script tag at the bottom of `index.html` and `help.html`.

## Help & support

An illustrated **How to use** guide (`help.html`) can be opened from the home screen, Settings and the in-match **More** menu. It also works offline.

If TT Umpire helps you, you can support its development on Ko-fi: **[ko-fi.com/kipergil](https://ko-fi.com/kipergil)** ☕

## Files

```
index.html            app shell + SVG icons
help.html             how-to-use guide
css/styles.css        styles (light/dark themes)
js/engine.js          rules engine (pure logic, testable in Node)
js/app.js             UI, storage, timers, history
sw.js                 offline cache
manifest.webmanifest  installable PWA metadata
icons/icon.svg
```
