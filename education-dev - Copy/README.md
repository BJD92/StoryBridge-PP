# Local Educational prototype

This folder is ignored for publication. Use fictional data only on trusted Wi-Fi;
the network connection is unencrypted HTTP, Docker publishes local Supabase ports
on all network interfaces, and the feature is not ready for real accounts or children.
The host page cannot yet guarantee complete separation from Personal accounts.

The isolated database lives under the current Copilot session. Start it with:

```powershell
$stack = 'C:\Users\Benjamin\.copilot\session-state\b9927761-5520-4eb7-9d87-2441a02fb821\files\education-local-supabase'
& 'C:\Users\Benjamin\scoop\shims\supabase.exe' start --workdir $stack --exclude studio,imgproxy,storage-api,realtime,edge-runtime,logflare,vector,supavisor,postgres-meta
```

In another PowerShell window, replace the address with this computer's trusted
Wi-Fi IPv4 address and start the preview:

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
$env:EDUCATION_DEV_ADDRESS = '192.168.1.38'
& 'C:\Users\Benjamin\AppData\Local\Programs\Microsoft VS Code\Code.exe' 'C:\Git Projects\StoryBridge\education-dev\server.cjs' 2>&1 | ForEach-Object { Write-Output $_ }
```

Open `http://127.0.0.1:4399/education.html` on the host computer. Use **Register
Your School** to submit a fictional school application and create a principal
account. Confirm the email using the linked local test mailbox; unverified
applications do not appear in the platform review queue.
The form lists ISO countries and territories for local testing. It shows the
selected country with the same common draft terms; country-specific legal
terms and international deployment are not implemented or legally reviewed.
Address fields use country-level format metadata adapted from Google's
libaddressinput (`RegionDataConstants.java`, revision
`81eb9628382b07d371d8ea0b11badf7de3857fd5`), Copyright 2010 Google Inc.,
licensed under Apache-2.0; see `libaddressinput-LICENSE.txt`. Unspecified
country formats use the dataset's generic fallback. This is a form layout,
not postal-address verification; local formats and requirements can change.
Make that confirmed account a local platform administrator, substituting its
fictional email address:

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
& 'C:\Users\Benjamin\AppData\Local\Programs\Microsoft VS Code\Code.exe' 'C:\Git Projects\StoryBridge\education-dev\bootstrap-admin.cjs' 'fictional-admin@example.test' 2>&1 | ForEach-Object { Write-Output $_ }
```

Open `http://127.0.0.1:4399/?view=platform` and sign in as that platform
administrator to review requests from a separate fictional principal account.
The principal supplies a separate administrator
email when registering the school. After platform
approval, share the administrator's invitation link from the school overview.
The invited person creates a separate Educational account using their invitation,
reviews the draft Educational terms, confirms their email, then accepts the invitation.
Existing Educational accounts must review the current draft before accepting.
Only that verified invited
address can accept it. The current local Auth service still permits account
registration through its API; a school role is granted only by school
registration/approval or a matching invitation, not by account signup alone.

The **School Admin** button opens the principal and administrator sign-in.
**Open Educational Studio** is for teacher sign-in and has no public
registration option. The assigned administrator invites teachers by email, first
name and last initial; each receives a unique staff code. Share each displayed
invitation link privately. Links are **not emailed automatically** in this
preview and expire after seven days. Cancel an expired or incorrect invitation
before creating another. The local confirmation mailbox and its links must be
opened on the computer running the stack; after confirming, the recipient can
reopen the shared LAN invitation link on another device and sign in.
Administrator replacement after acceptance is not implemented.

School memberships are scoped to an organisation. The existing database role
values map `school_admin` to Principal, `school_operator` to Admin, and `host`
to Teacher; school roles and access are assigned server-side.

Only teachers can start classrooms. Each school can have five concurrently,
with up to 30 players in each. Signing in as principal or administrator does not
consume a classroom connection. Starting a classroom records a local teacher
identity audit entry; retention for real audit data is not yet decided. Prompt
audit logging and personal-information detection are **not implemented**. The
teacher can share the player link with a second browser on the trusted Wi-Fi.
The Educational home page's **Share Classroom** button shares the general join
page; players must also receive the classroom code. The link uses this computer's
configured trusted Wi-Fi address and works only on that local network.
New classroom codes contain 12 characters, displayed as `XXXX-XXXX-XXXX`.
Players can enter them with or without dashes and in either case.
Educational classrooms do not accept 10-character Personal Mode codes.
The codes omit easily confused characters such as `I`, `O`, `0` and `1`.
The classroom code page's **Back to main screen** button returns to the local
Educational landing page.
The prototype shares the compact desktop presentation with Personal Mode;
touch-first devices and smaller windows keep their existing control sizes.

The local waiting room holds player names encrypted in the preview server's
memory, using a process-local key. Names are decrypted briefly to display them
and are not sent to or stored in the database. The database still holds
pseudonymous player IDs, symbols and connection hashes until players leave or
the classroom ends or expires. Teacher staff and audit names are encrypted
separately in the database and retained for testing.

The server drops a name from its active memory when a player leaves or is
removed, the classroom ends, or it expires. Restarting the preview discards all
names and disconnects existing players; they must rejoin. Connected player
screens clear their greeting when they next learn the classroom ended. Offline
devices, browser caches, memory dumps and operating-system swap cannot be
remotely erased or guaranteed to contain no remnants. Earlier database logs,
WAL, snapshots and backups may still contain previously stored encrypted names.
This roster is shared by the preview's two network listeners in a single
process; it is not a multi-server production design.

This is not end-to-end encryption: names are visible to the preview server and
authorised teacher, and the current HTTP connection does not protect them in
transit. Production HTTPS, key management, logging and backup retention require
separate design and verification before any real data is used.

For a fresh, empty local test database, apply the Educational scripts in order:
`education-foundation.sql`, `education-development.sql`,
`education-staff-development.sql`, `education-name-protection-development.sql`,
`education-roles-development.sql`, `education-invitations-development.sql`, then
`education-memory-only-development.sql`, and finally
`education-classroom-codes-development.sql`, then
`education-school-registration-development.sql`. The memory-only script refuses to
run while a local classroom or player exists. For an existing local database
already using the earlier scripts, apply the missing final scripts in order.
These are development scripts, not production
migrations; do not apply them to an existing school database.

Stop the preview with Ctrl+C, and stop only this local stack while preserving
its database:

```powershell
& 'C:\Users\Benjamin\scoop\shims\supabase.exe' stop --workdir 'C:\Users\Benjamin\.copilot\session-state\b9927761-5520-4eb7-9d87-2441a02fb821\files\education-local-supabase'
```
