# Infrastructure plan

How to rebuild the server side of Slack Score Overlay so that it is the right shape for a
live performance, on the Workers paid plan. Nothing here is built yet; the code in this
folder is still the first version described in the README.

Three design passes produced this (live room, scoring pipeline, intake/storage/access), each
checked against the locally installed Cloudflare tooling and small local experiments, and a
fourth pass reviewed the combined result. Cloudflare's and Slack's documentation could not be
reached while writing it, so every platform fact is marked:

- **[tested]** seen in an experiment under `wrangler dev`, or in the installed type
  definitions or config schema. Local emulation proves an API behaves a certain way. It does
  not enforce production time limits.
- **[recalled]** believed, not checked. Section 9 lists the ones the design depends on and
  how to check each in a rehearsal deploy before building on it.

## 1. Target architecture

```
                       ┌──────────────────────── Worker ────────────────────────┐
Slack ── events ─────▶ │ verify → one D1 batch → poke Scorer → 200              │
                       │                                                        │
extension ── HTTPS ──▶ │ /api/*   (track, untrack, fallback reads)              │
extension ── WSS ────▶ │ /live    authenticate, then hand socket to Room        │
owner ── HTTPS ──────▶ │ /admin/* (people, status, pause, wipe)                 │
cron (1 min, daily) ─▶ │ sweep stragglers, republish board, purge old rows      │
                       └───────┬───────────────┬───────────────┬────────────────┘
                               │               │               │
                    Scorer DO (one per   Governor DO      Room DO (one)
                    tracked person)      (one)            sockets, ink, board cache
                    debounce + Claude    rate, budget,    own SQLite storage
                    call in its alarm    global pause
                               │               ▲               ▲
                               ├── admit? ─────┘               │
                               ├── publish score ──────────────┘
                               ▼
                              D1: messages, tracked, scores, users, channels,
                                  collaborators, settings, audit
```

| Piece                               | Job                                                                      | State it owns                                                           |
| ----------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Worker                              | Routing, Slack signature check, authentication, cron                     | none                                                                    |
| D1                                  | System of record for anything queried across people or inspected by hand | messages, tracked people, scores, names, collaborators, settings, audit |
| `Scorer` DO, one per tracked person | Decides when to score that person and makes the Claude call              | its timers and counters                                                 |
| `Governor` DO, one                  | Says yes or no to each Claude call                                       | rate bucket, daily budget, pause-until                                  |
| `Room` DO, one                      | WebSockets, presence, shared ink, pushing scores                         | strokes and a cached copy of the board, in its own SQLite               |

What changes from today: scoring stops being a cron poll with a hand-written lock; ink leaves
D1; clients stop polling; one shared password becomes a token per person.

## 2. Scoring pipeline

**Event-driven, with a Durable Object alarm as a per-person debounce timer.** Storing a
message, edit or delete by a tracked person pokes that person's `Scorer`. Its alarm is both
the timer and the place the Claude call runs.

Policy, all environment variables so tests can shrink them:

| Setting      | Value                                 | What it trades                                   |
| ------------ | ------------------------------------- | ------------------------------------------------ |
| Quiet period | 8 s after their last message          | Shorter scores half a burst; longer feels slow   |
| Max wait     | 25 s after the first unscored message | Someone who never stops typing still gets scored |
| Min interval | 45 s between starts for one person    | Caps one person at 80 calls an hour              |

A reply now moves a score about 8 s plus the Claude call later, instead of 0–60 s plus the
call. The call itself (10–60 s) is the larger part and is a cost decision, see section 10.

In the alarm:

1. Build the transcript and fingerprint the person's own messages (ids and text). Same
   fingerprint as the last score: stop, no call. This is what makes Slack retries, sweeper
   pokes and alarm re-runs free, and what makes edits and deletes trigger a re-score, which
   they do not today.
2. Ask the `Governor`. If it says no, re-arm for when it says to come back.
3. Call Claude, with a 150 s deadline.
4. Commit in one D1 batch: insert the score with its token usage, update the person's
   fingerprint and watermark, guarded so a person untracked mid-call leaves no orphan row.
5. Publish the result to the `Room`.
6. Never let an API error escape the handler. An alarm that throws is retried about 2, 5, 9,
   19, 32 and 66 s later and then dropped **[tested]**, which would mean seven paid calls
   and then a person who is silently never scored again.

Failures:

| What happened                | Response                                                  |
| ---------------------------- | --------------------------------------------------------- |
| 429 or 529                   | Global pause for the `retry-after` time (default 15–20 s) |
| 401, 402, 403, spend-cap 429 | Global pause 5–15 min, then one probe                     |
| 5xx, network, timeout        | That person backs off 30 s, doubling to 10 min            |
| Refusal, `max_tokens`, 400   | Mark those messages covered; wait for new ones            |

No lock is needed: one Durable Object runs one alarm handler at a time, and a poke during a
run re-arms it for afterwards **[tested]**.

`Governor` defaults: 12 starts a minute across everyone (30 people all active then get a
score about every 150 s each), a daily cap, and the pause. All three are owner settings.

The cron stays, once a minute, as a sweeper: poke anyone whose watermark is behind, and
republish the whole board so a missed push heals within a minute.

Transcript fixes while here: batch the per-channel queries; fetch earlier replies in a
thread, not only its first message; stop the newest-150 limit from dropping the person's own
older messages in a busy channel; chunk the name lookup, which today fails outright past 100
distinct people **[tested]**.

## 3. Live room

**One `Room`, which owns ink and a cache of the board in its own SQLite storage. D1 leaves
the hot path.** Every handler becomes validate, write, broadcast in one synchronous turn, so
two messages can no longer interleave around a database await.

- **Ink by message, on demand.** The client tells the room which messages it is showing
  (`see`), and gets back only the ink on those, in chunks of at most 256 KB. Today every
  client is sent up to 500 strokes on connect whatever it is looking at, and a full room made
  that a single 15.5 MB frame with the oldest ink missing **[tested]**.
- **Every durable change is numbered and echoed to its sender.** The echo is the
  acknowledgement. This closes today's hole where a clear crossing someone's commit leaves
  that person without a stroke everyone else has **[tested]**.
- **Reconnects lose nothing.** The client keeps an outbox of unacknowledged changes and
  resends after reconnecting, re-requests ink for what it is showing, and restarts a
  half-drawn stroke from its first point.
- **Clear is undoable.** It hides strokes rather than deleting them, and `restore` brings
  them back. One misclick should not erase the piece.
- **Scores are pushed.** The room keeps the latest result per person, sends the whole board
  on connect and each change as it lands, and also relays "new message, pending" and
  "scoring now" so viewers see movement within a second. The 10 s poll goes; the extension
  polls every 30 s only while its socket is down.
- **Limits answer back.** A stroke that is too long is split by the client at 1,500 points
  (today one over 2,000 is silently dropped for everyone else **[tested]**); a full room or a
  flooding socket gets a `nack`, not silence; a slow client is skipped for live deltas.
- **Presence that is true.** Counted per person, not per tab, and sockets that have stopped
  answering pings are pruned.
- **Authentication before the socket exists.** The token travels in the WebSocket
  subprotocol and the Worker checks it before the room is involved **[tested]**; the room
  receives the person's id, name and role from the Worker and trusts nothing the client says
  about who it is. The current "say hello within 10 s" step, which leaves token-less sockets
  open indefinitely **[tested]**, disappears.
- **Placement.** Create the room with a location hint near the audience. Otherwise it is
  created near whoever calls first, which may be Slack's servers **[recalled]**.

The extension keeps its socket in the background worker. Chrome kills that worker after 30 s
with only a port open or a silent socket; with a ping every 20 s it stays up **[tested]**. Add
a watchdog that reconnects if no pong arrives for 45 s, and require Chrome 116 or later.

## 4. Slack intake and data

**Keep intake inline: verify, one D1 batch, then acknowledge.** The status code then tells
Slack the truth about whether the event was stored, and Slack's own retries are the queue.
What changes is ordering and versioning:

- Each stored message carries the event's version. A late retry of an original can no longer
  overwrite an edit or bring back a deleted message, both of which happen today **[tested]**.
- Deletes leave a small tombstone so a retried original stays deleted. A thread's first
  message deleted while it has replies is treated as a delete; today its text is kept.
- An edit to a message from before the app was invited is ignored; today it is stored, which
  contradicts the README **[tested]**.
- Size and header checks happen before the body is read; today a 20 MB unsigned request is
  read and hashed **[tested]**. A database error returns 503 so Slack retries.
- The same batch keeps a per-person message count and "changed at" mark, which makes the
  score list a cheap read. Today each list call reads about 33,000 rows for 20 people
  **[tested]**.

Schema, rewritten since nothing is deployed: versions and tombstones on messages; channel
names; `collaborators`, `settings` and `audit` tables; negative caching for names so an
unknown id is not looked up on every run. Ink moves out to the room, with an export endpoint
since a Durable Object's storage cannot be queried from the command line **[recalled]**.

**No history backfill.** Consent rests on "you are being scored from now on." The only
catch-up is an owner-triggered repair of a gap, never reaching back before the performance's
start time.

**Retention and the end.** A daily job removes rows older than a set number of days. An
owner-only wipe first closes intake, then deletes all content and resets the room. Real
erasure is still uninstalling the Slack app and deleting the Worker and database, because the
database can be rolled back for about 30 days **[recalled]**.

## 5. Access

**A token per person, issued by the owner, with two roles.** Viewers see scores and draw.
Controllers also track, untrack and clear. The owner has a separate admin secret for issuing
and revoking tokens, pausing, and the wipe.

Today one shared password lets any holder track everyone (spending up to ten Claude calls a
minute), untrack everyone (deleting history for good), clear all ink, and draw under any
name. Per-person tokens give revocation, a name bound on the server, and an audit line for
every change, with no outside login service that could fail mid-performance. Tokens are
stored hashed. Requests are rate limited per person, and per address for failed attempts.

Considered and set aside: Slack sign-in (more moving parts, a login dependency during the
show; worth it past about 30 people or if people must join without the owner), and Cloudflare
Access (needs an exception for Slack, and a browser cannot attach its headers to a
WebSocket **[recalled]**).

## 6. Operations

- **Two environments**, rehearsal and production, each with its own database, room, Slack
  app and secrets.
- **Logging on**, one structured line per event, never message text. A status endpoint shows
  last event, last score, last error and whether scoring is paused; controllers see the same
  in the overlay, so a stalled pipeline is visible during the show.
- **Test overrides locked down.** The settings that point the server at a stand-in Claude or
  Slack are honoured only for localhost, so a stray variable can never send the API key and
  message text elsewhere.
- **No deploys during the performance.** A deploy drops every socket and resets a scoring
  call in flight **[recalled]**.

## 7. Defects in today's code that this fixes

Found by experiment on a copy of the current server, most serious first:

1. A person in a channel with more than 100 distinct authors and mentions is never scored,
   and the failure repeats every minute.
2. A late Slack retry overwrites an edit or resurrects a deleted message.
3. A stroke longer than 2,000 points is dropped for everyone but its author.
4. A clear that crosses someone's commit leaves clients disagreeing about what is drawn.
5. Edits and deletes never trigger a re-score, and deleted text lives on in the stored
   "most helpful reply" quote.
6. A score that finishes after someone is untracked leaves an orphan row.
7. The score list reads tens of thousands of rows per call, per client, six times a minute.
8. A full room sends newcomers one 15 MB message and silently omits the oldest ink.
9. Sockets that never authenticate stay open.
10. Unsigned requests of any size are read and hashed.

## 8. Build order

Each phase leaves the end-to-end test green and can ship to rehearsal on its own.

0. **Rehearsal deploy of today's code, plus a spike** that holds a 90 s request inside a
   Durable Object alarm in production. This checks the one limit the scoring design depends
   on before anything is built on it (section 9).
1. **Intake and schema.** New migrations, versioned writes, tombstones, early checks, name
   lookup fixes, cheap score list. Tests: duplicate, edit, late retry, delete, retry after
   delete.
2. **Scoring pipeline.** `Scorer`, `Governor`, pure policy module with unit tests, sweeper.
   Tests: a five-message burst makes one call; a message during a slow call makes exactly
   two; a duplicate event makes none; a 401 makes one call then silence; a 429 recovers.
3. **Live room.** Storage move, numbered echoes, on-demand ink, outbox and reconnect, pushed
   scores, undoable clear. Tests: reconnect mid-stroke; clear against commit converges; a
   long scribble survives.
4. **Access.** Tokens, roles, admin endpoints, audit, rate limits, role-aware overlay.
5. **Operations.** Environments, logging, status footer, retention job, wipe, runbook.
6. **Rehearsal with real Slack and real Claude**, measuring cost per score and the Slack
   behaviours in section 9, then tune the policy numbers.

## 9. What the design depends on that could not be checked here

| Assumption                                                                                                       | If it is wrong                                              | How to check                                                                             |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| A Durable Object alarm may run about a minute of wall-clock time waiting on the network **[recalled]**: 15 min   | The Claude call is cut off                                  | Phase 0 spike. Fallback: the alarm starts a Workflow for the call; everything else stays |
| Slack retries about 0, 1 and 5 min after a failure, and expects an answer within 3 s **[recalled]**              | Inline intake could lose events in a longer database outage | Watch real deliveries in rehearsal                                                       |
| Edit and delete events carry a usable version, and a deleted thread parent arrives as a tombstone **[recalled]** | Versioning needs a different field                          | Capture real payloads in rehearsal                                                       |
| Slack's page security policy lets the extension's styles and badges through                                      | Overlay unstyled or absent                                  | First load on real Slack                                                                 |
| Slack's message markup matches the selectors in `src/slack-dom.js`                                               | No badges, no ink                                           | First load on real Slack                                                                 |
| A write is durable before the broadcast that follows it leaves **[recalled]**                                    | A crash could show ink that was never saved                 | Accept; the numbered echo makes it self-correcting                                       |

## 10. Decisions that are the owner's

- **Spend.** Rough estimate $0.10–0.18 per score at current Opus prices, from guessed token
  counts; the plan records real usage per score so this becomes a measured number in
  rehearsal. The daily cap and per-minute rate follow from the budget.
- **Speed against cost of each call.** Lower effort or fast mode shortens the 10–60 s that
  dominates the delay. Lower effort is cheaper and may judge less carefully; fast mode costs
  more.
- **Private channels.** Leaving them out removes two Slack permissions.
- **Opt-out.** Whether someone can ask not to be stored at all, which intake would honour.
- **Retention days**, and who is a controller.

## 11. Not doing, and what would change that

| Not doing                        | Would reconsider if                                                       |
| -------------------------------- | ------------------------------------------------------------------------- |
| A queue in front of the database | Sustained traffic above about 50 events a second, or slow database writes |
| A room per channel               | Around 100 or more people connected at once                               |
| Workflows for scoring            | Alarms cannot hold the call (section 9), or scoring becomes several calls |
| Scoring incrementally            | Measured cost says prompt caching would pay                               |
| History backfill                 | The piece wants messages from before the invitation scored                |
