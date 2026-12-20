# The Clubhouse

A personal multi-sport tracker (football, golf, gym, cricket, squash, run, ride, swim, plus teams), live at **myclubhouse.org**. Mihir is the sole developer. The open work is in `BACKLOG.md`.

## Stack

- **Frontend:** plain HTML/CSS/JS. No framework, no bundler, no build step. Every file is loaded as a classic `<script>` from `index.html`, so all top-level functions and variables share one global scope.
- **Hosting:** GitHub Pages from `main`, with a custom domain via `CNAME`. **Anything merged to `main` is live.**
- **Backend:** Supabase (project ref `saaiukdzwllatqtdqqhf`). It provides auth (magic link plus an 8-digit OTP fallback), Postgres with RLS, and Edge Functions in Deno/TypeScript.
- **AI:** Edge Functions call the Anthropic API. `ANTHROPIC_API_KEY` is a Supabase secret and never goes in client code.
- **Email:** custom SMTP via Resend from the verified domain myclubhouse.org.
- **PWA:** `manifest.json` and `sw.js`.

## File map

| File | What lives there |
|---|---|
| `index.html` | App shell: auth and onboarding screens, sport filter rail, `#match-list`, `#match-form`, bottom tab bar. Script load order matters: supabase-js, then sports, auth, validate, football, squash, cardio, garmin, golf, golf-match, gym, gym-exercises, gym-quick, gym-entry, teams, team-view, team-history, sheet-sync, match-extras, social, insights, year-in-sport, calendar, nav, script. |
| `script.js` | Service worker registration, loading and flattening matches, feed rendering (`renderMatch`, `renderList`, `renderView`), `openScreen()`/`closeScreen()`/`closeEntryScreen()`, the generic form builder, the profile screen, edit/delete, `init()`. |
| `nav.js` | Loads just before `script.js`. Back history (`recordNav` after every screen change pushes a snapshot; `popstate` → `navApply`; in-app Back buttons use `navBack(fallback)`), start-up (`navStart`, Me → "Open the app on": last place / feed / team), and team drafts (`saveTeamDraft` / `restoreTeamDraft` / `markTeamDraftSaved` for the team sheet and result entry, in localStorage, restored at the same step). New screens should call `recordNav()` once drawn. |
| `sports.js` | Loads first. `SPORTS` (id, name, icon) and `sportNames`: the one list of sports, which the pickers, the filter rail and the Log panel are drawn from. Favourites: `favouriteSports()` (max 4, `profiles.sports_tracked` in picked order), `mountSportPicker`, and `paintSportRail` (favourites, then "More"). |
| `auth.js` | Loads after sports.js. The Supabase client (`supabaseClient`), the shared `escapeHtml()` helper, `ensureSignedIn`, `loadProfile`, onboarding (sport picker). |
| `validate.js` | Field validation for the log forms (loads after auth.js): `VALIDATION_RULES`, `validateFields(checks)` shows a message under each bad field and focuses the first, `validateHandicapField`. Forms run it before saving or moving on; `#match-form` is `novalidate` so these messages replace the browser's. |
| `football.js` | Personal football match form, plus drafts saved to localStorage. |
| `squash.js` | Squash: its own log/edit form (`buildSquashForm`: games won/lost steppers, optional points per game that work out the score, opponent, venue, rating) with its own submit handler and two-table save + rollback, and `renderSquashDetailHtml` (game-by-game chips). Data is a `matches` row plus `squash_details`. |
| `cardio.js` | Run, Ride and Swim, one module for three sports: `CARDIO` holds what differs (units, types, pace or speed), `buildCardioForm(sport)` the log/edit form with its own submit and two-table save + rollback, plus the card, calendar, Insights and Year in sport pieces. Data is a `matches` row plus `cardio_details` (metres and seconds). Use `isCardio(sport)`. |
| `garmin.js` | Garmin import, the app's side: the status card on Me (`garminCardHtml`) and the "From Garmin" note with share/hide on an imported activity. Only for the one person in `garmin_links`. Functions prefixed `garmin`. |
| `golf.js` | Stableford (`shotsReceived`, `stablefordFor`: WHS allocation by SI rank, works for 9 or 18 holes, negative handicap = plus), golf setup, hole-by-hole entry, scorecard photo upload (`handleScorecardUpload` → `parse-scorecard`), scorecard review, `finishGolfRound`. |
| `golf-match.js` | Golf match play, loaded after `golf.js`: singles, three-ball, four-ball, foursomes and scramble (team stroke play). `matchContests` works out every match in a round (handicap allowances, shots placed by SI via `placeShots`, better ball, foursomes sides) and `matchFromNets` the running state and result ("3&2"); `scrambleTeam` the team handicap and net. Also the setup, hole-screen and finish-screen pieces, the save helpers, and the feed chip / detail section. A match is `golfRound.match` / `match.golfMatch`; the others' scores are in `golf_match_players`. Foursomes and scramble rounds are a team's score (`match.teamScore`), kept out of Insights. |
| `gym.js` | What a gym session is, without the entry screens: the set format (each set is `measure: "reps"` or `"time"`; `rounds` applies to both), copying and summarising sets, saving progress, the rest bar, the workout timer (intervals / AMRAP / stopwatch: `gymTimerState` is pure and recomputed from the start time each tick; `gymTimerSets` turns a run into time sets). `gymFocus` gives a session's main body area in one short word (from its name or muscle groups), used on the calendar. |
| `gym-exercises.js` | My exercises: the list to choose from (`gymExList`: everything logged, plus ones added, minus ones taken off), adding and removing, and how far one tap moves the weight or time (`gymExStep`). Only changes are stored, in `gym_exercises`; the app works without that table. Functions prefixed `gymEx`. |
| `gym-quick.js` | Quick core and stretch sessions, alone or inside a gym session. Saved as a block (`block_kind` core/stretch, `block_work_seconds` the whole length, repeated as the first row's duration so time totals add up), never counted as sets. `isGymQuick(block)` and `gymQuickOnly(sets)` are in `gym.js`. Functions prefixed `gymQuick`. |
| `gym-entry.js` | The gym entry screens, one exercise at a time like golf's holes. `renderGymSets()` picks the screen from `gymSession.entry`: the exercise picker, the exercise (each number with its own − / +, and "Log set"), a timer block, "Session so far" (done and still to do), or the finish screen, where it's saved. The numbers on screen are `entry.draft` and only become a set when logged. A repeated session's sets are `todo` until done, and only done ones are saved (`gymKeptSets`). Functions prefixed `gymEntry`. |
| `social.js` | Likes (`loadLikes`, `toggleLike`, `paintLikes`, `refreshOwnLikes`) and following: `loadFollows`, `followPerson`/`unfollowPerson`, the Following feed (`feedScope`, `renderFollowingFeed`, read-only `friendMatchCardHtml`), and the People screen (`meSubView === "people"`). Loads before `script.js`, so it can't use `script.js` globals at load time, only inside functions. |
| `insights.js` | The Insights tab (`renderInsights`): stats and hand-built SVG charts computed from the signed-in user's `matches`, drawn as blocks (`INSIGHT_BLOCKS`: year banner, summary, activity chart, one per sport) in the order and visibility the person set under "Customise this page" (`insightsLayout`, localStorage `insightsLayout`). A new block goes in `INSIGHT_BLOCKS` and the `blocks` map in `renderInsights`. Chart marks use the `--chart-*` tokens, never the `--sport` accents. |
| `year-in-sport.js` | "Your 2026 in sport": the banner at the top of Insights (`yisBannerHtml`, shown once a year has 3+ activities; in January it's last year) and the full-screen Wrapped-style cards (`yisCards` builds them from `matches`; tap/swipe/arrow keys to move, Esc or the back gesture to close, Share uses the share sheet or copies). Functions prefixed `yis`. |
| `calendar.js` | The feed's calendar (`calState.layout`, only in the You scope), opened by the button beside the title. One row of filters: the sport rail plus a chip per team (`calSyncControls` adds them while the calendar is on; a team and a sport are one choice). Month view; tapping the month's name zooms to the season (Aug–Jul). `calEvents` builds one list from `matches` and the teams' fixtures, joining a personal activity to its fixture (`calFixtureFor`) so it shows once. Reuses `renderMatch` for cards. Functions prefixed `cal`. |
| `team-view.js` | The team view: club header (badge, optional `teams.colour`/`badge_url`, season dropdown), tabs (Overview, Results, Squad, Stats), the read-only match report and player pages. Loads all appearances and goals for the team once (`loadTeamEvents`, chunked and paged), then every tab is drawn from memory by `paintTeamView`. Its functions are prefixed `tv` to stay clear of other files' globals. |
| `team-history.js` | Change history (`teamPage.kind === "history"`): reads `team_change_log` and turns rows into plain-English entries, grouping one person's changes to one game within 10 minutes and dropping the ones that cancel out. Functions prefixed `th`. A new team table needs the `log_team_change` trigger and a few words in `thLines`. |
| `match-extras.js` | Optional extras on a played game's match report: the result off the pitch (`fixtures.social_*` plus `fixture_social_players`, edited on its own screen, `mxRenderOffPitchScreen`) and photos/videos (public `match-media` bucket at `<team_id>/<fixture_id>/…`, listed in `fixture_media`; photos shrunk and thumbnailed in the browser, videos capped at 50 MB). Functions prefixed `mx`. |
| `teams.js` | Teams, invites, fixtures, team sheets, ad-hoc players (`ensurePlayersForTeam`), the shared squad picker (`mountSquadPicker`, ranked by `loadSquadUsage`) used by the team sheet and result entry, and the three-step result entry flow (`renderResultScoreStep` → `renderResultEventsStep` → `renderResultPublishStep` → `publishResult`). |
| `Clubhouse-tokens.css` | The "Floodlight" design system: CSS custom-property tokens, dark-first, with light-mode tokens present. |
| `style.css` | Small app-specific overrides. |
| `supabase/functions/parse-scorecard` | Reads a golf scorecard photo with the vision model and returns per-hole JSON. |
| `supabase/functions/garmin-sync` | Receives Garmin activities from `tools/garmin_sync.py` and saves runs, rides and swims through `import_garmin_activities()`. Deploy with `--no-verify-jwt`: it checks its own token (secret `GARMIN_UPLOAD_TOKEN`). `map.ts` decides which Garmin types come in and as what. |
| `tools/garmin_sync.py` | Runs on Mihir's Mac (Garmin refuses cloud servers): `setup`, `sync`, `status`, `remove`. Reads Garmin's Personal API with the key kept on the Mac and posts the list to `garmin-sync`, every 3 hours through launchd. Standard library only, Python 3.9. The schedule runs a copy, so after changing it he has to run `setup` again. |
| `supabase/functions/parse-team-chat` | Text-only sibling. Takes one WhatsApp chat chunk and returns a fixture result as JSON. |
| `supabase/scripts/` | One-off SQL to run by hand in the Dashboard SQL Editor (e.g. data backfills). Never applied by `db push`. |
| `supabase/migrations/` | Migrations since Sept 2026. **This is not the full schema.** |
| `supabase/schema.sql` | Reference copy of the full schema and RLS policies (17 Dec 2026). Never run it; check later migrations for anything newer. |

## Data model (tables the client touches)

`profiles`, `matches` (one row per personal activity), `football_details` / `golf_details` / `gym_details` / `squash_details` / `cardio_details` (one detail row per match), `golf_holes`, `gym_sets`, `courses`, `teams`, `team_members`, `fixtures`, `team_sheets`, `team_sheet_selections`, `players`, `fixture_appearances`, `fixture_social_players`, `fixture_media`, `follows` (follower_id → followee_id), `likes` (user_id, match_id; visible to anyone who can see the activity), `gym_exercises` (changes to a person's exercise list), `garmin_links` / `garmin_activities` (who is linked; every Garmin activity already dealt with), `team_change_log` (who changed what in a team; written only by triggers), `team_season_records` / `player_season_totals` (the club's official season totals; when a season has a record row, the team view shows these instead of adding up that season's games).

Most of these were created in the Supabase Dashboard before migrations were used, so `supabase/migrations/` alone doesn't describe them. Read `supabase/schema.sql` for columns and RLS policies, plus any migration dated after it.

## Conventions

- **Design tokens only.** Use `var(--…)` from `Clubhouse-tokens.css` for colour, spacing, type and radius; never hard-code hex values. Sport accent colour comes from a `data-sport="golf|gym|football|cricket|squash|run|ride|swim"` attribute on a container. Reuse the existing classes (`.btn`, `.btn--ghost`, `.btn--sm`, `.chip`, `.field`, `.label`, `.rail`, `.wizard`, `.track`) before adding new ones.
- **Chart colours:** charts use `--chart-football/golf/cricket/gym/squash/run/ride/swim` (per theme, validated with the dataviz skill's `validate_palette.js` for equal weight and colour-blind separation). Stack order is football, golf, cricket, gym, squash, run, ride, swim, so football and cricket (the closest pair) never touch; gym, squash, run, ride and swim were validated against each other in every pairing. Eight is the validator's limit, so a ninth sport should fold into "Other" in stacked charts. It also needs a new validated pair (dark and light) and a slot in that order. Text in charts stays `--text`/`--muted`.
- **Theme:** an inline script in `index.html`'s `<head>` sets `data-theme` on `<html>` before paint, from a per-device localStorage choice (`dark` by default, `light`, or `system`). Light tokens live in `:root[data-theme="light"]`. For translucent fills, mix from `var(--text)` (`color-mix(in oklab, var(--text) 16%, transparent)`) rather than a fixed white rgba, so they hold up in both themes.
- **Bigger & clearer mode** (labelled **"OAP"** in the app, Mihir's choice): `<html data-size="clear">`, set before paint by the second inline script in `index.html` (`applyTextSize("on"|"off"|"auto")`, `isClearMode()`). Its styles live in one scoped block at the end of `style.css`; new components should look right in it, so check both modes. In this mode feed cards hide stats and actions, so anything a user must be able to do from a card has to also exist on the detail page.
- **Full-screen entry flows** go through `openScreen(title)` and `closeEntryScreen()`. Use them for any new wizard so the header and back button behave consistently.
- **Rendering** is template strings written into `innerHTML`, with listeners wired afterwards. Before attaching a listener, check that a re-render can't attach a duplicate. Duplicate listeners from stale code have caused bugs before.
- **One bad row must not break the feed.** Guard optional joins (`(match.sets || []).length`). Per-item render loops should not let one throw kill the rest.
- **Saves that touch two tables** (a `matches` row plus its `*_details` row) need the second insert's failure surfaced to the user, not just `console.error`. Orphaned rows have come from this before.
- **Escape anything user-typed** with `escapeHtml()` before it goes into `innerHTML`: player names, opponents, team and course names, venues, notes, and values in `value="…"` attributes.
- **Comments explain *why*,** as in `sw.js`.

## Supabase rules

- **Social reads:** following is open, except activities with `matches.only_me` (Garmin imports start that way). A follower can SELECT (never write) the followee's `matches` and every `*_details` / `golf_holes` / `gym_sets` row, through `*_select_followers` policies. Any new per-activity table needs the same follower select policy, or friends' cards will silently miss it. Look people up with `rpc("search_people")` / `rpc("people_by_ids")`; don't add a broad select policy to `profiles`.
- **RLS is on.** Every new table needs policies for every operation the app performs (select, insert, update, delete). Team data is gated by team membership, not by row owner. `matches` inserts require `auth.uid() = user_id`, so a client can only write its own personal rows. Anything that writes for other users needs an Edge Function.
- **Migrations:** new files go in `supabase/migrations/` as `YYYYMMDDHHMMSS_description.sql`, timestamped **after every migration already on `main` and in any open PR** (the CLI refuses an older-dated one once a newer one is live, unless run with `--include-all`), and should be idempotent where practical (`if not exists`). **Claude writes migrations; Mihir reviews and runs `supabase db push` himself.** Don't run it unprompted.
- **Edge Functions:** follow the `parse-scorecard` pattern. That means a CORS preflight, an auth check on the caller's JWT, and extracting JSON from between the first `{` and the last `}` of the model's reply. The model is allowed to reason before the JSON but must end on it; banning reasoning made extraction worse. Deploy with `supabase functions deploy <name>`, and only once Mihir has said so.
- **Never commit secrets.** The publishable key in `script.js` is meant to be public. Service-role keys, the Anthropic key and the Resend key are not.

## Shipping

1. Work on a branch, never directly on `main`.
2. **If any JS or CSS file is added or renamed, bump `CACHE_NAME` in `sw.js`,** and add new files to `CORE_ASSETS` if they should work offline. Stale service-worker caches are a recurring problem.
3. Test locally before merging. Any static server works, for example `python3 -m http.server 8000` from the repo root. Check both the feed and the flow that changed, on a phone-width viewport.
4. Open a PR with a plain-English summary of what changed and how to test it, and list any migration or function deploy that has to happen alongside the merge, in which order.
5. Mihir reviews and merges. Merging deploys the site.

## Working with Mihir

- He reviews diffs rather than writing the code himself, but wants to understand the changes. Explain the reasoning in the PR or summary, briefly.
- Before anything that touches production data or infrastructure (migrations, function deploys, RLS changes), explain what will happen and wait for his go-ahead.
- Commit at logical checkpoints with descriptive messages.
- When a backlog item ships, tick it off in `BACKLOG.md` in the same PR.
- Debugging habits: Supabase Dashboard logs for Edge Functions, and `curl` with a short-lived JWT copied from browser DevTools.
