# StoryBridge Studio

## Current publication

This repository contains the generated public website. The complete source,
automated tests, database migrations and maintenance scripts are maintained
separately and are not published here. Historical manual deployment instructions
below are superseded: publish only the verified public build.

Host accounts now time out after 60 minutes of inactivity, with a five-minute
warning and a Keep me signed in option. Eligible Game, Chess and Colour by
Numbers sessions are saved for eight days; other sessions end, and players are
disconnected. Background polling and player actions do not extend host activity.
Server cleanup runs every minute, including when the host browser is closed.

Screen fonts now use WOFF2, while PDF libraries load only when exporting a
keepsake. The laptop and iPad layouts and existing zoom scale are unchanged.
Reload existing host and player tabs after deployment.

## Chess Mode

Chess is a separate host/player mode. It supports 2, 4, 6, 8 or 10 players,
randomly split into equal White/Black teams with a fixed random order per team.
Standard chess sides alternate; each team's players rotate in that team's order.
The host can spectate or play as player 1, counted in the total, and can open
their own authenticated player screen from Chess Studio in a new tab and
return using the button at the top. In the host player screen, team cards show
connection status and Start game appears once everyone required has connected.
Generate player codes
in the lobby, including an optional code for the playing host; existing displayed
codes are preserved until individually replaced. The game starts only after all
other players have connected and the host selects Start. Only the active
player can move, offer/accept a draw or resign for their team. No clock, undo or
chat is included. The Studio and connected player page reuse Game mode's layouts,
theme, controls and invitation styling. Players using a code enter it on
`player.html`; `story.html` preserves old URLs by redirecting with their query
and fragment intact. The parent Studio remains authenticated and separate.
Chess Studio and player screens open their Chess guide in a reference dialog;
the main How to Play guide also includes Chess.
In older deployment sections below, publish `player.html` wherever `story.html`
is listed, and also retain the compatibility `story.html` redirect. Publish the
updated shared scripts together and reload already-open pages.

The locally hosted Three.js 0.169.0 renderer provides real modeled pieces,
a raised board, lighting and themed scenery. Piece letters help identify the
models; a crown identifies the king and K identifies the knight. Grid letters are
capitalized, and 3D coordinates follow the visible left and bottom edges. Every
screen smoothly turns toward the active team's side. Pin View holds a chosen
side; Flip Board also pins it.
Reduced motion turns instantly. Turn off 3D Board for the accessible 2D square
controls; entering them with keyboard focus switches to 2D automatically.
Missing WebGL2, renderer loading failures and lost graphics contexts explicitly
fall back to 2D. Captured white and black pieces appear beside both boards and
are restored from the move history. Animations pause in hidden tabs.
Players can inspect pieces for movement guidance, see the previous move and
the next player on each team, and confirm moves before submitting them.
Move confirmation starts on and can be turned off on each screen.

The host can share a guided lesson for any of the six piece types. Each player
solves it independently on their own board; live moves are blocked on the server
until the host ends practice, and the game position is preserved. After a game
finishes, each screen can step backwards and forwards through its moves. The
host can prepare a rematch with the same players and optionally swap the teams;
connected players retain their connections and the host starts the new game
once everyone is ready. Player screens announce each new turn.

The host can save a game in progress for eight days and reactivate it from Chess
Studio. Saving disconnects everyone and closes the old invitations; reactivation
creates new player credentials and codes without changing the position, teams,
move history or approved artwork. Only one Chess game may be active at a time.
Saved games survive host sign-out; they expire and are deleted by the scheduled
cleanup. A reactivated active game expires after 24 hours unless saved again.

The licensed, self-hosted chess.js 1.4.0 engine is shared by browser hints and
the authoritative Edge Function. Every move is validated server-side and committed
with a revision comparison. Full move history preserves castling, en passant,
promotion and repetition. Threefold repetition/fifty moves require a claim;
fivefold repetition/seventy-five moves, stalemate, insufficient material and
checkmate finish automatically. Draw offers are answered on the opposing team's
turn; an opposing move rejects the offer.

The optional AI background uses the saved theme only, not player names. Each
attempt requests one image, with theme and image moderation. There are at most
three attempts per game. The host reviews the background before approving;
unapproved artwork is not returned to players. Do not approve unsuitable or
copied images. The 2D and modeled 3D pieces remain classic. The approved
background is selected by default; players can turn it off, and their choice is
respected during that game. Older saved games retain their existing backgrounds.
Actual AI artwork quality and physical iPad testing remain
outstanding; mocked safety checks do not establish suitability for children.

### Deployment order

For future releases, complete the backend, cleanup, privacy review and release
checks below before publishing the Chess entry points.

1. Use the existing Personal Supabase project with Auth, `moderation.sql`,
   pgcrypto in `extensions`, the existing Story/Game/Draw schemas, and the
   host-sign-out/preservation upgrades already installed. Back up before applying
   changes. Test first in an isolated project with fictional players.
2. Verify that the installed shared dispatcher already joins Story, Game and
   Draw correctly. Apply `supabase/chess-mode.sql`, then
   `supabase/chess-shared-join.sql`, then `supabase/chess-sign-out.sql`.
   The shared-join upgrade preserves the installed dispatcher as a private
   delegate, adds Chess collision detection and atomic consumption, and uses
   the existing 60-attempt/minute budget. The separate Chess redemption RPC is
   no longer exposed to players. Reapplying this upgrade is safe; do not apply
   an older shared-join migration over it afterward.
   Apply the updated Chess schema before the background-only Edge Function:
   older open pages must be refreshed before generating new backgrounds.
   Apply `supabase/chess-rematch.sql` and `supabase/chess-practice.sql` after
   `supabase/chess-mode.sql` and before publishing the new pages. The practice
   upgrade protects the game from live moves while a lesson is shared; do not
   reapply an older version of the base schema afterward.
   The latter wraps existing host cleanup without replacing other modes' logic.
   With pg_cron enabled, apply `supabase/chess-retention.sql` and verify that
   `storybridge-chess-retention` is scheduled. It deletes expired/ended records
   every ten minutes; enforce monitoring and do not rely on expiry to delete
   stored records without this job.
3. Deploy only the new function using
   `supabase functions deploy chess-ai --project-ref <intended-project-ref> --no-verify-jwt`
   from the project root. Keep `js/chess-rules.mjs` and `js/vendor/chess/chess.mjs`
   in place: the function imports these shared sources and the CLI bundles them.
   Never overwrite the existing functions as part of this release.
4. Configure server-side `OPENAI_API_KEY` and optionally `CHESS_IMAGE_MODEL`.
   Chess uses `CHESS_IMAGE_MODEL`, then `OPENAI_IMAGE_MODEL`, then the same
   `gpt-image-2.5-flare` default as Game and Draw. It must support 1536x1024 JPEG output.
   Supabase supplies `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and
   `SUPABASE_ANON_KEY`. Never put service or AI keys in browser files.
   Without an AI key, classic Chess works and artwork reports an explicit error.
5. Upload these site files, preserving directories:
   `chess-host.html`, `chess-player.html`, `chess-mode.css`,
   `js/chess-mode.mjs`, `js/chess-scene.mjs`, `js/chess-rules.mjs`, `js/chess-practice.mjs`, the complete
   `js/vendor/chess/` and `js/vendor/three/` directories (including licenses),
   `js/common.js`, `js/config.js`, `host.html`, `game-host.html`,
   `game-player.html`, `draw-host.html`, `draw-player.html`, `personal.html`,
   `index.html`, `player.html`, `story.html`, `js/story.js`, `js/game-host.js`,
   `js/game-player.js`, `js/draw-host.js`, `js/draw-player.js`, `js/landing.js`,
   `js/invitation-share.js`, `js/reference-page.js`, `js/small-screen.js`,
   `how-to-play.html`, `language-device-help.html`, `game-player-help.html`,
   `draw-player-help.html`, `js/guide-mode.js`, `guide.css` and `terms.html`.
   Keep Game mode's existing `game-host.css`, `game-player.css`, device-guard
   files, and all other existing player dependencies alongside them.
   Retain the site's existing styles, fonts, scripts and assets.
   Serve `.mjs` as JavaScript (`text/javascript`). `chessMode: true` in config
   enables Chess-aware sign-out, so the sign-out migration must precede these
   files. Publish `README.md` only if it is part of your documentation release.
6. Before public use, verify sign-in, playing/spectating hosts, two-device code
   joining through the common screen, all five player counts, 3D picking,
   rotation, pinning, reduced motion, 2D keyboard play, WebGL failure,
   reconnect and expired connections,
   game completion and host sign-out. With explicit paid-test approval, generate
   and inspect an original background on laptop and
   a real iPad. Confirm that rejected/unapproved artwork never reaches players.
   Review the new Chess privacy notice and obtain appropriate legal/safeguarding
   advice before use with children.

Chess uses the same `player.html` code screen and shared encrypted-code
dispatcher as Story/Game/Draw, then opens the separate `chess-player.html` board.
Direct board visits without an active Chess credential return to the common
code screen. Continue last adventure supports all four modes.
Tokens are generated and retained in the host's creating browser; switching browsers or
clearing storage loses invitation recovery. A pending creation retains tokens
so an uncertain server response can be recovered against the server's hashes.
Player connections are tab-scoped and exclusive for two minutes. An offline
active player must reconnect; teammates cannot skip their turn.

Active games expire after 24 hours. Ending or signing out clears an unsaved
position and artwork and invalidates its codes. Saved games remain available for
eight days and survive sign-out; reactivation requires new player codes. Finished
positions remain readable until host ending/sign-out or expiry. Recent Chess actions
protect against host idle sign-out for fifteen minutes; no playing clock is imposed.
Provider logs and backups can persist separately.

For rollback, restore the prior site/config files (including `chessMode`), remove
Chess entry links and disable the new function. Keep the Chess cleanup job until
remaining Chess records have expired; do not drop shared schemas or functions.

Run `node --test tests\chess-mode.test.cjs tests\shared-join.test.cjs tests\mode-selection.test.cjs`
with `PGLITE_DIR` pointing to the existing local PGlite package.
`deno check supabase\functions\chess-ai\index.ts` checks the Edge entry point.
The affected-mode regression suite passed 330 tests, including the real shared
SQL dispatcher, collisions against each existing mode, one-use consumption,
expiry and rate limits. Deno checking passed. Local browser checks used a
disposable database, mock host identity and fictional players. They verified
the shared code screen opening the Chess board and actual 3D rendering.
The earlier 2D release walkthrough verified host/remote moves and team handoff.
The new browser tabs paused rendering while hidden, and native UI testing was
interrupted by user activity; complete live 3D move/rotation and physical iPad
checks remain release prerequisites. This is not production verification.

## Story keepsakes

During an active Story adventure, the Story Master and players can independently
download the published scenes and confirmed choices so far as a playful or classic
PDF. Bilingual stories include available English translations. Missing or
ambiguous choice history is identified rather than guessed. Pictures, discussion
notes, private plans and unpublished Mystery drafts are not included.

Each person should download in the final chapter before all players finish, or
earlier if the host will end the adventure. The story is cleared on completion
or ending and cannot be retrieved afterwards. Downloaded files remain on the
device and can contain personal information. PDF creation runs in the browser;
no story content is sent elsewhere for the download. The existing Noto Sans font
supports the site's story languages but not every character or emoji. Unsupported
characters cause an explicit error instead of being silently omitted.

Deploy `host.html`, `story.html`, `js/host.js`, `js/story.js`,
`js/story-keepsake.js` and the complete `js/vendor/pdf-lib/` directory, alongside
the existing `fonts/noto-sans/` files. No SQL or Edge Function change is needed.
The locally bundled PDF dependencies are pdf-lib 1.17.1 and @pdf-lib/fontkit
1.1.1; their license notices are in that directory. The font has its own OFL
notice. Real iPad download behaviour still needs testing.

## Collaborative mystery

Collaborative Mystery connects AI case planning, chapter and artwork review,
and private player clues to Story Mode. It is enabled for all hosts in the
production backend. Real-AI playthroughs of the latest quality checks and
testing on an actual iPad remain outstanding; use fictional data for initial
testing and review every chapter before players see it.

The host provides the story concept and selects the audience. A new mystery
requires at least two players; AI assigns each a public role and secretly chooses
one player as responsible. When the incident needs a victim, AI creates a
separate non-player character. It also creates a secret and clue for each player.
Case planning uses each player's listed name as their character's name. Openings
aim to introduce the public incident, the people involved and their roles before
asking players to investigate, without revealing private information.
The host reviews and approves the case, then reviews the text, choices and
illustration of each chapter before it is published. Players can choose whether
to share their own clue and secret. Existing character setup cannot be combined
with this preview. Previously approved cases keep their original cast and
culprit; these new cast rules apply when generating a new case.

The timer pauses during generation and review. A rejected chapter remains
unpublished and can be regenerated. If the approved case becomes stale after
the adventure settings change, start a new adventure. AI may still invent
inconsistent details or reveal secrets; the host must check every chapter and
image carefully before publishing. Chapter prompts omit the separate player
secret and clue fields, but the case solution can contain overlapping facts, so
this does not guarantee secrecy. Generation and safety checks send the
concept, names and case information to OpenAI and may incur costs.
An additional AI quality review checks case coherence and checks each text draft
against the full private case and previously shared information. A rejected
draft is retried once; an invalid review or repeated rejection stops generation
instead of publishing it. These extra calls and retries increase AI costs. The
checks can miss mistakes or reject usable content, do not inspect artwork, and
do not replace Story Master review of the case, text, translations and picture.

For isolated development, use a disposable project and fictional data.
After the existing Story Mode SQL and `supabase/story-host-choice-upgrade.sql`,
apply `supabase/story-mystery-foundation.sql` followed by
`supabase/story-mystery-review.sql`. Both the site setting
`window.STORYBRIDGE_CONFIG.mysteryPreview === true` and the Story AI function
environment variable `STORY_MYSTERY_DEV_ENABLED=true` are required for the
feature. Both are global switches, not an account allowlist.
An isolated two-player browser walkthrough using simulated
AI responses covered case and chapter review, private clues and finishing an
adventure. A subsequent real-AI test produced an inconsistent case and an
opening that exposed private clues; the opening was not published. After the
prompt change, a further real-AI test produced an opening without those clue
disclosures, but the case contained inconsistent evidence and the next chapter
suggested the culprit prematurely. More quality and privacy testing is needed.
Two further real-AI cases, each tested through two chapters with no connected
players, again exposed problems: the adult case did not tell the responsible
player they had killed the victim, and its evidence and solution were unclear.
The children's opening repeated a player's private paw-print clue despite the
prompt omitting the separate clue fields; other clues included an unspecified
riddle. Both second chapters followed the selected direction, but neither
case was played to its ending. These limited samples do not establish that
clues remain private, mysteries are solvable, or play lasts 30 minutes.
The additional AI quality reviews were later exercised in a limited production
test, but a case still confused a player character's identity and its opening
lacked context. The updated cast and context checks need further real-AI and
complete-playthrough testing.
An actual iPad has not been tested. Simulated moderation does not screen
content: use fictional data only, not real children or personal information.

Run `node --test tests\ai-reliability.test.cjs tests\session-lifecycle.test.cjs tests\mystery-review-ui.test.cjs`
with `PGLITE_DIR` set to the existing PGlite package. These mocked and local
database tests do not establish production readiness.

## Playing as the host

Host **Play As** actions open a new tab without leaving the Studio. Game and
Colour by Numbers prefill the host's private code on Player Entry, or resume
their matching player session. Draw and Guess redeems the host code and joins
directly. Chess retains its authenticated host-player route in a new tab.
Private codes and tokens stay out of the player tab's URL. Blocked pop-ups and
failed joins are reported rather than navigating the Studio.

## Session chat

The Personal Story, Game and Draw chat implementation is experimental.
`personalChatPreview` enables the interface. Any verified host can enable chat
for their own Personal session after the unrestricted SQL is deployed. **Do not
use it with children yet; hosts must leave chat off when children participate.**
Safeguarding and legal
review, an incident-response process, real-device and end-to-end testing remain
required. Local tests use mocked responses and fictional messages.

Chat starts off for every session. Once the activity is created, the signed-in Host
can read the notice in Chat and choose **I understand and enable
chat**. Connected players can then participate in that host's session. The old
preview-host allowlist is retained for rollback but no longer controls access.

Press **Enter** to send a session chat message, or **Shift+Enter** to add a new
line. Keyboard sends use the same validation and safety checks as **Send**.

The Host can turn chat off
again: players lose access, but the Host can review messages until the session
ends or is saved. Re-enabling requires the notice again. Game
Save and Close, and any supported Draw save, reset the opt-in. Current Draw
controls do not offer Save and Close. The conversation loads the latest 100
messages initially and can load earlier messages. It uses plain text only and
offers no attachments or GIFs. On landscape screens at least 900 pixels wide,
open Chat sits beside the centred studio or player content; narrower screens
use an overlay. Player chat opens automatically when enabled and hides when
disabled; neither Hosts nor players can close the panel independently. Changes
are detected by polling, normally within a few seconds. Player chat slides out
beside the content and slides back when disabled, unless reduced motion is enabled. The panel follows
the site's scale and dark theme. It scrolls to the latest messages when opened
or when a new message arrives; loading earlier messages keeps the current reading position.

Every message is sent to OpenAI for moderation; screening may miss harmful content,
block harmless messages, incur costs or be unavailable. A failed check blocks
delivery. Ordinary messages are deleted on session end or save; expiry cleanup
can be delayed. Flagged messages, including but not limited to explicit content,
are retained until an authorised safety administrator reviews and deletes them.
Session Hosts can view, but not delete, flags for their current active session
inside **Chat safety review** in the chat panel. Hosts lose this access on close;
previously stored flags remain available to safety administrators. The active
Host is alerted when a blocked message is present, including while chat is off. Viewing
and deletion are audited; audit records, provider logs and backups may persist
separately. A generic email alert is queued for the administrator without
message text, participant names, session information or host contact details.
Those details are available to safety administrators in the Admin Portal.
Reviewers should check the queue regularly and follow a written safeguarding
procedure. The in-app acknowledgement does not replace legally required consent.

`supabase/personal-chat.sql`, `supabase/functions/personal-chat/index.ts` and
`supabase/personal-chat-schedule.sql` must be installed together. The scheduler requires `pg_cron`
and creates its own once-per-minute job without changing existing jobs. Confirm
that it actually runs and monitor failures and delayed expiry deletions. The
separate safety-admin allowlist is empty by default: a privileged database
administrator must explicitly insert a verified account UUID into
`personal_chat_safety_admins`; site-review administrators are not automatically
granted access. Restrict this privilege, arrange cover and monitor the review
queue before considering launch.

For the host-review update, deploy during a chat maintenance window: apply the
updated SQL first, deploy the updated `personal-chat` Edge Function second, and
publish the updated website assets and Terms last. Existing preview-1 session
consents are invalidated and pending deliveries are cancelled; hosts must
acknowledge the new notice and enable chat again. During rollout, older clients
cannot enable chat using the old notice. The scheduler does not need replacing
unless its configuration also changed.

For unrestricted Personal-host access, publish the updated chat script and page
asset versions first, then apply the updated SQL during a chat maintenance
window. The new acknowledgement invalidates older session consents and pending
deliveries, so hosts must acknowledge it and re-enable chat. The old
preview-host allowlist remains in the database but is ignored; the safety-admin
allowlist remains separate and unchanged.

Chat alerts use `supabase/functions/chat-notification/index.ts` and the separate
`supabase/personal-chat-notification-schedule.sql`. Configure a dedicated
64-character lowercase hexadecimal `CHAT_NOTIFICATION_SECRET`, existing
`RESEND_API_KEY` and `RESEND_FROM`, and Vault secrets
`storybridge_chat_notify_url` and `storybridge_chat_notify_secret` before
installing the scheduler. Its JWT gateway check is disabled because the worker
verifies its dedicated secret. Restrict access to `pg_net`, whose request queue
temporarily contains that secret. Pending notifications retry with backoff; a
sent record is retained for 30 days. A queued generic alert survives deletion of
the incident. Provider idempotency reduces but cannot eliminate duplicates, and
provider acceptance is not proof of delivery. Monitor the queue, function logs,
`pg_net` responses and provider delivery.

For isolated testing, configure the local site to use a disposable project and
use fictional information only. The directly related Terms draft is version
`2026-12-24.3`; changing the Terms version does not retroactively record
acceptance by existing Hosts. A Host must acknowledge the session-specific notice
each time chat is enabled. Obtain legal review of the Terms, parental notices,
provider processing and any additional consent or data-processing requirements.

Run `node --test tests\personal-chat.test.cjs tests\personal-chat-ui.test.cjs tests\chat-review-ui.test.cjs tests\chat-notification.test.cjs tests\session-lifecycle.test.cjs`
with `PGLITE_DIR` pointing to the existing PGlite package. These tests do not
establish production readiness.

## Verified signup notifications (local implementation)

The separate signup notification queues an email to the administrator when an
account's email is first verified. It includes the verified email address and
account creation time. It covers accounts in the same Auth project, including
any future Educational accounts, but does not backfill existing verified
accounts. It does not depend on session chat or a user signing in again.

`supabase/signup-notifications.sql` installs a private queue and Auth trigger;
`supabase/functions/signup-notification/index.ts` processes up to five queued
events per run using Resend; `supabase/signup-notifications-schedule.sql` installs
a separate one-minute job. The function requires a dedicated 64-character
lowercase hexadecimal `SIGNUP_NOTIFICATION_SECRET`, the existing
`RESEND_API_KEY`, and a verified `RESEND_FROM`. The scheduler requires `pg_cron`,
`pg_net`, Vault secrets named `storybridge_signup_notify_url` (the HTTPS URL of
this function in the intended project) and `storybridge_signup_notify_secret`
(the same dedicated secret). The function's JWT gateway check is disabled
because it validates that separate secret itself. Restrict access to `pg_net`:
its request queue temporarily contains the secret. Never use a service-role key
as the scheduler secret or put any secret in browser code.

Failed sends stay queued and retry with backoff; the account email is removed
from the queue on confirmed provider acceptance. A minimal per-account sent
record remains until account deletion, and mailbox/provider copies can persist.
The email provider's idempotency key reduces duplicates but cannot guarantee
exactly-once delivery after long outages or uncertain responses. Monitor the
queue, the function logs, the `pg_net` HTTP responses and provider delivery;
a successful cron invocation only confirms that a request was queued. The
privacy wording is a draft and still includes the separate, unreleased chat
preview: review it and the required notices before publishing. Test the complete
path with fictional accounts in an isolated project before any production change.

## Personal and Educational entrances

[`index.html`](index.html) is the public experience chooser. Personal Mode opens
[`personal.html`](personal.html), the former homepage with its existing studio,
player joining, sharing, reviews and help. Both remain at the same directory level
so existing studio/player URLs and account storage do not change. Existing global
brand/home links now open the chooser; the Story sign-in/player Back to main screen
buttons and reference pages with `from=home` return to the Personal homepage.
Reference pages also accept `from=welcome` and `from=educational-home`.
How to Play remains on the Personal homepage and studios, not the shared chooser.
Educational guidance can be added when that module becomes available.
The edition cards have equal dimensions, including when stacked on smaller screens,
with their action buttons aligned at the bottom. Personal and Educational headers
both offer **Choose experience**; the Personal homepage also links to the Admin
Portal. Our Story remains on the chooser, and Educational does not have a direct Personal button.
Educational also provides the shared **Language & Devices** panel and **Service Status**
dialog, moving these into **More** on smaller screens. Its CSP permits only the three
official status-provider origins for connections and same-origin reference frames;
Educational forms and backend account/game connections remain blocked.

On screens at least 1024 by 600 CSS pixels with a primary mouse or trackpad,
supported browsers use a compact 64.4% presentation at normal browser zoom. This
includes touch-capable laptops when their primary input is a mouse or trackpad.
Smaller screens and touch-first devices keep their existing controls. Browser zoom
and text-size controls remain available. Reset browser zoom to 100% to see the
intended compact presentation; older browsers without CSS zoom retain the original
layout.

For a manual release of the compact presentation, copy the changed HTML files,
`styles.css`, `device-guard.css`, `education-preview.css`, `draw-mode.css`,
`game-host.css`, `game-player.css`, `guide.css`, `js/device-guard.js`,
`js/draw-board.js` and `js/game-player.js`. Preserve their directories and the
existing exclusion of the local-only preview files.

The shared chooser uses `images/storybridge-experiences.jpg`, blending family
adventure and collaborative learning. Educational uses `images/storybridge-education.jpg`,
a connected academy landscape with group learning, books and discovery spaces.
Both are static decorative backgrounds, with dark overlays for readable headings
and different crops on smaller screens. Personal keeps its existing landscape.
The two new JPEGs must be included with `index.html`, `education/index.html` and
`education-preview.css` when publishing the background update.

Educational Mode opens [`education/index.html`](education/index.html), labelled
**In Development - Available Soon**. Its host access, school setup and player joining
buttons are disabled. Capacities describe planned features, not an available service.
The public pages do not link to the interactive educational prototype, create
Educational accounts or offer payments. The Educational announcement itself did
not change the Terms; the separate local chat draft is described above.

For the manual website release, copy `index.html`, `personal.html`,
`education/index.html`, `education-preview.css`, `host.html`, `story.html`,
`js/reference-page.js`, `terms.html`, `how-to-play.html`, `language-device-help.html`,
`game-player-help.html`, `draw-player-help.html` and `js/small-screen.js`, retaining their directories.
The existing shared styles and other scripts are already published; include the
two new JPEG backgrounds listed above.

Our Story also uses `images/storybridge-our-story.jpg`: an original Vietnam and
New Zealand landscape with anonymous father/daughter silhouettes joined by a
glowing storytelling trail. On wider landscape screens it fills the background;
on smaller or portrait screens it appears above the reading panel so neither
figure is cropped away. Include `our-story.html`, `styles.css` and this JPEG
when publishing that update. The article text and navigation remain unchanged.
The existing device guard still requires tablet-sized windows to be landscape.
The sign-off includes `images/storybridge-benjamin.jpg` in an ivory scrapbook
frame with a wider blank bottom edge and a decorative gold photo pin, tilted
slightly to the right of the signature. "With love, Benjamin" uses a larger,
warm-gold cursive sign-off; the duplicate photo caption is removed. The supplied
portrait is optimized for the web; its original attachment is unchanged. Include
this JPEG when publishing the sign-off update, after reviewing the local preview.

There is no database or Edge Function deployment for this release.
The obsolete standalone Educational demo pages and their browser-only sample
engine have been removed. The public `education/index.html` remains a coming-soon
page, not a registration or classroom service.

Keep the separate `education-dev/` prototype, its tests and
`supabase/education-*.sql` local. `.gitignore` excludes them from publication;
manual copies must exclude them as well. The prototype still shares
`styles.css` and `education-preview.css` with the public entrance, so preserve
those stylesheets. Copy `.gitignore` into the publishing checkout, review its
tracked files separately, and keep a backup of ignored work. This workspace is
not itself a Git repository. Continue deploying Supabase functions separately
rather than copying backend sources into the website.

## Local Educational prototype (development only)

`supabase/education-foundation.sql` defines private, RLS-enabled organisation,
host membership and lobby tables. In the local prototype,
`supabase/education-roles-development.sql` and
`supabase/education-invitations-development.sql` add separate principal,
school-administrator and invited-teacher roles. Only teachers can lead the
five simultaneous classrooms per school, each with up to 30 players. Local
invitations must be shared manually. The separate
`supabase/education-development.sql` adds local-only verified registration,
administrator decisions and waiting-room APIs. The ignored `education-dev/`
folder provides prototype host, approval and player pages.
These scripts are **not production migrations**: Personal sign-in and all
server entry points are not yet fully separated, and the prototype needs further
authorization, privacy, reliability and device testing. A local-only, text-based
Story Master experiment now supports teacher-reviewed AI chapters and class voting;
Game and Draw gameplay are not included in this development prototype.
Do not deploy the scripts or enable the public Educational controls yet.
Run `tests/education-foundation.test.cjs` with `PGLITE_DIR` set to the existing
PGlite package directory to exercise the foundation in an isolated database.

The ignored local preview has separate setup instructions. It uses unencrypted
HTTP and local Supabase ports can be exposed on all network interfaces. Use
fictional data only, and stop the stack when not testing. It is not safe for
real accounts, children, public networks or publication. Waiting-room access
expires after two hours; deletion is scheduled each minute while the database
is running and can be delayed if it is stopped. Classroom audit data is local
test data only; a real retention policy has not been decided. After the local
`education-memory-only-development.sql` migration, the preview server holds
player names encrypted in process memory rather than in the database. Player
connection metadata remains in the database until leave, classroom end or expiry;
restarting the preview disconnects players. Names are briefly decrypted for
display, and HTTP does not protect them in transit. Offline devices, swap, dumps,
old database logs and backups cannot be guaranteed to contain no remnants.
Production HTTPS, key management and retention policies remain unfinished.
Teacher prompt auditing and personal-information detection are not implemented.

The studios and modes are named **Story Master**, **Game Master**, **Draw Master** and **Chess Master**.
Each studio shows state-aware **Next step** guidance while an adventure is open;
status and error messages remain the source of detail when an action cannot proceed.
For this website-only update, publish `host.html`, `game-host.html`, `draw-host.html`,
`js/host.js`, `js/game-host.js`, `js/draw-host.js`, `styles.css`, `how-to-play.html`,
`personal.html`, `story.html`, `game-player.html` and `draw-player.html` together.
Reload open studios; no SQL or Edge Function changes are needed.
The main-screen **Open Studio** button leads to the shared host sign-in and mode chooser.
The chooser briefly describes Story, Game and Draw before the host selects a mode.
Manual sign-out asks for confirmation because it ends unsaved sessions in all four
modes. Cancel and use Save and Close for eligible Game, Draw or Chess sessions first; Story
cannot be saved and closed. The mode-switch warning also explains the affected mode.
**Mode Selection** now offers **Stay**, **Save and Switch** when the single open
session is eligible, or **End and Switch**. Story only supports Stay/End.
With multiple active sessions, stay and save eligible sessions individually first,
or explicitly end all active sessions in that mode. Saved sessions are excluded.
Navigation follows server confirmation and a check for remaining active sessions;
failed saving/ending keeps the host in the studio. Draw picture preparation must
finish or be discarded before saving; download finished pictures before ending.

Mouse/trackpad screens at least 1024 x 600 use the compact 64.4% scale
described above. Touch-first devices stay unscaled; embedded pages inherit their
parent's scale without applying it twice. Studios
still scroll naturally; player boards retain their responsive fitted layouts,
with viewport heights accounting for the compact scale.
Secondary header actions are in **More**; **Clear Setup Text** is inside setup and
does not end the session. Chess has Next Step/connection guidance, collapsed
**Board Settings**, and the shared first-play tips. Game character discovery on
the common code screen is optional, under **Game Mode Character Help**.
Chess player settings, tips, team details and history scroll in the side ribbon;
opening them does not push the board below the viewport. Setup AI-use disclosures
are expandable without removing their safety/privacy information.
Game tips, Board Guide and Players and Scores are in the side ribbon; unused
score slots are hidden so smaller screens leave more room for the map.
Draw tips and Players and Progress use the same ribbon pattern. Landscape player
boards fit at 1024 x 600 and larger; very short screens can still scroll.
Publish the eight host/player HTML pages, shared and affected mode styles,
`js/common.js`, `js/mode-interface.js`, `js/small-screen.js` and the affected
host/Chess controllers together; reload open pages. No database changes are needed.
Publish `host.html`, `game-host.html`, `draw-host.html`, `js/common.js`, `js/host.js`,
`js/game-host.js` and `js/draw-host.js` together for these reminders.
Player screens give turn or waiting guidance and explain connection recovery. If a
move cannot be confirmed, check the latest state after reconnecting before retrying.
First-play tips open when each mode is first played in a browser. Close them with
Got it (or the tips heading), and reopen them from that heading whenever needed.
Dismissal is stored separately for each mode on that device, not in a player account.
Publish `story.html`, `game-player.html`, `draw-player.html`, `styles.css`,
`js/player-tips.js`, `js/story.js`, `js/game-player.js` and `js/draw-player.js` together.
Publish `story.html`, `game-player.html`, `draw-player.html`, `js/story.js`,
`js/game-player.js` and `js/draw-player.js` together for these message changes.
The Personal welcome screen gives the main logo more space and uses a smaller
adventure heading, without the previous group eyebrow or Host introduction.
After sign-in, each studio shows a locked **Secure Connection** indicator only when the
page uses HTTPS and `window.isSecureContext` is true; otherwise it shows an unlocked
**Unsecure Connection** indicator. It stays hidden before sign-in. This checks browser
connection security, not backend availability, server-side authentication or app security.

Host sign-out, including the automatic 15-minute inactivity sign-out, closes all unsaved
Story Master, Game Master and Draw Master sessions owned by that account. Saved Game
Master games and saved drawings are preserved. Cleanup runs atomically on the
server before Supabase sign-out; a cleanup failure is shown and does not clear the login.
Automatic sign-out is delayed while a started Story Master group, Game Master game or Draw Master drawing has a connected player
who has interacted recently, or while a Draw preparation is active, and is not completed if that activity cannot be verified. The server checks
again while locking player connections before closing sessions, so activity committed before cleanup is protected.
Player connections and unused codes close with the sessions. Game assets are removed
by the existing end operation; Story and Draw retention cleanup remains scheduled.
Apply [`supabase/host-sign-out.sql`](supabase/host-sign-out.sql) to the same project
after the existing session, Game and Draw upgrades, followed by
[`supabase/draw-preservation-upgrade.sql`](supabase/draw-preservation-upgrade.sql), then the picture-review and
preparation-recovery upgrades, **before** publishing the updated
three studio pages and `js/common.js`, `js/host.js`, `js/game-host.js`, `js/draw-host.js`.
The Draw preservation update also requires deployment of `draw-ai`. There is no fallback to sign-out without cleanup.

**Where Stories Connect.** StoryBridge Studio is a collaborative adventure website with a private Host portal and separate Player pages. Responsive layouts adapt to laptop, tablet, and phone viewports. The Studio requires Supabase Auth; players join through individual private codes or links and cannot access the studio without an account. Database row-level security protects sessions, and private-link RPC functions only expose the story fields required by each session.

Reopening an active Story adventure renews host activity using the same checked heartbeat as host interaction. A failed heartbeat is reported rather than silently treating the reopening as successful.

The player page places the full illustration above the story. Challenge answers sit side by side where space allows and stack on narrow phones. Character creation uses a compact layout before the story begins; on smaller screens, scroll to reach all fields and the save button. Longer illustrations and stories remain accessible by scrolling.

Page headers show player counts, age guidance and the minimum Host age beside the StoryBridge logo.
The Player page shows its timer only while connected to a current adventure, including its ready and paused states; the join and connection screens have no timer.

The welcome, Studio and Player pages offer **Language & Devices** help in an in-page reference panel. It explains how to select a language and automatically translate English in Chrome and desktop Edge. Browser translation is separate from story language, can affect other English websites and may miss changing content; provider privacy practices apply. The guide describes the website, not future apps.

The Studio uses OpenAI to generate and adapt an adventure chapter by chapter. The Host chooses the story audience (Children or Adults), enters one player name or a group roster, and either selects illustration appearances or lets players create their own characters. Choose Children if anyone is under 16; Adults mode is intended for ages 16 and up and uses more nuanced themes and choices while staying non-explicit and non-graphic. Children's difficulty guidance is Easy ages 5–9, Medium ages 10–12 and Hard ages 13–15; these are guides, not restrictions. The recommended length and challenge counts are visible in setup; open **Advanced options** for dice rolls, challenge source and the ending. Settings remain active when the section is closed. Each chapter has a choice timer that starts when the discussion is finished (3 minutes with a challenge, 2 without), and the adventure length is estimated from the chapter and challenge counts. The adventure clock runs only after each discussion is finished. Player names identify individual codes and appear as co-heroes in the shared story. AI requests run in a Supabase Edge Function; the OpenAI API key is never sent to the browser.

For standard adventures, a separate AI quality check reviews each chapter before
illustration, including the concept and characters and, for later chapters,
earlier events, discussion notes and the selected choice. A rejected draft is
regenerated once; repeated rejection or an invalid review stops creation and
shows an error. During later chapter generation the timer is held. If generation
fails or is interrupted, it remains paused until the Story Master resumes it;
after a successful chapter, the previous pause setting is restored and discussion
starts. If an interrupted request has not cleared, wait up to five minutes before
resuming. The checks and retries add time and AI charges, can miss errors or reject
a usable chapter, and do not replace Story Master review.

In standard adventures with four or more players, the AI is asked to give the first
character a moment in the opening, and focus later chapters on the player
whose choice led to that chapter. The other characters remain part of the group
without every name being required in each scene. Fewer chapters than players
may mean not everyone has a spotlight turn, and AI can still overlook someone;
the Story Master should review the story. Smaller groups and Mystery adventures
continue to require every player's name in each scene. The spotlight change itself
needs the updated `story-ai` function and guide, but no additional SQL; follow the
other pending deployment prerequisites when publishing these changes together.

After a standard adventure challenge is solved, the next chapter receives its
question as context and is encouraged to reflect the success when it fits the
story and the chosen action. Skipped challenges are not treated as solved.
The answer and individual contributions are not supplied for this purpose, and
the AI is told not to invent them or create rewards or items. This is narrative
guidance, not a guaranteed consequence or a change to the challenge rules.

New standard adventures use a private, flexible story plan. Once all character
details are ready, the Host generates the plan, may edit or regenerate it, saves
edits, approves it and creates the opening. The plan is stored separately from
player-visible adventure data and is sent to OpenAI as context for later
chapters; generated text can still reveal planned surprises. Player choices
can change the direction, and AI can overlook or contradict the plan. Editing
characters before creating the opening clears the plan. Applying changed
adventure settings restarts the story and requires a new plan. Existing
adventures without a plan remain playable and do not acquire one automatically.
Plan generation and moderation add time and may incur charges.

For rollout, back up and verify the Personal project, then apply
`supabase/story-plan.sql` after `story-mystery-review.sql` and the existing
Story lifecycle and character upgrades. Deploy the matching `story-ai`
function, then publish the updated Host and Player pages and scripts, guide and
Terms together. Existing deployed Host pages can continue using legacy
adventures during this order; reload pages afterward. The changed Host files,
Terms and function also include other pending phone and Mystery work: review
their separate deployment instructions before publishing. No production SQL
or deployment is performed by these local changes. For the later-chapter review
and timer hold, pause active adventures and apply
`supabase/story-standard-generation-hold.sql` after the Story generation-status,
host-choice and Mystery-review upgrades before deploying the matching `story-ai`
and website files. Reload the Host and Player pages.

The recap feature itself adds no SQL migration. Deploy the matching `story-ai`
function and publish the updated Host and Player HTML and JavaScript, the guide
and its updated links together. The same files also contain the other pending
changes above, so complete their prerequisites first and reload open pages.

The Host can select English, Vietnamese, te reo Māori, French, Spanish or Italian as the story language. Non-English chapters, choices, activities and challenges show an AI-generated or built-in English translation below the original; sentence-by-sentence translations are generated for story scenes. Invalid chapter translations are automatically retried up to three times without regenerating the chapter; if all attempts fail, an error is shown. Translations may contain mistakes and should be reviewed by the Host; te reo Māori content should be reviewed by a fluent speaker. Vietnamese, te reo Māori, French, Spanish and Italian word scrambles use small built-in vocabularies rather than extracting words from the scene. The interface itself remains in English. Read-aloud uses a matching voice installed on the device when available; otherwise, it can use an AI-generated OpenAI Realtime voice. The text being read is sent to OpenAI for cloud narration, may be mispronounced, and may incur extra charges. Each player is limited to 20 cloud narration sessions per hour, with a three-second minimum between requests. Read-aloud controls pause and resume playback; **Restart reading** starts the current story text again from the beginning. Changing the story language during an adventure asks for confirmation and ends it for everyone before returning to setup. Existing adventures default to English. Translation and automatic retries use additional AI requests and may incur extra charges.

The site uses self-hosted Noto Sans with semibold emphasis and additional line spacing for readability, including Vietnamese accents and Māori macrons. The complete variable font comes from [Google Fonts](https://github.com/google/fonts/tree/main/ofl/notosans); its SIL Open Font License is included in `fonts/noto-sans/OFL.txt`. The approximately 2 MB font is loaded from the site and can be cached by the browser according to hosting settings; no external font service is contacted by visitors. Unsupported scripts and failed font loads fall back to device fonts, so check the intended iPad and laptop. The website and its online features still require a connection. To publish this typography update, publish `fonts/noto-sans/` including its license, `styles.css`, `game-player.css`, `game-host.css`, `draw-mode.css`, `education-preview.css`, `device-guard.css`, `guide.css`, and the updated HTML pages together; the Educational development preview also uses `education-dev/dev.css` and `education-dev/server.cjs`. The typography change itself needs no SQL. If publishing the previously updated Host pages at the same time, follow the Story Host connection migration order below first.

Device and cloud narration use a slightly slower pace; the result depends on the voice. New AI-generated chapter text, discussion prompts, choices and challenges whose English text matches the original are rechecked for missed translations, except number-only answers. Names and words shared between languages can legitimately remain unchanged. This check can make an additional AI request and is not a guarantee of accuracy; previously saved translations are not automatically corrected.

## Draw Master

### Draw and Guess

The authenticated Draw entry now opens [`draw-games.html`](draw-games.html): choose the existing
Colour by Numbers game or Draw and Guess. The new game has a separate
[`draw-guess-host.html`](draw-guess-host.html) studio and
[`draw-guess-player.html`](draw-guess-player.html) player screen. It retains `mode: "draw"`,
the shared one-use code redemption, Draw connections, ownership, presence and cleanup.
Existing Draw entry pages route a `state.game === "guess"` session to the new screens.

Create 2-10 players and choose whether the host plays as Player 1 or spectates.
The studio shares Colour by Numbers' collapsible settings, numbered setup steps,
dropdown and player-name sizing, and the Draw Master option under Player 1.
Audience and subject guidance is vertically centred beside its dropdown, stacking below on narrow screens.
Active games appear above setup, ahead of saved drawings. Private invitations use
the shared code-row layout and **Copy All Player Codes** control. Players use
`player.html?join=1`; the shared Draw entry routes them to their game after redemption.
The spoiler-free host and optional AI-subject update requires the backend upgrade below.
The host acknowledges `draw-guess-1` for built-in subjects or `draw-guess-ai-1` for AI subjects. Codes are available in the lobby;
the server requires every player to connect before starting. Each player draws once in shuffled
order. Only the current artist receives three prompt choices and chooses a subject.
Playing hosts receive no selected answer through the Studio, even on their own artist turn;
their player screen receives their own choices and answer normally. A spectating host
can still see the selected subject for supervision, but never the three choices.
Prompt choices and pre-reveal answers live in restricted tables, never in shared drawing state.

Built-in subjects remain the default, including older drafts and games. Optional AI generation
prepares all turns once at creation, using only the audience and turn count. No player names,
codes, tokens or drawings are sent for generation. Strict structured output, distinct short
English subjects/aliases and moderation are required before private subject sets become ready.
Generated aliases belong to their round, not the shared built-in catalogue. The host receives
only preparation status, never the generated lists. Start/Next still use the same server actions;
there are no paid generation calls between turns.

Preparation fails explicitly without advancing play or substituting built-in subjects.
**Recover Last Creation** keeps the original creation details; **Retry AI Subjects** works
in an already-open waiting room. Ready sets are reused without another paid request.
An in-flight claim blocks concurrent generation for 120 seconds; failed/expired claims
require an explicit retry. Each host has six preparation attempts per fixed one-hour window,
separate from Colour by Numbers. Generation, moderation and explicit retries can incur charges
even when unsuccessful. AI age suitability is not guaranteed: supervise drawings and guesses
and reveal/skip or end unsuitable play.

Freehand pointer input supports mouse and touch, coloured pens, four widths, a white eraser,
undo and confirmed clear. Coordinates are normalized to 1000x650 and sampled to at most
200 points per stroke; a round supports 250 strokes. Strokes have UUIDs for idempotent retries.
Only the current artist can modify the current round. Live snapshots send the canvas/feed only
when their revision changes; reconnections restore the complete current drawing.
Unsent strokes remain visible and can be retried or explicitly discarded.

Other players can keep guessing until correct, with a one-second minimum interval and
a 15-attempts-per-minute rate limit, not a per-round cap.
The `draw-guess` Edge Function claims an authorized request before using the shared
OpenAI text-safety helper, then commits an allowed result through a service-only RPC.
Failed or malformed safety checks fail closed. Correct answers are matched on the server
using case/spacing/punctuation normalization, optional leading articles and curated aliases,
not fuzzy spelling. Wrong guesses containing an answer alias are hidden to prevent spoilers.
Correct guesses appear as a success event without their text until reveal.
The feed keeps the latest 60 incorrect guesses and every correct event for the round.
Requests cannot award points twice, and released/changed connections invalidate pending delivery.

Correct guessers receive `max(100, 1000 - 5 * floor(elapsedSeconds))`, using the server's
subject-selection and guess-claim timestamps, so moderation latency does not reduce points.
The artist receives 100 points per correct guess. Every other player must guess correctly to
end the round, including disconnected players. **There is no automatic round timer.**
The host can confirm Reveal and Skip, preserving earned points, then choose Next Round.
After the full rotation, Finish Game shows final scores.
The host player has authenticated side-ribbon controls and a collapsed studio above the canvas.
Player scores span the bottom beneath the canvas and guessing controls, with wrapping cards
and scrolling for larger groups; the Host Studio retains its separate score list.

Draw and Guess cannot be saved; existing Colour by Numbers saves remain unchanged.
Ending any guess session, including cross-mode sign-out cleanup, deletes its private subject sets, rounds,
guesses and sketches through the session trigger. Expired sessions use the existing
`draw_cleanup()` schedule. The backend protections for active Draw groups include both games.

### Deploy Draw and Guess

This is **not** a frontend-only release. Keep it local until deployment is requested.
Back up and pause Draw play, then reapply the updated [`supabase/draw-guess.sql`](supabase/draw-guess.sql)
after all existing Draw upgrades and `chess-shared-join.sql`, then apply
[`supabase/draw-guess-ai-subjects.sql`](supabase/draw-guess-ai-subjects.sql). Both are safe to apply twice.
It wraps existing Draw host/code actions and shared redemption without changing Colour by Numbers.
If the base or older migrations are reapplied, apply the AI-subject upgrade last.
Verify the existing `draw-mode-cleanup` schedule is enabled.

Deploy `draw-guess` with JWT verification disabled as configured in
[`supabase/config.toml`](supabase/config.toml). Both functions import
[`supabase/functions/_shared/text-safety.mjs`](supabase/functions/_shared/text-safety.mjs);
redeploy `personal-chat` too if that shared helper changes. This subject-generation update leaves it unchanged.
Use the existing `OPENAI_API_KEY`, `SUPABASE_ANON_KEY` and optional `OPENAI_MODEL`
(default `gpt-4.1-mini`, requiring strict structured-output support). AI subjects add a text-generation
and moderation request; built-in subject selection makes no generation request.
Never publish backend source, private backups or service keys in the frontend checkout.

Publish the three new Draw pages, `draw-guess.css`, the three `js/draw-guess*.mjs` modules,
updated `host.html`, the existing Draw entry pages/controllers, `draw-player-help.html`, `how-to-play.html` and `terms.html`
together, then refresh open pages. Shared-mode routing still uses the existing `draw` code token.
Validate a real host and two separate player devices after backend/frontend deployment; local
fixtures use fictional accounts and mocked moderation and do not prove physical-iPad or live-provider behavior.

### Draw options and original-artwork preview

The host can choose six generic themes or a custom idea. Surprise Me selects another catalogue theme locally,
without an AI request; only Prepare picture generates an image. Theme ideas remain editable; edits switch
to a custom idea so the server screens and uses the actual text. Subject and setting belong in Picture idea,
with optional Mood directly underneath. Older saved scene details are restored into the idea without duplication.
Simple, Standard and Detailed complexity target
larger/fewer, moderate and existing detailed spaces respectively, without changing the colour count.
Detailed remains the default for old sessions. The server accepts at most 120/240/500 regions respectively;
AI targets are guidance, not guarantees, and failures never trigger paid automatic regeneration.
Settings are retained with successful session artwork; new generation jobs remain temporary.

Before preparation, the palette dropdown offers AI chooses, Nature, Ocean, Soft Pastels, Bright & Bold and
Warm Earth. Presets display numbered swatches and adapt to any chosen count from 4-30: smaller counts select
evenly across the original palette, while larger counts retain it and add lighter/darker shades.
The server independently verifies the exact resized palette. Custom palette offers a visual grid of 255
distinct colours, without visible hex codes; select a numbered palette slot, then its shade.
Swatches use at least 44px touch targets; the grid adapts to the available width and scrolls on smaller screens.
On smaller screens the palette actions stay visible and the selected colour stays above the scrolling grid.
Secondary header actions move into More and return to their original positions on larger screens.
Optional long setup guidance is expandable; privacy, copyright and generation-risk notices remain visible.
Focused form fields are scrolled into view when needed, including visual-viewport keyboard resizing.
Portrait Draw player layouts place the picture above large colouring controls; larger layouts are unchanged.
The main colour-count field remains editable for custom colours; the dialog follows that count and only
edits shades. Reducing the count keeps extra colours available when it is increased again, and increasing
beyond the saved palette adds distinct editable grid shades. Cancel keeps the previous selection.
AI chooses retains object-aware automatic palette generation. Preset/custom colours and their order
are enforced during generation, review and storage; AI assigns the nearest appropriate available shade
without replacing them. A restrictive palette may give approximate object colours. The preparation's
selected count is used for segmentation and stored only with successful artwork, so failed replacement
preparations do not invalidate an existing picture. Choosing/editing palettes makes no AI calls.

Known prohibited names are rejected before paid generation. The existing palette-planning call also returns
a required structured original-artwork risk decision. After existing image safety moderation, the existing
colour-review call assesses the original image for recognisable protected material while matching colours.
Uncertain, missing or invalid screening results cannot approve new artwork. Service-only generation-specific
input and output approvals gate image recording and storage; disabling `reviewColours` cannot bypass review
for a new policy-version-1 job. Older in-flight jobs keep their original compatibility path, and existing
artwork is not changed. Review metadata is diagnostic, not evidence of legal clearance.
This adds response tokens but no new AI calls, image requests, dependencies, permanent gallery or auth/billing changes.
Copyright conditions for Story Master, Game Master and Draw Master and the Draw artwork/privacy conditions are included in
`terms.html`, version `2026-12-20.2`. The service and Draw downloads may be used for personal, classroom and
internal professional purposes; selling or licensing generated artwork separately remains prohibited.
Educational facilities may use adult-led sessions, subject to institutional authorisation, supervision,
required permissions and privacy review. Future institutional access arrangements are separate from
the current subscription system. These permissions do not establish school privacy compliance,
curriculum accreditation, learning outcomes or rights to third-party material.
After entering valid signup details and choosing Create account, new hosts
must review the full Terms in a floating dialog. I agree stays disabled until the matching Terms version
loads and the bottom is reached, then creates the account using the existing acceptance-recording mechanism.
I decline, Escape or closing the dialog returns to a cleared sign-in screen without creating an account.
Scrolling does not prove that someone has read or understood the Terms. Existing hosts are not asked to accept again, and their historical
acceptance records and sign-in behaviour are unchanged. Have the wording legally reviewed before commercial
launch; automated screening and these notices do not establish legal clearance or copyright ownership.

Before publishing these updates, retain the existing backend/SQL baseline, ensure no drawing preparations
are in flight, and coordinate applying the Draw SQL and deploying the updated Draw function before the frontend.
Do not deploy the new SQL alone while the old function is still being used to prepare drawings.
Publish `js/draw-settings.mjs` with the changed Draw studio/player HTML, host/board scripts, Draw CSS and help.
No production deployment or paid generation is performed by the isolated local preview.

Colour by Numbers is the collaborative colouring game within Draw Master, reached from the authenticated Draw game chooser.
The host chooses one picture idea, an audience, 2-10 players and 4-30 colours (default 30).
The studio uses full-width collapsible settings and Story Master-style player fields. The Host
can play as Player 1 using the same checkbox as Game Master, directly below Player 1's name.
Settings collapse when a drawing is opened and reopen after End.
AI generates a detailed black-and-white colouring page and automatically chooses and saves a harmonious palette of related
hues, coordinated shades and gentle accents suited to the idea. Browser segmentation
finds closed areas, places numbers inside them and rejects insufficient or excessively fragmented artwork.
Shared border detection and balanced graph colouring give neighbouring areas different numbers and use every
palette colour; the server rejects matching neighbours rather than accepting an invalid assignment.
If assignment cannot be completed, preparation reports an error: prepare again or choose more colours.
Existing saved drawings retain their original artwork and colour counts.
Players use the same Roll the dice button as Game Master. They do not see the palette: each roll reveals
its colour and number in a floating dialog, which closes after 3.8 seconds or with Back to picture.
Ordinary fill updates do not replay the reveal. Already coloured areas remain visible to everyone.
The service validates disjoint area masks and verifies that the stored image is the AI-generated image.
The host reviews the picture and colours before starting; the palette is read-only and saved automatically.
Show whole picture and Focus next area share one button row below the palette.
Player names and joining credentials are not sent to AI.

Starting shuffles the original player slots. The active player rolls a numbered colour die, then fills up to
the Host's chosen limit of 1-10 areas, or all remaining areas of that colour. All is the default for new and existing
drawings; changing the limit takes effect on the next area filled. Unfinished areas remain eligible for later rolls.
Completed colours are excluded from subsequent rolls. The picture automatically
focuses each matching area; players can tap or click the space, or use the keyboard-accessible **Fill**
button. There are no player view controls. A bright pink-and-white outline follows the target area's
actual perimeter and gently pulses for the active player only (steady with reduced motion).
Other players and the studio preview do not show the glowing boundary. Ending a turn returns to the full picture.
These actions remain server-validated. All players see live progress. There is no individual winner or fixed timer.
Finishing opens a floating completion dialog for each connected player, with Download drawing, Exit session,
and View picture. Downloading is optional and repeatable; it does not disconnect anyone or close the dialog.
The PNG retains the full picture and adds a small, bottom-right footer: "This image is generated by StoryBridge's
AI Engine.", "Personal, classroom and internal professional use. Not for resale." and
"Third-party rights remain with their respective owners." The on-screen picture is unchanged.
Session length depends on artwork complexity and the number of colours.

The studio shows player check-in and a shared preview, and supports Skip turn, Save and Close, End, and playing as the named host.
New preparations also compare the picture with the requested idea in the existing visual review. The studio shows
possible missing details or uncertainty as an advisory; it never blocks starting, and older pictures may have no
review. The host can toggle a local full-colour preview without changing saved progress or the player display.
The idea review adds no AI request but may change response costs. AI assessments can be wrong.
After moderation, an unfinished generated image is kept privately for 30 minutes. Before visual review starts, a host
can resume numbering on any signed-in host device without requesting another image. The normal AI visual review
still applies and can incur a charge; a deterministic area-detection failure may recur. Preparation can be discarded
explicitly and must finish or be discarded before starting or saving. Discarding cannot reverse AI charges, and
manual sign-out or ending removes the unfinished preparation. Active preparation delays idle sign-out.
Save and Close preserves unfinished drawings for eight days, disconnects players and closes their codes. Reactivation
rotates credentials and requires new codes, without regenerating artwork. Finish or discard any picture preparation first.
Download a finished PNG before ending. Save or end the current drawing before creating another or returning to mode selection.
When the host ends a drawing, every player returns to the shared code-entry screen on the next
three-second update, or when their backgrounded page becomes visible again. Closed-session player
credentials are cleared; temporary connection failures still offer Reconnect.
Private codes use the shared join-code font and `ABCDE-FGHJK` format; the creating browser stores and restores
displayed codes without changing the normalized hashes or encryption. Legacy saved drawings and their
backend recovery remain supported to preserve existing progress. Active drawings expire after five inactive hours.
Each invitation has Copy code and New code buttons; copying shares the displayed, grouped code and reports
clipboard failures without replacing it.
After joining, Play as the host resumes that same Draw player directly, like Game Master; otherwise it prefills
the shared code-entry page without reusing another mode's or player's connection.
The Draw player page has a collapsed Studio panel at the top for the playing host only.
It checks authenticated ownership against the isolated Draw session before showing or loading the studio.
Expanding lazily loads the full active studio in place, without releasing the player connection or redeeming
another code. Collapsing keeps the studio and player progress intact. An Open studio page link also reopens
the active drawing separately. Embedded studios hide the redundant page header and Play as button;
sign-out and mode selection navigate the whole page rather than creating nested player views.
The panel disappears and unloads on sign-out or account changes. Host interaction in player mode maintains
the existing 15-minute host inactivity window; passive polling does not.
Turn, last-action and colour information sit below the player heading; the dice and fill buttons sit beside the picture.
Exit session disconnects only that player. A finished drawing ends immediately when its last live player connection
is released. Closing a tab without exiting lets its existing two-minute connection lease expire; minute-by-minute
cleanup removes finished drawings once no live connections remain. Active unfinished drawings and legacy saves
keep their existing lifetime. Snapshot, exit and cleanup operations serialize on the drawing before changing
connections so reconnects and simultaneous exits cannot incorrectly end a still-connected session.
Polling does not renew activity. Automatic Host sign-out is delayed while a connected Draw player has interacted
within 15 minutes; if activity cannot be verified, sign-out does not complete. Signing out still ends unsaved
drawings once the delay no longer applies. Only one active Draw session is allowed per host; different hosts remain isolated.

### Deploy Draw Master

The Story, Game and Draw studios offer an optional Quick Start view that collapses optional setup sections without
changing their values or starting an AI request. The full setup remains the default. Publish `host.html`,
`game-host.html`, `draw-host.html`, `styles.css`, `js/quick-start.js`, the updated guide and its entry pages together.
No SQL or Edge Function deployment is needed.

The studio shows total and remaining prepared areas and an estimated remaining play time. The host can adjust
the assumed seconds per area (default 12), including rolls, turns and discussion. This page-only setting resets
on reload; the estimate excludes preparation and is not a timer or guarantee. Publish `draw-host.html`,
`js/draw-host.js`, the updated guides and their entry pages. No SQL or Edge Function deployment is needed.

For the accessible fill control, publish `draw-player.html`, `js/draw-player.js`, `draw-mode.css`, the updated guides
and their entry pages together. No SQL or Edge Function deployment is required. Reload open player pages.

For preparation recovery, back up and pause play. After the Draw preservation and picture-review upgrades, apply
[`supabase/draw-preparation-recovery-upgrade.sql`](supabase/draw-preparation-recovery-upgrade.sql), then deploy
`draw-ai` and publish the updated Draw pages, scripts, guides and guide-entry pages. Apply the picture-review SQL
first if not already applied, so private review details stay out of player responses. This upgrade stores a
moderated generated image, title and palette in the restricted generation-job table until preparation finishes,
is discarded or expires. Expired jobs become inaccessible immediately and are removed by `draw_cleanup()`; verify
that the existing minute-by-minute `draw-mode-cleanup` pg_cron job is enabled, or arrange equivalent scheduled cleanup.
Without scheduled cleanup, expired image data may remain stored until a new preparation or session cleanup.
If older Draw, personal-idea-length or Draw preservation SQL is reapplied, reapply this recovery upgrade afterwards.

For the picture-review update, back up and pause play. Apply
[`supabase/draw-picture-review-upgrade.sql`](supabase/draw-picture-review-upgrade.sql) after Draw preservation
and **before** deploying `draw-ai`: it removes the host's idea-review details from the player artwork RPC.
Apply `draw-preparation-recovery-upgrade.sql` next, then deploy the updated `draw-ai` and publish `draw-host.html`, `draw-player.html`, `js/draw-host.js`,
`js/draw-board.js`, `draw-player-help.html`, `how-to-play.html`, and the updated pages linking to the guide
(`personal.html`, `host.html`, `story.html`, `game-host.html`, and `game-player.html`). Reload open pages.
If `draw-mode.sql` is reapplied, reapply Draw preservation, picture review and preparation recovery before resuming play;
the older script replaces the player artwork RPC and would otherwise expose review details to players.

For the preservation and turn-limit update, back up the database and pause play. Apply
[`supabase/draw-preservation-upgrade.sql`](supabase/draw-preservation-upgrade.sql) after the existing Draw,
personal-idea-length, host-sign-out, Story presence and Game preservation upgrades; apply the picture-review and
preparation-recovery upgrades next, then deploy the updated `draw-ai`
function and publish the updated Host and Player pages, scripts and guides together. Reload open pages. Reapply this
upgrade if an older Draw, personal-idea-length or Game preservation script is subsequently applied, as those scripts
replace functions this update protects. Never reapply it during active preparation or play.

1. Apply [`supabase/draw-mode.sql`](supabase/draw-mode.sql) **after** the existing Story/Game lifecycle upgrades.
   It adds isolated Draw storage and wraps the existing shared code-redemption RPC without changing its Story/Game
   behaviour. If the lifecycle script is reapplied, follow Draw Master with the preservation, picture-review and recovery upgrades. The migration is idempotent; when pg_cron
   is installed it schedules cleanup every minute.
2. Deploy `draw-ai` with JWT verification disabled (`supabase functions deploy draw-ai --no-verify-jwt`).
   The function verifies host JWTs itself; player actions require private tokens, active connections and an exact
   revision. Use existing `OPENAI_API_KEY`, `OPENAI_MODEL` and `OPENAI_IMAGE_MODEL` secrets. AI image/text generation
   and moderation can incur charges, including on failed preparations; six preparations are allowed per fixed hour.
   Failed AI preparations clear their own generation job automatically. If browser image or numbering fails before
   visual review starts, the host may resume the retained image or discard the preparation. Review failures may
   clear it; no automatic paid retries are made. Discarding a running preparation does not cancel incurred charges.
   Image request failures log provider error codes, parameter names and request IDs without logging ideas or images.
   Organisation-verification and billing failures show actionable messages rather than asking for repeated retries.
   New frontend preparations request one additional AI visual colour review of the already safety-checked image
   and its validated region coordinates. The image must match the generation's recorded hash before AI review.
   A service-only, generation-specific claim prevents repeated or concurrent paid reviews of the same job.
   Natural object colours are preferred unless the idea explicitly requests fantasy colours or a sunset.
   Region assignment selects the nearest appropriate palette shade while retaining different neighbouring
   numbers and full palette coverage, rather than forcing balanced arbitrary colours onto large areas.
   AI recognition can still be imperfect, especially with very few colours or tiny areas. This adds time and
   AI cost without automatic retries. Existing artwork and older clients keep their original assignments.
   The visual review receives both the original image and a server-rendered, blue-numbered region map.
   These numbers are area IDs, not palette numbers. Responses must identify every area exactly once by ID;
   missing, duplicated or invalid IDs are rejected rather than shifting the colour assignments.
   Validated target colours and the review version are retained with new artwork for diagnosis.
   The Prepare picture button stays disabled throughout generation, numbering and storage. Database calls that
   acknowledge image generation and storage return no JSON data; HTTP 204 is an expected success for these calls.
3. Publish `draw-host.html`, `draw-player.html`, `draw-player-help.html`, `draw-mode.css`,
   `js/draw-art.js`, `js/draw-colours.mjs`, `js/draw-board.js`, `js/draw-host.js`, `js/draw-player.js`, and the changed
   `host.html`, `story.html`, `game-host.html`, `game-player.html`, `language-device-help.html`, `terms.html`, `js/common.js`, `js/story.js`
   and `js/reference-page.js` together with their existing style, icon and device-guard dependencies.
4. Test one real generated picture before use. AI outlines may contain gaps; preparation explicitly refuses pictures
   with fewer usable areas than palette colours. Try a more detailed idea or fewer colours rather than accepting
   an unusable image. No new secrets or service keys belong in frontend files.

Run `node --test tests/draw-mode.test.cjs tests/draw-storage.test.cjs` with the existing `PGLITE_DIR` package setting
for engine, mask and real PostgreSQL lifecycle validation. Backend source can be checked with
`deno check supabase/functions/draw-ai/index.ts`.

### Personal idea length update

Personal Story, Game and Draw ideas accept up to 4,000 characters and show a
live count beneath each idea box; the local
Educational prototype remains at 400. To release this change to an existing
deployment, first back up the database and compare the deployed Draw functions
with `supabase/draw-mode.sql`. After the current Story and Draw upgrades, apply
[`supabase/personal-idea-length-upgrade.sql`](supabase/personal-idea-length-upgrade.sql),
then deploy `story-ai`, `game-ai` and `draw-ai` with their existing configuration,
including the updated shared `js/draw-settings.mjs` in the Draw function bundle.
Finally publish `host.html`, `game-host.html`, `draw-host.html`, `styles.css`,
`js/common.js`, `js/host.js`, `js/game-host.js`, `js/draw-host.js` and
`js/draw-settings.mjs`, and reload open
studios. Do not reapply older Draw SQL afterwards; it can restore the old limit.
Verify all three modes with disposable sessions before use. Longer ideas may
increase AI latency and usage charges, and remain subject to safety checks.

## Service notices

Every page has a **Service Status** button in its top ribbon. It opens a closable dialog with reports from the official Supabase, OpenAI and GitHub status pages, checked directly by the browser every five minutes while the page is visible. Green means all providers report no issues or scheduled maintenance; orange means at least one reports an incident, scheduled maintenance or non-normal status; red means all three report a `critical` outage. Grey means status is being checked or cannot be confirmed when no warning is known. A known warning remains orange even if another provider cannot be checked; the accessible button description and dialog include unavailable statuses. The light reflects provider reports, not a test of this StoryBridge installation or proof that all parts of a provider are down. Escape also closes the dialog; browsers without native dialog support use an expandable section instead. Provider reports may be delayed or cover unrelated products or regions. The Supabase project region is `ap-northeast-1`; other regions are also shown. Structured maintenance times are shown in the device's local time; if a provider only publishes times in its update text, that text retains the provider's stated time zone. Unannounced outages and account-specific problems may not appear.

The status requests omit credentials and referrers, but each status provider receives the browser's IP address and normal connection information. Publish `index.html`, `host.html`, `story.html`, `admin.html`, `our-story.html`, `how-to-play.html`, `terms.html`, `styles.css`, `js/host.js` and `js/service-status.js` together for the status dialog and responsive layout updates. No Supabase migration or Edge Function deployment is needed for these changes.

These checks do not send email notifications. If GitHub Pages is unavailable, the in-site notice cannot be loaded.

For the numbered setup and clearer play instructions, publish `index.html`, `host.html`, `story.html`, `admin.html`, `how-to-play.html`, `styles.css`, `js/common.js` and `js/host.js` together. No Supabase migration or Edge Function deployment is needed for these website changes.

For the consistent button sizing and updated setup, publish all seven HTML pages, `styles.css` and `js/host.js`. The player's text-size control also scales button text; icon-only controls retain their icon sizing.

## Website reviews

Signed-in adult Hosts can submit a star rating, first name, last initial and comment at the bottom of the Studio. Player website reviews and written feedback are currently unavailable. Reviews are stored privately and emailed to `admin.storybridge@gmail.com`; all reviews are checked before publication, and only approved reviews appear in the welcome-page carousel. Host reviews show the supplied first name and initial followed by “Host Review”; previously submitted player reviews show “Player Review” without a name or email. Do not put personal information in review text. Sign into the Admin Portal with the confirmed `nexuslink@live.com.au` account to approve a review or remove it from public view. The database checks the signed-in account server-side. One review per account per hour is allowed. The moderation queue reports when email delivery was not confirmed; the review remains in the queue if email fails.

With three or more approved reviews, the carousel scrolls continuously in a loop. Visitors can pause it; it also pauses during interaction and when reduced motion is enabled. Reviews remain manually scrollable.

The Studio also offers private feedback, emailed with the Host's supplied first name, last initial and authenticated account email to `admin.storybridge@gmail.com` and never published. Feedback text is not stored in the database; a per-account counter limits attempts to three per hour. Email failures are shown to the sender. The separate optional thumbs-up/down adventure rating remains available to players and is linked to the participant record while it exists.

To deploy reviews and feedback, apply (or reapply) [`supabase/site-reviews.sql`](supabase/site-reviews.sql) after `ai.sql`, deploy `story-ai`, and publish `index.html`, `host.html`, `admin.html`, `story.html`, `how-to-play.html`, `terms.html`, `styles.css`, `js/host.js`, `js/story.js` and `js/site-reviews.js` together. Reapplying changes the review administrator from the previous address to the confirmed `nexuslink@live.com.au` account. The SQL and Edge Function both disable new player website reviews and written feedback; previously submitted reviews are retained. Configure the existing `RESEND_API_KEY` and, for delivery to the administrator, a `RESEND_FROM` sender verified with Resend. The default Resend test sender only delivers to the Resend account owner's email address. Verify the administrator's Supabase account email and test host private feedback, host review submission, email delivery and approval before use.

### Configure review and feedback emails

These are administrator notifications, not confirmation emails to the submitter. They use Resend through the `story-ai` Edge Function, independently of Supabase's account confirmation email settings.

1. Create a Resend API key in the Resend dashboard. Keep it private: do not put it in website files, source control or chat.
2. In the correct Supabase project, open **Edge Functions → Secrets**, add `RESEND_API_KEY` with that key as its value, and save it. Supabase says updated Edge Function secrets are available immediately. The exact “Feedback email isn't configured” message means the running function could not find this secret.
3. For production delivery, verify a domain you control in Resend, then set the Supabase secret `RESEND_FROM` to a sender on that domain, for example `StoryBridge <feedback@your-verified-domain.example>`. Replace the example with your actual verified domain. This sender is also used for moderation alerts. A Gmail address is a recipient, not a domain you can verify as your own sender.
4. Without `RESEND_FROM`, the test sender `onboarding@resend.dev` can send only to the email address associated with the Resend account. Since these notifications go to `admin.storybridge@gmail.com`, that address must be the Resend account email for this limited test; otherwise use a verified domain and `RESEND_FROM`.
5. Submit a test review and check the Admin Portal, then send test private feedback and check the administrator's inbox and spam folder. A review is saved even if its notification fails; do not resubmit it just because email failed. Feedback is not saved in the database; if delivery is uncertain, follow the message before retrying.
6. If it still fails, inspect the `story-ai` Edge Function logs for missing configuration or a Resend error status and check the Resend email activity. Verify the key, sender domain and recipient restrictions without sharing the key. If the function code or database setup has not yet been deployed, follow the deployment steps above.

See [Supabase Edge Function secrets](https://supabase.com/docs/guides/functions/secrets) and [Resend's test-domain restriction](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain).

The Host preview starts with an empty state and shows only the created adventure's
published content and illustrations. There is no bundled sample story or picture,
and login does not request an AI image. A missing story moment is identified with
an explicit message and no invented choices. Hosts must enter their own concept.

## Set up Supabase

1. Create a Supabase project and enable Email authentication.
2. Install [`supabase/schema.sql`](supabase/schema.sql) on a new project. On both new and existing projects, apply the current [`supabase/ai.sql`](supabase/ai.sql) in the SQL Editor. Then apply [`supabase/join-codes.sql`](supabase/join-codes.sql), [`supabase/finish-adventure.sql`](supabase/finish-adventure.sql), [`supabase/story-twists.sql`](supabase/story-twists.sql), [`supabase/teamwork-challenges.sql`](supabase/teamwork-challenges.sql), [`supabase/characters.sql`](supabase/characters.sql), and [`supabase/feedback.sql`](supabase/feedback.sql) (optional thumbs up/down at the end). These scripts add AI story storage, pacing and challenges, private participant access, join codes, group readiness tracking, private story twists, and character creation. They can be reapplied. After installing the Story lifecycle upgrade, apply [`supabase/retire-teamwork-challenges.sql`](supabase/retire-teamwork-challenges.sql); reapply it if the historical teamwork script is run again. Apply the scripts before deploying the matching Edge Function and website.

   The current `ai.sql` can also be reapplied after story twists are installed; it retains their triggers. Run database updates when no adventure is active.
3. `js/config.js` contains the project's URL and public publishable key. The key is intended for browser use; never put a `service_role` or secret key in this website.
4. The Host sign-in page offers email account creation, but public sign-ups remain controlled by the Supabase Authentication settings; publishing the page does not enable them. Keep sign-ups disabled for a private pilot and add/invite Hosts in the dashboard. Before enabling public sign-ups, enable email confirmations, configure an appropriate production email service and authentication rate limits, and add server-side per-account AI usage limits. Every adventure can incur OpenAI charges, and the current application has no per-account AI spending limit. Set provider spending alerts or limits where available, and review abuse protection, privacy, children's data handling and applicable legal obligations before launch.
5. Serve this folder from a static web host using HTTPS, or from `localhost` for local testing. Secure browser cryptography is required; opening the HTML files directly with `file://` or using ordinary HTTP on another device is not supported. Set Supabase Auth's Site URL and allow the deployed `/host.html` URL as an authentication redirect. Sign-up confirmation links return to that page; users then sign in if they do not already have a session.
6. Open `/host.html` and sign in as the Host. Follow the numbered setup: choose the audience, difficulty and language; add and confirm the players; describe the story; choose its length, challenge settings and ending; then select **Create adventure**. Choose Children if anyone is under 16. When players create their own characters, enter a name for each invitation; otherwise enter names and illustration appearances. For groups, each player gets a separate private code and link to the same adventure and a randomized turn. Groups are limited to 2–10 players. Player and character names, character strengths and items, illustration choices, story audience, and story details are sent to OpenAI; avoid sensitive information and keep codes and links private.

New Hosts must enter a date of birth and be 18 or older. Apply [`supabase/signup-age.sql`](supabase/signup-age.sql) to check the submitted date on the server and store it in `public.host_profiles` (readable only by that user). Age is self-declared, not independently verified. Without the script the age check is only in the browser. After valid signup details are submitted, a floating dialog loads the full Terms of Use and Privacy Notice ([`terms.html`](terms.html)); I agree is enabled only after the matching version loads and the bottom is reached. Agreement continues account creation; I decline, Escape or closing the dialog clears the entered details and returns to sign in without creating an account. The same `signup-age.sql` stores the accepted version and time in `public.host_profiles` (`terms_version`, `terms_accepted_at`) and rejects sign-ups without it; reapply it on existing projects. The scroll gate is a browser interaction requirement, not proof of reading or a server-side scroll check. When changing the terms, update the version in the terms, versioned links and `TERMS_VERSION` in `js/host.js`. The terms are a plain-language draft: have them reviewed for your country before launch. New Hosts must provide a first name, last name and mobile number; these are stored in Supabase Auth user metadata, with `display_name` combining the names.

[`supabase/signup-phone.sql`](supabase/signup-phone.sql) copies signup numbers into the Auth **Phone** column. Apply [`supabase/require-signup-phone.sql`](supabase/require-signup-phone.sql) afterward to require a number for new accounts; do not reapply the older optional-phone script afterward. This migration affects new Auth accounts in the Personal project, not existing accounts, and must not be applied to the separate Education project. Numbers are normalized to digits with the country code (a leading `00` is removed); the existing Auth uniqueness constraint requires one account per number. Invalid or duplicate numbers fail, and no public phone-availability lookup is exposed. Publish the updated website files and Terms before applying the required-phone migration, so the form asks for a number before the server enforces it. This needs no Edge Function deployment. Numbers remain unverified: the migration does not set `phone_confirmed_at`, send SMS or change email confirmation. Never use these numbers as proof of identity or for security decisions.

The sign-up page uses the same neutral confirmation message for new email addresses and known duplicate-account responses. This does not control Supabase's direct authentication API; verify its deployed responses, email-confirmation settings and rate limits separately before public launch.

Home, Studio and player pages open [`how-to-play.html`](how-to-play.html) with
Story Master, Game Master, both Draw Master games and Chess Master instructions.
Each Studio selects its own mode while retaining shared getting-started, safety,
privacy and device guidance. Detailed Game and Colour by Numbers guides remain
linked from the shared guide. Help opens in a floating reference dialog so the
outer session stays connected. Guide links preserve the originating page and
embedded presentation; player sources hide Studio-entry links. The guide covers
signup consent and the difference between saving and ending each mode.
Sample screenshots have been removed. Publish the updated guide pages,
`guide.css`, `js/guide-mode.js` and `js/reference-page.js` together, and retain
`js/reference-viewer.js`. This content cleanup alone needs no backend changes;
the separate Draw and Guess deployment prerequisites still apply.

`index.html` chooses Personal or Educational Mode; `personal.html` is the Personal
homepage and `host.html` provides authenticated sign-in and mode selection.
`player.html` is the shared code-entry and Story Master player page; `story.html`
only preserves old links through a redirect. Game, Draw and Chess open their own
player screens after joining. Each player receives a private, one-use code.
**Share join page** shares the general entry page, not a player credential.
**New code** replaces that player's previous code. If redemption fails or the code
has expired or already been used, ask the host for a new one. **Continue last
adventure** works on the joining browser; clearing its storage removes that option.

The Personal homepage, Host sign-in and player code-entry screens share
`images/storybridge-landscape.jpg`. The experience chooser has its own background.
Publish the shared backdrop with `styles.css`, `personal.html`, `host.html` and
`player.html`; active Studios and adventures retain their own backgrounds.

The updated website no longer offers or opens private player links, including previously issued links. This is a website-only change: existing credentials are not revoked on the server and may still work through older cached pages or direct API access. Players using the updated pages must join with a code once before resuming on that browser. Each player permits one active browser profile at a time; tabs in the same profile share a connection. After two minutes without a connection heartbeat (for example, when the page is closed or backgrounded), another device can connect. The Host can also release a player's connection from Player check-in. The disconnected player can use **Try connecting again** after a connection becomes available. Browser storage must be enabled for reconnecting.

For code-only access, publish `index.html`, `host.html`, `game-host.html`, `story.html`, `game-player.html`, `how-to-play.html`, `terms.html`, `js/common.js`, `js/landing.js`, `js/host.js`, `js/game-host.js`, `js/story.js` and `js/game-player.js` together. This website-only change needs no new SQL or Edge Function deployment; existing Game Master deployment prerequisites still apply.

With character creation enabled, invitations are created before the opening story. Each player submits a character name, illustration appearance, strength and special item on their own Player page; saved characters appear in the Studio, where the Host can also fill in a missing character. Once everyone has saved, the open Studio automatically starts generating the opening story and illustration; no approval is needed. The timer cannot start before generation finishes. Character details are sent to OpenAI for story and illustration generation; do not enter sensitive information. Players can edit their details until generation starts. If generation fails, the Studio attempts to reopen character editing and offers a retry. If the save outcome cannot be checked, check the adventure before retrying; an illustration may remain in Storage. Keep the Studio open and signed in during play; browser throttling may delay automatic generation while it is in the background. After a refresh, sign in if needed and reopen the adventure under **Your active adventures**. New codes depend on saved credentials in the browser that created the adventure; clearing storage can remove them. Reapply `supabase/characters.sql` before publishing these pages to prevent concurrent generation attempts.

Codes and player credentials are bearer credentials: anyone who has one can claim an available connection. The lock does not verify a person's identity or prevent copying browser data, so keep them private. Join codes are stored as hashes; the player token is encrypted using the code before it is sent to Supabase. Redemption is limited to 60 attempts per minute across the project, so heavy use or abuse may temporarily delay everyone joining. The lock does not revoke images already downloaded or shared separately.

## Session pacing

From the second chapter, **Story so far** shows and reads an AI recap of published scenes and confirmed choices. A separate recap request is made for each later chapter using only published scenes and recorded choices, not the private plan, mystery case, discussion notes or unrevealed chapters. The recap and any English translation are included in chapter quality and safety checks; Mystery drafts also show them to the Host for review before publication. AI can still omit or invent details, so players and the Host should check the recap. The request adds time and AI charges and can fail: the chapter will not advance, and the Host must resume a paused standard timer before retrying. Older chapters without a recap show earlier scene excerpts and available recorded choices until a new chapter is generated. Non-English recaps include an English translation; read-aloud uses the story language.

For a new Story adventure, choose 1–20 chapters. The Studio suggests a count closest to the chosen target using the selected challenge and dice counts, and explains when the 20-chapter maximum limits the suggestion. Challenges and dice must fit within that maximum. The default target is 30 minutes and the default extra allowance is 2 minutes per chapter for reading, discussion and AI waits; this is an adjustable planning assumption, not a measured duration. Apply the suggestion explicitly or choose the chapter count yourself. With no challenges, the default seven chapters estimate 28 minutes: a 14-minute timed budget, including up to two minutes for the ending, plus a 14-minute allowance. Challenge chapters add one minute to that budget; dice chapters do not add time but must fit between the opening and ending. Times can vary substantially, and early unlocks or finishing can shorten the session. This is not a cutoff or a promise to finish on target. Existing adventures above 20 chapters can continue, and applying changes keeps their original chapter count, regardless of the new-adventure suggestion.

To enforce the new-adventure limit on the server, apply [`supabase/story-chapter-limit.sql`](supabase/story-chapter-limit.sql) after the existing Story schema and upgrades, then publish `host.html`, `js/host.js` and the updated guide and guide links. The migration permits existing above-limit counts to remain unchanged; it rejects new above-limit adventures and changes to a different above-limit count. Complete the other pending prerequisites before publication. No migration or deployment is performed automatically.

In the final chapter, each player can choose **Finish adventure**. A solo adventure ends immediately; a group waits until every player has confirmed, then ends and returns everyone to the code page. If the timer reaches zero during the final chapter, it stops while players finish. If it runs out before the final chapter, the adventure ends as before and players can return to the code page. **New session** ends the current adventure early if needed, releases its player connections and prepares the Studio for another adventure. Connected player pages return to the code page when they next refresh; offline or backgrounded pages do so when they reconnect or become active. Updating the story resets finish confirmations.

The Host can optionally select a personalised final chapter. The AI is asked to give each protagonist a positive moment and reflect the recorded choices and solved challenges, without inventing contributions. This is guidance, not a guarantee of the generated result. Recorded choice turns and solved challenge text are sent to OpenAI when generating this ending; older adventures may have less detailed history. **Apply changes & restart story** asks for confirmation, then restarts the adventure and clears its progress and notes.

Each story moment starts with an age-appropriate question for the group to discuss. When the discussion is complete, the Host selects **Continue to challenge** or **Continue to choices** in the Live Player View. If there is a challenge, it appears first; after it is solved or skipped, the choices appear once it is solved and the moment timer (3 minutes with a challenge, 2 without, starting when the discussion is finished) has ended. The timer keeps running while the challenge is solved. The final chapter has no choice: its discussion must be completed before players can finish. In group adventures, players mark themselves ready on their player pages; the Host sees connection/readiness and starts the shared timer once everyone is ready, or may start early. Only the player whose turn is active can submit a choice; everyone sees the same story and turn status. Each player gets one turn before the order is randomized again. Pausing stops the timer. After discussion, a one-time Host override can unlock the current choice early; after it is selected, the clock is aligned to that moment's unlock point. Choosing **New session** ends the current adventure on every player's page.

The Host can optionally enter discussion notes in the Player View for the current chapter. Notes save automatically and are visible to every player with a private adventure link. Wait for save confirmation before a player chooses: saved notes from the current and earlier chapters are sent to OpenAI as context for the next chapter. Notes saved after generation starts can only influence later chapters; final-chapter notes cannot change an ending already generated. Avoid sensitive information. **Apply changes & restart story** restarts the story and clears its notes.

While an adventure is active, the Story Master can write one private idea for the next chapter, or request and edit an AI twist suggestion. Save the idea before a player chooses; unsaved drafts and suggestions are not sent. The saved idea survives a Host page reload, replaces any previously saved twist, and is sent to OpenAI as creative context for the next chapter. It is checked for safety when that chapter is generated. Players cannot see it beforehand, but it may appear in the story; AI may overlook it and is told to respect player choices, safety and Mystery constraints, but checks can miss mistakes. Generating suggestions incurs AI charges. Clear the saved idea to remove it. A saved idea cannot be changed while the next chapter is being generated or a Mystery draft is awaiting review. If the save cannot be confirmed, check the saved idea before choosing; another player can still choose on their own device, so coordinate before unlocking choices. Ending or restarting the adventure clears pending guidance. Avoid sensitive information.

For next-chapter guidance, apply [`supabase/story-instructions.sql`](supabase/story-instructions.sql) after `story-twists.sql`, `story-generation-status.sql`, `story-mystery-review.sql` and `story-standard-generation-hold.sql`, then deploy the matching `story-ai` function and updated Host and guide files. Reapply `story-instructions.sql` if `story-twists.sql` is run again, because the older script replaces the guidance-saving function. These files also contain other pending changes; complete their prerequisites before publication. No migration or deployment is performed automatically.

The Host can choose how many chapters have challenges, from zero to one fewer than the number of chapters, and select built-in, AI-generated, or mixed puzzles. Mixed mode selects a source randomly for each challenge, so a short adventure may not contain both. Challenges are placed randomly as the adventure progresses; the ending has no challenge. After discussion, the current player's multiple-choice challenge must be solved before the story choice becomes available. Incorrect answers can be retried. The moment timer keeps running during the challenge; choices unlock when the challenge is solved or skipped and the timer has ended; the Host's early unlock skips the timer wait, not the challenge. Time spent solving beyond the moment timer can extend the session beyond the estimate. Updating the story resets progress and randomly places new challenges. Existing adventures retain built-in puzzles by default.

Teamwork number challenges have been retired. Apply [`supabase/retire-teamwork-challenges.sql`](supabase/retire-teamwork-challenges.sql) before publishing the updated Story pages. Existing unsolved teamwork puzzles are replaced with a built-in equation; existing adventure progress is preserved. AI-generated challenges and Mystery's private clues are unchanged.

Built-in challenges use preset riddles, number patterns, and equations, plus word scrambles, set separately from multiple-choice challenges (the two counts add up to the chapters with a challenge, which must be fewer than the chapter count): a word from the current chapter's story text is jumbled and players pick the correct word from three story words (apply the current `supabase/ai.sql`). A scramble appears only when the chapter text has enough suitable words. AI challenges are generated from the current story concept and scene for the selected audience; those details are sent to OpenAI and AI usage charges apply. AI can produce unclear or incorrect puzzles, so the Host can use **Generate AI replacement** or **Skip challenge** in the Player View. Failed generation is shown explicitly and can be retried using a replacement or skipped. The Studio or the active player's page can start generation; a server-side lease prevents simultaneous requests from generating multiple puzzles. Answers are stored and checked on the server and are not included in the player page.

**Dice-roll chapters.** The Host can set a number of dice-roll chapters (up to two fewer than the chapter count; never the opening or the finale). They are placed randomly. Instead of two choices, the AI writes six distinct outcomes, one per die face. The active player presses **Roll the dice**, the server picks a face at random (equal odds), and that outcome becomes the choice. Once choices unlock, the signed-in Host can choose on behalf of the active player, roll randomly, or pick a face to override the roll from the Live Player View, including after reopening the session. Discussion, challenge, timer, and turn rules still apply. Updating the story re-places the dice chapters.

For Host choices on behalf of players, apply [`supabase/story-host-choice-upgrade.sql`](supabase/story-host-choice-upgrade.sql) after the Story lifecycle and presence upgrades, deploy `story-ai`, and publish `host.html`, `js/host.js` and `how-to-play.html`. Reload open Host pages. The migration preserves the existing player-choice RPC and restricts Host commits to the service role; the Edge Function checks ownership and the database rechecks the active player and gates.

Story AI logs now include per-request provider response timings and HTTP status, without prompts, player names or credentials. They distinguish story generation, challenge generation, translation, moderation and illustration requests. These timings are diagnostic, not an end-to-end speed guarantee; illustration generation still waits for the matching story and safety checks.
Keep the Studio open during play: refreshing it currently loses the studio's in-memory active session, player credentials and ability to create replacement codes, including access to the challenge recovery controls.

After an adventure is created, the Studio settings collapse and the active adventure and live Player View appear. Reopen the settings to edit them; the Player View continues to show the saved adventure until **Apply changes & restart story** applies the changes and restarts it. Private Mystery information is not shown in the shared view.

If an illustration cannot be loaded, the host and player pages retry the saved image a few times, then offer **Retry picture**. This only reloads the existing image; it does not request another OpenAI illustration. Returning to the Studio tab also refreshes the adventure view. Publish `host.html`, `story.html`, `styles.css`, `js/common.js` and `js/host.js` together for these changes.

For the automatic return to player codes, apply the current `supabase/ai.sql` to existing projects and publish the updated website. Reload any already-open Player and Studio pages after updating.

**Clean-up.** Apply [`supabase/cleanup-sessions.sql`](supabase/cleanup-sessions.sql) after the other SQL files. Ending an adventure clears its story, choices, challenge, notes and join codes and queues illustrations for deletion. The Studio processes its owner's queue when opened. To run clean-up without a Host online, also configure **Scheduled retention** below. Until it is configured, or if it fails, images and ended participant records can remain longer. Deletions cannot be undone.

### Scheduled retention

Back up the database and compare the deployed `story-ai` function with this local version before deploying: deploying replaces the function for existing Story mode too. Schedule maintenance when no one is playing. The legacy `cleanup-sessions.sql` ends idle adventures when applied; finish the upgrade order with `session-lifecycle-upgrade.sql`, which changes the safeguard to two hours of meaningful inactivity and resets existing active sessions' activity windows.

1. Apply `supabase/cleanup-sessions.sql`, then [`supabase/scheduled-cleanup.sql`](supabase/scheduled-cleanup.sql). Deploy the matching `story-ai` function. Do not run these commands against a project without first checking its identity.
2. In the project's database, enable `pg_cron`, `pg_net`, Vault and `pgcrypto`. Create a dedicated 256-bit secret in Vault once, using `select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'storybridge_cleanup_secret');`. Do not create a duplicate if the named secret already exists.
3. Retrieve that Vault secret privately using `select decrypted_secret from vault.decrypted_secrets where name = 'storybridge_cleanup_secret';` and set the identical value as the Edge Function secret `SCHEDULED_CLEANUP_SECRET`. Never put it in website code, source control or chat. Restrict database access: `pg_net` temporarily stores the request headers, including this dedicated secret, in its request queue. Anyone who can read the queue could trigger cleanup; do not use a Supabase service-role key as this secret.
4. Create the following job in the SQL Editor, replacing the project URL and publishable/anon key with those from the project's API settings. The key is public; the cleanup secret stays in Vault.

   ```sql
   select cron.schedule('storybridge-retention', '*/10 * * * *', $job$
     select net.http_post(
       url := 'https://YOUR-PROJECT.supabase.co/functions/v1/story-ai',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'apikey', 'YOUR-PUBLISHABLE-OR-ANON-KEY',
         'x-storybridge-cleanup-secret', (select decrypted_secret from vault.decrypted_secrets
                                          where name = 'storybridge_cleanup_secret')
       ),
       body := jsonb_build_object('action', 'scheduled_cleanup')
     );
   $job$);
   ```

5. Test using a disposable adventure and verify that ended rows and their queued images are actually removed. With the lifecycle upgrade, the job ends stories after two hours of inactivity, deletes ended rows after an hour, and processes up to 20 queued adventures per run. Check Edge Function logs, `cron.job_run_details` and `net._http_response`: a successful cron run only means the HTTP request was queued, not that cleanup succeeded. Monitor failures and queue growth; failed deletions remain queued for retry. Provider backups, cached content, moderation incidents and notification emails can persist separately.

Do not use `scripts/purge-story-images.ps1 -Delete` for routine clean-up: it deletes illustrations for all adventures, including active ones.

For story difficulty and staged discussion, apply the current `supabase/ai.sql`, then reapply `supabase/finish-adventure.sql` and `supabase/teamwork-challenges.sql` when no adventure is active, followed by `supabase/retire-teamwork-challenges.sql`. Deploy the updated `story-ai` Edge Function and publish the matching host, player and shared scripts and pages together. Reload open pages before starting a new adventure. Existing adventures default to Medium; updating an adventure's difficulty restarts its story. Difficulty is guidance rather than a guarantee of age suitability, especially for AI-generated content.

For the shared next-chapter indicator, back up and compare the deployed `story-ai` function first, pause active adventures, then apply [`supabase/story-generation-status.sql`](supabase/story-generation-status.sql) after the existing Story upgrades. Deploy the matching `story-ai` function with its existing configuration, and publish `host.html`, `story.html`, `styles.css`, `js/common.js`, `js/host.js` and `js/story.js` together. Reload open pages. Players and the Live Player View normally learn of generation on their next three-second refresh; a status left behind by a server interruption expires after five minutes. Test with separate disposable host and player connections before production use.

## Set up AI generation

1. Create an OpenAI API key in your OpenAI account and make sure API billing is enabled. Story audience, concepts, player names, private plans, illustration choices, discussion notes, scenes, activities, choices, and illustration prompts are sent to OpenAI; avoid entering sensitive information. Children mode is age-appropriate; Adults mode supports richer narrative complexity without explicit or graphic content. For new standard adventures, the Host generates the first chapter and its illustration after approving a private plan; each later choice generates one chapter and illustration. Image generation adds usage charges, so check current image-model pricing, monitor usage, and configure any available spending limits.
2. In the Supabase Dashboard, open **Edge Functions → Secrets** and add `OPENAI_API_KEY`. Optionally add `OPENAI_MODEL` (defaults to `gpt-4o-mini`) and `OPENAI_IMAGE_MODEL` (defaults to `gpt-image-2.5-flare`). Never put these values in `js/config.js`, the website, or a chat message.

**Safety review.** Apply [`supabase/moderation.sql`](supabase/moderation.sql) and redeploy `story-ai`. The Host's story concept, player names and twists, and every generated chapter, are checked with OpenAI moderation. If a check is unavailable, invalid, or the content exceeds its 8,000-character screening limit, the request stops rather than using unchecked content; retry when the service is available. These failures do not count as moderation strikes. Flagged content is not used, is kept in `moderation_incidents` (it is not erased when the adventure ends), shows a warning in the Studio, and is emailed to the support address. Add the secret `RESEND_API_KEY` (from resend.com), and optionally `SUPPORT_EMAIL` (defaults to `admin.storybridge@gmail.com`) and `RESEND_FROM` (defaults to Resend's test sender, which can only deliver to your own Resend account email until you verify a domain). Three flagged Host inputs suspend the account automatically. To ban manually run `select public.ban_host_by_email('host@example.com', 'reason');` in the SQL Editor, and to unban delete the row from `public.host_bans`.
3. The current [`supabase/ai.sql`](supabase/ai.sql) configures the `story-art` bucket as private. For an existing installation, first back up and compare the deployed `story-ai` function, deploy the matching function, and publish the matching website before making the bucket private; old pages cannot load private images. When no adventure is active, apply the current SQL (or update the existing bucket's public setting to false). Check existing Storage policies do not grant anonymous or unrelated authenticated users access to `story-art`; making the bucket private does not remove permissive policies. Verify the host and connected player can view an image, another account cannot, and its former public URL is denied. Previously downloaded or cached images may remain accessible outside the app. Apply [`supabase/narration-limits.sql`](supabase/narration-limits.sql) for the cloud narration limit. GPT Image access may require OpenAI organization verification.

4. Install the Supabase CLI. On Windows, first install [Scoop](https://scoop.sh) if needed, then run:

   ```powershell
   scoop bucket add supabase https://github.com/supabase/scoop-bucket.git
   scoop install supabase
   ```

   Then open a terminal in this project folder and connect/deploy:

   ```powershell
   supabase login
   supabase link --project-ref <your-project-ref>
   supabase functions deploy story-ai
   ```

   [`supabase/config.toml`](supabase/config.toml) disables the platform JWT check because players use private credentials instead of accounts. The function verifies Host sign-in for story creation and accepts either the owning Host or the active player's authenticated private connection for challenge generation. Chapter updates likewise require the owning Host or a valid player connection. Supabase supplies its service-role key to the function; it is not exposed to the site.
5. In a new standard adventure, **Create adventure** and **Apply changes & restart story** prepare the adventure for a new plan rather than generating the opening immediately. If players create characters, everyone saves their character before the Host plans the story. The Host generates, optionally edits or regenerates, saves and approves the plan, then creates the opening and its illustration. Mystery adventures use their separate case-review process; existing unplanned standard adventures retain their earlier workflow. When the player whose turn it is, or the Host preview, chooses an option, the function creates the next chapter from the story so far and selected choice, with a matching audience-specific illustration. Replaced chapter images are removed from Storage. Cloud narration uses the Realtime API with the existing `OPENAI_API_KEY`; it is used only when the device has no voice matching the selected story language. If narration fails, check the Edge Function logs for the OpenAI error code and request ID. The narration request includes the text being spoken.
   Existing adventures need **Apply changes & restart story** once to regenerate the opening chapter for the chapter-by-chapter format.

For the cloud narration connection update, redeploy `story-ai`, publish `story.html` and `js/story.js`, and reload the Player page. No new SQL migration is required if `narration-limits.sql` is already installed. An iPad and live connected adventure are needed to verify playback.
For the Realtime session parameter correction, redeploy `story-ai`; no website or SQL update is required for this correction.
For the cloud playback completion update, publish `story.html` and `js/story.js`, then reload the Player page. It waits for the provider's audio buffer to drain before ending; an iPad and live connected adventure are still needed to verify playback.

Temporary OpenAI errors may be retried once, and malformed chapter responses may be regenerated once. Retries can increase wait times and AI charges. Image requests with an uncertain network outcome are not repeated automatically. If a chapter save cannot be confirmed, the page checks the latest adventure before offering another attempt; an unused illustration may remain in Storage when its save outcome is uncertain. Check the Edge Function logs for the failing stage and error details if problems continue.

For later chapters, the first eligible published AI-generated story illustration is sent to OpenAI's image-edit API as a visual reference for the fictional characters and style. The AI is asked to create the new scene rather than repeat the old setting, but consistent appearance and scene accuracy are not guaranteed. The reference stays in the existing private story-art storage; no extra copy or player photo is stored. Mystery drafts are never used before approval. A safety fallback without characters is not eligible. Older chapters lack the eligibility marker, so an existing adventure starts using a reference only after it publishes a new eligible illustration. If the reference cannot be loaded or the configured image model does not support image edits, chapter creation stops with an error; the system does not silently omit the reference. Image inputs can increase charges and latency. Review pictures before sharing, and test the selected model with fictional data.

The illustration-reference change itself needs no new SQL. Deploy the matching `story-ai`, updated Host and guide files, updated Terms and their versioned links together, after completing the other pending Story migrations. Hosts previously accepted an older Terms version; this update does not record their acceptance of the new version. Review the disclosure and any notice or consent requirements before rollout.

If an illustration is rejected by the image service's safety check, the function checks the story context and asks AI for a different scene-related setting and harmless objects, without depicting characters. The context and proposed description are checked for safety, and the replacement image request is also subject to the image service's filter. A suitable replacement isn't guaranteed, and additional text and image generation can incur charges. If the fallback cannot be created for a next chapter, the chapter does not advance and the shared timer is paused. Resume it to try another choice, or change the story concept using **Apply changes & restart story**, which restarts the adventure. If the timer pause cannot be confirmed, check the timer and pause it manually if needed. Reapply the current `supabase/ai.sql` and deploy the Edge Function to enable this behavior.

The local website can call the deployed Supabase Edge Function, so you can keep testing the site locally. The current local server is bound to `127.0.0.1`; an iPad cannot reach it until the site is served from a network-accessible address or hosted.

## Run locally

Use the VS Code Live Server extension or another static HTTP server, then open its `/host.html` address after configuring Supabase. Do not open the files directly with `file://`, and do not expose a server-side service key in the browser.

Run the focused tests with Node.js 22.13 or later: `node --test tests\ai-reliability.test.cjs tests\challenge-gating.test.cjs tests\join-code.test.cjs tests\personalized-ending.test.cjs tests\session-end.test.cjs`.

## Game Master

After signing in, a Host can choose Story Master or Game Master. In Game Master, enter a story idea; choose the audience, challenge difficulty and a 100, 150 or 200-stone board; and add 2–10 distinct player nicknames and tokens before creating the game. The optional time planner suggests the closest available board based on player count, a target time and an adjustable seconds-per-turn assumption. Its rough estimate assumes each player moves an average of 3.5 stones per turn; actual dice, shortcuts, cards, challenges, discussion and the first player finishing can substantially change the duration. Preparation time is excluded. It is not a timer or guarantee, and shorter targets may not fit the smallest board. Applying the suggestion does not change card or challenge counts. Choose at least six event-card stones and six challenge stones. The suggested count for each type is 10% of the board. Children's difficulty guidance matches Story Master: Easy ages 5–9, Medium ages 10–12 and Hard ages 13–15; these are guides, not limits. Audience and difficulty are saved when the game is created. OpenAI prepares a matching map, stepping-stone artwork and themed scenes for server-checked puzzles, while event cards describe story-themed encounters. AI can make mistakes or produce unsuitable content despite automated safety checks; supervise play and check content as it appears. Player nicknames and tokens are not sent for generation; do not put names or sensitive details in the idea. Preparation requests up to two images and may retry text generation once if the response is invalid. If an image fails, preparation fails and previously requested images may still be charged. The host can preview and regenerate only the map before starting, without replacing cards, tokens or stone artwork. Each preparation or map regeneration counts towards six attempts per account per fixed one-hour window and may incur charges even if it fails. Preparation is currently in English and requires a text model supporting strict structured outputs.

New games prepare 16 challenges: six maths, five logic and five pattern puzzles. The server builds questions, distinct answers and checked solutions; AI supplies matching story-flavour scenes, not solutions. Examples include supply sharing, change, order deduction, route distances, balance ratios, missing numbers and alternating sequences. Numbers and reasoning follow the audience and Easy/Medium/Hard setting. Challenges are drawn randomly across all players without repeating until the deck is exhausted; a new cycle avoids immediately repeating the last challenge when possible. Existing games keep their saved cards. Supervise play because AI-generated flavour can still be unsuitable or confusing.

Each Host account can have one current Game Master game plus saved and closed games. Save and Close or end the current game before creating another. An unstarted game cannot be saved and must be ended. Saved games are kept, and a failed preparation cannot replace the earlier game.

New preparations send the idea and generated cards to a separate AI quality review for relevance, scene/puzzle consistency and event outcomes. A rejected draft is regenerated once; repeated rejection or an invalid review stops preparation before artwork is requested. The review adds time and AI charges and can miss mistakes or reject usable content. The Host can privately preview cards and checked answers before play; this contains spoilers. To discard unsuitable cards, end the unstarted game and create another, which may incur further charges.

Incorrect challenge and shortcut answers receive encouraging feedback and reveal the correct answer. The existing one-attempt rules and points remain unchanged; an unsuccessful shortcut follows the alternative route.

Automatic Host sign-out is delayed while a connected Game player has interacted within the last 15 minutes. A connection alone is not activity; a disconnected or inactive player does not defer sign-out. If activity cannot be checked, sign-out is not completed. Manual sign-out still ends unsaved games.

For these protections, apply [`supabase/game-preservation.sql`](supabase/game-preservation.sql) after the session lifecycle, Story presence, Game and host sign-out upgrades, then deploy the updated `game-ai` Edge Function and publish the updated studios, scripts, Terms and guides together. Reload open studios. Older creation functions are also protected; reapply this migration if an earlier lifecycle or Game creation upgrade is run later.

When the Host starts a game, the studio attempts to create each player's private one-use code automatically; share it with that player. Unused codes follow the active game's inactivity window and close when it finishes, is ended or is saved and closed. The creating or reactivating browser retains and redisplays codes when the studio is reopened. Displaying a code does not make it reusable or renew activity; use **New code** when needed, which replaces that player's previous code. The host may mark Player 1 as the host in setup, share the other codes, then select **Play as** to open the shared code-entry page; Player 1's code is prefilled when available. After joining, the host can return to the studio and **Play as** opens that game directly in the same browser. If the saved player connection is missing or belongs to someone else, use a player code again. Credentials are kept in the creating or reactivating browser, and Save and Close also preserves the host-player selection on the server.

The shared player code-entry page accepts Story and Game codes and opens the correct view; ambiguous codes are not consumed. Players roll in turn; pieces move stone by stone and the map follows. On new boards 🃏 stones trigger events and ! stones trigger challenges; older boards retain mixed 🃏 stones. Cards and challenges appear for all players and the Host, but only the active player can answer; an unanswered challenge can be reopened after closing it. Players must roll exactly to reach the finish; cards or a two-stone boost can carry them to the finish. Correct answers award 2 points, a two-stone boost costs 6 points, and point cards add or remove 2 (never below zero). The Host can skip a turn, release a connection, or end a game directly from the games list, including if preparation failed. Older unprepared games do not have saved audience or difficulty; choose them in the form before preparing those games. There is no enforced game duration.

For new games, the Host assigns each player a different reusable token before generating the board. Children and adults each have their own fixed set of ten symbols; choosing a token already in use swaps the assignments. Assignments are saved with the game and do not change after creation. Existing games retain their original icons or generated character pictures. The Studio's Player check-in shows connection status based on the two-minute connection lease, not an instantaneous presence guarantee. Live activity is kept in the current Studio view, updates by polling, can miss events between polls and is cleared on reload. The map opens in overview and follows the latest move; use **Show whole map** or **Focus latest move** to change the view. All player pages show the rolling player's name and server dice result before movement; the latest roll survives subsequent card reveals. Previously missed rolls are not replayed on initial connection.

The player board and scoreboard adapt to the screen. The scoreboard shows ten slots, with unused player slots greyed out and the current player's turn highlighted. The map fills the available board area when focused; overview fits the whole map. Card and challenge details appear in floating dialogs; the player screen does not show a separate latest-update disclosure. On small screens the board and controls become smaller and the slots wrap into two rows; when needed, the controls panel can be scrolled.

Before their first move, players' pieces appear in a row at the top-left of the map.

Card symbols sit above or below their stones, avoiding nearby markers and tokens; challenge exclamation marks stay on their stones. The Stepping Stones legend uses the same deck artwork. Landing on an event-card stone flashes the deck and displays a **Pick up a Card** cloud. Drawing applies the effect once but retains the active player's turn until its owner selects **Close**, which completes the card and closes it for everyone. Other players cannot dismiss it, including with Escape. There is no separate completion or View card button, and cards cannot be reopened. A winning card's owner closes it without submitting another turn action. Anyone can Close/Reopen an unanswered shared challenge without answering it; visibility updates arrive with the next snapshot. Stale dialog keys cannot hide later events. In the host preview, **Back to studio** dismisses only the local card preview so the Host can use Skip/End controls without completing someone else's card.

New Game Master games receive a shuffled full `turnOrder` at creation, for example `[2,0,3,1]`. Slots, player numbers, characters and credentials are not reordered: Player 1 may take the fourth turn. Start, every turn-ending action and Host Skip follow the same repeating order. Save and Close and Reactivate preserve it. Existing games without this field retain their previous random-first/sequential-cycle behaviour; active and saved games are not reshuffled.

New games have 16 challenges plus six events: move forward/back, gain/lose two points, and two distinct random numbered destinations within the verified board, excluding the finish. Destination cards can travel either direction; their targets and text agree. Existing decks are unchanged. Card effects do not chain-draw at the destination. The turn engine accepts bounded relative moves up to eight stones and validated direct destinations; direct journeys animate as one hop rather than walking every intervening stone.

The code screen's **View Children and Adult characters** dialog lists both fixed token sets in two columns. The Host's audience selection determines which set is used. It is a catalogue, not a lobby or reservation system: players tell the Host their choice, the studio assigns unique tokens, and duplicate token indexes are rejected server-side before game replacement. Stable character colours appear on tokens and occupied stones; a conic-gradient border displays every occupant's colour on shared stones. Names remain available for accessibility.

The catalogue shows Children ages 5–15 and Adults ages 16+ beneath their respective lists. Board tokens use compact, collision-checked resting positions in a connected region of clear space, accounting for all stone outlines and coloured borders. Dice and relative-card movement visit successive stone-side waypoints; destination cards take a direct clear-space route. A compositor animation floats the token continuously, while the camera follows it. Completion notices and turn controls wait until travel finishes, queued snapshots are retained, and reset cancels both token and camera tracking. Reduced motion shows the final position immediately. Each new turn gets a two-second central **Name's Turn** announcement on all player boards, deduplicated across polls and queued behind correct-answer celebrations; winning clears any pending turn announcement.

The earlier floating-token/turn-announcement/age-guide changes were frontend-only. The current owner-only card Close/full-turn-order release also requires the SQL and Game AI update below. Publish `game-player.html`, `game-host.html`, `story.html`, `game-player.css`, `js/game-board.js`, `js/game-effects.js`, `js/game-player.js`, `js/game-host.js`, `game-player-help.html` and `how-to-play.html` together, then reload open boards and studios.

The map's card symbols and the card-deck button share the purple-and-gold artwork in `images/game-card-deck.svg`; include that asset when publishing the updated pages, shared board script and player stylesheet.

The controls column stretches to the map's full height, spacing the buttons evenly. Player squares omit the "(you)" suffix and highlight the local player's name in green. **Advance 2 Spaces** opens a Yes/No confirmation before spending 6 points, once per turn. It remains available before rolling. After a roll and any card/challenge resolve, an unused affordable advance puts the game in the `offer` phase: the cloud asks whether to advance, and **End turn** declines without spending points. No other player can roll until the decision is committed. An advance retains its existing movement-only behaviour, without drawing another card or challenge. Save and Close preserves the offer. A changed revision closes a stale confirmation. The local player's header box fills the space beside Stepping Stones, showing the token and name on the left and **Points:** on the right. Scores use at least two equal-width digits and are not truncated.

The player page offers opt-in sound effects and narration. Sound uses quiet Web Audio chimes and starts only after a tap. Narration uses an available English device voice, not cloud speech or an additional AI request; playback errors are reported without blocking play. Shared card/challenge dialogs are read when narration is enabled. Closing a shared dialog stops speech on observing devices. Correct answers and winning get large central celebrations with radial fireworks; wrong answers get a gentle top-of-screen notification. `lastAnswer` preserves a numbered public result so polling can report it even after a turn/advance transition without exposing answer keys. Notifications are deduplicated. A winning card celebrates after its shared dialog closes. The winner celebration leads to the player game-over dialog; the studio opens its own owner-only End game dialog. Player return clears finished local credentials, and a playing host can return directly to the active studio. Reduced-motion settings retain messages but suppress fireworks.

Atmosphere is always on and follows the saved map palette: fireflies, bubbles, starlight, sunset petals or royal sparkles. Decorative layers do not intercept touches or change the map camera, scores or rules. Sound and narration use accessible icon-only buttons, grey when off and glowing green when enabled. Both reset on page reload.

When a turn ends (including completed cards, declined/used advances or Host skips), the server pauses new actions for three seconds. Each player's controls also wait three seconds after their current map playback finishes; polling does not restart the countdown. Accepted actions update immediately without waiting for a follow-up snapshot. This pause is not an acknowledgement from every device; disconnected players may miss updates.

For this turn-flow update, apply [`supabase/game-turn-flow-upgrade.sql`](supabase/game-turn-flow-upgrade.sql) **after** `session-lifecycle-upgrade.sql`, then deploy `game-ai` (including its rules, handler, generation and puzzle modules). Publish `game-host.html`, `game-player.html`, `game-player-help.html`, `how-to-play.html`, `game-player.css`, `js/game-host.js`, `js/game-player.js`, `js/game-board.js` and the existing `images/game-card-deck.svg` together. Reload all open player and studio pages before resuming: older clients cannot handle card completion or the `offer` phase. First-player randomization applies only when starting an unstarted game, not during saves or reactivation. Existing saved adventures and cards are preserved. Do not reapply older Game start, skip or lifecycle migrations after this one.

For the shared-dialog/feedback release, apply [`supabase/game-feedback-upgrade.sql`](supabase/game-feedback-upgrade.sql) **after** the turn-flow upgrade, then redeploy `game-ai`. Publish the files above plus `story.html`, `styles.css`, `js/game-effects.js` and `js/game-character-catalogue.js`, and reload all open pages. The migration adds shared visibility and verified generation-board RPCs and permits 22 generated cards, retaining owner, connection and lifecycle checks. No existing cards or adventures are rewritten.

For the current owner-only card Close/full-turn-order release, apply [`supabase/game-card-close-order-upgrade.sql`](supabase/game-card-close-order-upgrade.sql) **after** the feedback upgrade, then redeploy only `game-ai` and publish the website files listed above. Do not create games or resume play until all three parts are updated and every open player/studio page has reloaded. The migration preserves existing orders, progress, credentials and expiry; it only reopens previously dismissed unfinished cards so their owner can complete them. It adds a new-game shuffle trigger and aligns Start/Skip and card notice permissions. It is transactional and can be reapplied. Do not reapply earlier Game start/skip/notice migrations afterwards. No Story AI deployment or additional Story Master SQL change is required.

The How to Play button in each studio opens its mode-specific guide plus shared guidance. The home page, host sign-in screen, mode chooser and every player screen open the combined guide for all three modes. Choosing Story Master switches the host page's help to the story-specific guide; returning to mode selection or signing out restores the combined guide.

For the current long-board update, publish `index.html`, `host.html`, `story.html`, `terms.html`, `game-host.html`, `game-player.html`, `how-to-play.html`, `guide.css`, `game-host.css`, `game-player.css`, `js/host.js`, `js/game-host.js`, `js/game-player.js`, `js/game-board.js` and `js/guide-mode.js` together, after applying the SQL upgrade and deploying `game-ai` described below.

For the board movement and event dialogs, redeploy `game-ai` and republish the Game Master pages, `game-player.css`, `js/game-board.js`, `js/game-player.js`, `js/game-host.js` and `how-to-play.html`. No further SQL is needed beyond the long-board upgrade. Updates are polled; if several turns occur between updates or a device disconnects, earlier movements or pop-ups can be missed, although the board catches up to the latest state.

For reusable tokens, apply the fixed-token SQL upgrade described below, redeploy `game-ai`, and publish the updated website files together, including the Game Master pages, player help, scripts and styles, guide, terms and signup pages.

The earlier [`supabase/game-code-expiry-upgrade.sql`](supabase/game-code-expiry-upgrade.sql) remains a prerequisite. Apply the session lifecycle upgrade below last; it supersedes fixed code deadlines and the earlier 24-hour Game Master retention.

### Interactive Game Master adventures

Newly prepared games enable adventure rules version 1; legacy and already-saved games keep their existing rules. Preparation still generates 16 checked challenges and six instant-effect cards, with no extra image requests. Challenges now mix six maths, three logic, three pattern, two ordering and two memory puzzles. Memory uses an explicit Ready action, not a countdown. Sequence solutions are stripped from both Game AI responses and player SQL snapshots; only the preview before Ready and deliberate hints are exposed. Wrong answers explain the solution after resolution.

Moving turns have a 25% chance to collect a random Lucky Charm, Shield, Magic Compass or Puzzle Hint. Inventories hold at most three items; full inventories are not replaced or awarded another item. A horizontal icon tray stays at the map viewport's bottom left, independent of map zoom. Tapping an item shows its effect and a Yes/No confirmation; turn/revision changes or disconnection invalidate the confirmation. Close a challenge to access the Hint icon, then reopen it. Item pickups and uses are announced to all players and are deduplicated during polling. Players use at most one item per turn. Charms reroll the next die once (the second result stands); compasses move two stones before rolling; shields are activated before rolling/drawing and persist until blocking one backwards movement card. Hints remove an incorrect multiple-choice option or reveal a sequence's first symbol. No item bypasses pending cards or challenges. Main and branch stones retain their numbers and colours without connecting lines.

Two junctions on smaller boards or three on boards of 100 stones or more offer a safe main-board route or an adventure shortcut. New routes use `safeSteps: 0`: no separate safe stones or safe-route bonus. Adventure stones sit between rows and reconnect to the same visual column one row ahead, with one two-row shortcut where space allows. One-row shortcuts take two steps (A1), and two-row shortcuts take three (A1/A2). A checked puzzle at the game's selected difficulty unlocks the shortcut and awards the usual two answer points; an incorrect answer continues along the main board. This applies when the next shortcut is chosen, including in saved games; games without a saved difficulty retain Hard. Junction placement avoids special stones. Preparation asks the host to reduce special-stone counts if there is insufficient room, before making AI requests. Rolls stop at the first unvisited junction and preserve unused movement. Shortcut exits bypass intervening junctions but still resolve cards and challenges on the landing stone. Save/reactivate preserves inventories, shields, trails and pending choices; host Skip can resolve a waiting route without altering other players. Existing `safeSteps: 4` adventures retain their original same-row safe/adventure branches and safe-exit rewards.

For difficulty-matched shortcuts, deploy the updated `game-ai` function and publish the updated Game Player page, script and guides. Existing pending shortcut questions are unchanged; the setting applies the next time a shortcut is chosen.

For the long-board movement update, deploy the updated `game-ai` function and publish `game-player.html`, `game-host.html`, `game-player.css` and `js/game-board.js` together. Reload open Game Master pages. No SQL change is required. Long-board stones and characters are smaller to keep clear movement routes connected; advances made on a shortcut include its exit in movement playback. A post-roll points advance is intended to pass the turn after playback and the countdown; verify this with disposable players before release.

For stepped movement and adventure-trail playback, deploy `game-ai` and publish `game-player.html`, `game-host.html`, `story.html` and `js/game-board.js` together. The server records the shortcut steps for playback; reload open game pages after publishing. No SQL change is required. Reduced-motion settings still show the final position immediately.

Deployment order: apply `supabase/game-adventure-upgrade.sql` **after** `game-card-close-order-upgrade.sql`, deploy the matching `game-ai` function (including `adventure-mechanics.mjs`), then publish `js/game-board.js`, `js/game-player.js`, `js/game-host.js`, `js/game-effects.js`, `game-player.css`, `game-player.html`, `game-host.html`, `game-player-help.html` and the four `images/game-item-*.svg` icons together. Do not deploy only one layer: the new generation-layout RPC and sanitized sequence snapshots are required. The upgrade makes no changes to existing adventure progress. Use the existing PGlite test setup for `tests/session-lifecycle.test.cjs` and the focused adventure, generation and player tests.

### Device compatibility

All standalone website pages require a viewport with a **longer side of at least 600 CSS pixels and a shorter side of at least 280**. When the shorter side is **below 600**, phone-sized windows support portrait and landscape; at **600 or above**, tablet-sized/larger windows require landscape. Fold cover screens can use portrait, while tablet-sized unfolded screens must rotate. This is a viewport heuristic, not model detection or a whitelist; narrow desktop windows and split-screen layouts follow the same rules. Laptops, desktops, iPads and Android tablets remain recommended, with **1024 × 600 or larger** for comfortable studio editing and play. Physical display resolution, DPR and device model are not used to decide access. `language-device-help.html` lists the supplied portrait presets, excluding the Entry/mini column, including alternate density sizes and the incomplete Fold6 inner-screen estimate; they are not physical-device certification.

The shared `js/device-guard.js` and `device-guard.css` display a non-dismissible device/rotation screen, keep underlying controls inert and restore access without navigation when the layout becomes supported. Existing dialogs, form values and connections remain intact. The gate does not pause shared timers or change session expiry. Layout viewport measurements avoid mobile keyboard visual-viewport resizing. Internal reference iframes inherit the outer page's check rather than blocking on their smaller modal size. There is no unreliable browser orientation-lock/fullscreen request. Use updated browsers; viewport checks are not hardware certification.

Portrait phone player boards stack a map at least 240px tall above large turn controls and scores, with vertical page scrolling. Action clouds stay above their buttons rather than overflowing beside them. Short landscape player boards use a compact header, legend and scoreboard, with vertical page scrolling and a map at least 180px tall instead of squeezing it away. The controls remain touch-sized and all player scores remain available. Publish both shared device-guard files, `game-player.css` and all eleven root HTML pages together. This device-policy update needs no SQL or Edge Function deployment. See `language-device-help.html` for the player-facing device list and rotation guidance.

### Session lifecycles and saved games

- **Story Master:** expires after two hours without a real host/player interaction. Polling, player presence and local timer updates do not renew it. There is no Save and Close in Story Master.
- **Game Master:** expires after five hours without interaction. **Save and Close** is available after starting, including during a pending card or challenge. It preserves the board, cards, scores and current turn, removes the short turn cooldown, disconnects everyone and invalidates unused codes.
- **Draw Master:** expires after five hours without interaction. Save and Close keeps an unfinished drawing for eight days; reactivate it and create new player codes to continue.
- **Saved games:** remain inactive for eight days from Save and Close. **Reactivate** in **Your active and saved adventures** restores the same game without AI regeneration, starts a fresh five-hour window, rotates every player credential and creates new one-use codes. Save or end another active game first. Expired saves terminate through scheduled cleanup.
- **Codes:** follow authoritative session activity rather than a fixed 30-minute deadline. Redemption remains one-use. The studio displays the inactivity policy once above the code list; displaying a code does not renew activity.
- **Storage:** reactivation stores fresh player credentials in the reactivating browser before generating codes. If that write fails, the studio attempts to save and close the game again and reports the failure explicitly.

After all existing Story and Game schema upgrades, including `cleanup-sessions.sql` and `game-card-reveal-upgrade.sql`, apply [`supabase/session-lifecycle-upgrade.sql`](supabase/session-lifecycle-upgrade.sql), then [`supabase/story-host-presence-upgrade.sql`](supabase/story-host-presence-upgrade.sql), followed by the Draw preservation, picture-review and preparation-recovery upgrades. They are transactional and can be reapplied. Existing non-ended sessions receive fresh inactivity windows on the first lifecycle application. Still-valid existing codes are converted to session-linked lifetime; already expired codes are not revived, so choose **New code** for those. Do not reapply older Story or lifecycle migrations afterwards: they would replace the new safeguards.

**Story Host connection update:** the Host appears separately in player check-in and does not occupy a player slot. Presence is refreshed separately from actual interaction, so an open Studio alone cannot extend the two-hour Story lifetime. A disconnected Host still causes choices to lock after three minutes; player interaction does not impersonate Host presence. A started group with a connected player who has interacted in the last 15 minutes delays automatic Host sign-out and the older Host-away ending; idle or released connections do not. Browser suspension or network loss can interrupt presence, so reconnect and reopen the Studio if choices lock. Releasing the Host explicitly ends the adventure after confirmation.

For an existing deployment, back up and verify the database and compare its `get_child_adventure`, `parent_heartbeat` and `story_player_activity` definitions with this local schema before replacing them. Pause play, apply `story-host-presence-upgrade.sql` after the current lifecycle and Story upgrades, then apply the Draw preservation, picture-review and preparation-recovery upgrades, deploy `draw-ai`, and publish `host.html`, `game-host.html`, `draw-host.html`, `how-to-play.html`, `draw-player-help.html`, `js/common.js`, `js/host.js`, `js/game-host.js` and `js/draw-host.js` together. Reload open Host pages. All Host studios use the shared idle check, so the SQL must be applied before publishing the scripts. Test with disposable players on separate devices; local tests do not verify production or real browser network suspension.

Back up production and pause play before applying the SQL. Deploy the updated **`story-ai`** function with its existing configuration so service-role story generation and private artwork reads enforce inactivity. This lifecycle release does not change `game-ai`; do not redeploy unrelated functions or prune them. Publish `index.html`, `host.html`, `story.html`, `game-host.html`, `game-player.html`, `how-to-play.html`, `game-player-help.html`, `terms.html`, `js/common.js`, `js/host.js`, `js/story.js`, `js/game-host.js` and `js/game-player.js` together, and reload already-open pages.

Keep both scheduled cleanup paths enabled: Story Master's `scheduled-cleanup.sql`/`story-ai` job and Game Master's `game-retention.sql` job. They enforce expiry without any browser connected. Cleanup failures can delay physical deletion, but expired/saved sessions still reject player access and code redemption. Run `node --test tests\\session-lifecycle.test.cjs` with `PGLITE_DIR` to validate the combined lifecycle schema locally; no live database or AI requests are used.

**Return to Studio** on the host player's board opens that game's studio and brings its controls into view. Reopening the studio also opens the sole active game automatically; **Open** in the active-games list brings its controls into view without restarting it. Publish `game-host.html`, `game-player.html`, `js/game-host.js` and `js/game-player.js` together for the return and retained-code update; it needs no SQL or Edge Function changes.

The **Mode selection** button in each studio returns to the mode chooser. If that studio has active sessions, it asks for confirmation before ending all of that mode's active sessions; saved games and sessions in the other modes are kept. Ending games also removes their maps, cards and player credentials. Sign-out remains available on the mode chooser.

Before deploying, back up the database and verify the project identity. In the **same** Supabase project, apply [`supabase/game-multiplayer.sql`](supabase/game-multiplayer.sql) after `join-codes.sql` and `moderation.sql`, then [`supabase/game-setup-upgrade.sql`](supabase/game-setup-upgrade.sql), [`supabase/game-single-active-upgrade.sql`](supabase/game-single-active-upgrade.sql), [`supabase/game-long-board-upgrade.sql`](supabase/game-long-board-upgrade.sql), [`supabase/game-themed-pieces-upgrade.sql`](supabase/game-themed-pieces-upgrade.sql), [`supabase/game-characters-upgrade.sql`](supabase/game-characters-upgrade.sql) and [`supabase/game-fixed-tokens-upgrade.sql`](supabase/game-fixed-tokens-upgrade.sql); configure `pg_cron` and apply [`supabase/game-retention.sql`](supabase/game-retention.sql). If the current Game Master schema is already deployed, apply any missing upgrades in that order; do not replace the live base schema. Apply the card, code-expiry and session lifecycle upgrades afterwards, with the lifecycle upgrade last. If a different experimental schema was deployed, review it first. Check the `storybridge-game-retention` job and its run history: expired games, their private database artwork and expired preparation jobs are deleted by this job, and failures can delay deletion. With the lifecycle upgrade, active games expire after five hours of inactivity and saved games after eight days. Ending a game immediately deletes its images, cards and server-side player credentials. Backups and copies already on devices can remain. The generation-attempt counter is retained until account deletion.

For the initial Game Master deployment, deploy `game-ai` with JWT gateway verification disabled as specified in `supabase/config.toml`: player actions authenticate using private player credentials, while generation verifies the Host session server-side. The session lifecycle release additionally requires the updated `story-ai`, as described above. Do not deploy all functions or use `--prune`. The function uses the existing `OPENAI_API_KEY` and optional `OPENAI_MODEL` and `OPENAI_IMAGE_MODEL` secrets. Publish `index.html`, `host.html`, `story.html`, `terms.html`, `game-host.html`, `game-player.html`, `game-host.css`, `game-player.css`, `js/host.js`, `js/story.js`, `js/game-host.js`, `js/game-player.js` and `js/game-board.js` together. The updated privacy notice describes Game Master; the terms are a draft and require appropriate legal review.

The local checks use simulated AI responses and a local PostgreSQL-compatible database, not the live project. Before using Game Master with children, test on the deployed site with disposable nicknames and codes: host sign-in and mode choice, preparation and optional inspection, code joining, simultaneous turns, invalid/expired codes, connection release, finishing, ending and scheduled deletion. Verify unrelated users cannot read games or images. AI generation and the actual image-model output have not been verified by those local tests.

The Game Master database integration test uses a disposable, local PGlite 0.3.15 database; it never connects to the live project. Install `@electric-sql/pglite@0.3.15` in a separate test-tools directory, set `PGLITE_DIR` to the resulting `node_modules\@electric-sql\pglite` directory, then run `node --test tests\game-multiplayer.test.cjs tests\game-generation.test.cjs tests\game-host.test.cjs tests\game-rules.test.cjs tests\game-player.test.cjs tests\mode-selection.test.cjs tests\shared-join.test.cjs tests\join-code.test.cjs`. Without `PGLITE_DIR`, the database integration test is skipped.
