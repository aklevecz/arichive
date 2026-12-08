# Infrastructure plan

How to rebuild the server side of Slack Score Overlay so that it is the right shape for a
live performance, on the Workers paid plan. Nothing here is built yet; the code in this
folder is still the first version described in the README.

Three design passes produced this (live room, scoring pipeline, intake/storage/access), each
checked against the locally installed Cloudflare tooling and small local experiments. A
fourth pass then attacked the combined result, and its findings are folded in. Cloudflare's
and Slack's documentation could not be reached while writing it, so every platform fact is
marked:

- **[tested]** seen in an experiment under `wrangler dev`, or in the installed type
  definitions, config schema or SDK source. Local emulation proves an API behaves a certain
  way. It does not enforce production time limits.
- **[recalled]** believed, not checked. Section 9 lists the ones the design depends on and
  how each is checked in the first rehearsal deploy, before anything is built on it.

## 1. Target architecture

```
                       ┌──────────────────────── Worker ────────────────────────┐
Slack ── events ─────▶ │ verify → one D1 batch → poke Scorer → 200              │
                       │                                                        │
extension ── HTTPS ──▶ │ /api/*   (track, untrack, fallback reads)              │
extension ── WSS ────▶ │ /live    authenticate, then hand socket to Room        │
owner ── HTTPS ──────▶ │ /admin/* (people, status, pause, budget, wipe)         │
cron (1 min) ────────▶ │ sweep stragglers                                       │
                       └───────┬───────────────────────────────┬────────────────┘
                               │                               │
                    Scorer DO (one per                    Room DO (one)
                    tracked person)                       sockets, ink, board cache
                    debounce + Claude                     own SQLite storage
                    call in its alarm                          ▲
                               │                               │
                               ├── publish pending/scoring/score ┘
                               ▼
                              D1: messages, tracked, scores, users, channels,
                                  collaborators, settings (admission, pause, budget)
```

| Piece                               | Job                                                                    | State it owns                                                    |
| ----------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Worker                              | Routing, Slack signature check, authentication, cron                   | none                                                             |
| D1                                  | The record: anything queried across people, or that the owner inspects | messages, tracked people, scores, names, collaborators, settings |
| `Scorer` DO, one per tracked person | Decides when to score that person and makes the Claude call            | its timers, counters and any result not yet committed            |
| `Room` DO, one                      | WebSockets, presence, shared ink, pushing scores                       | strokes in its own SQLite; a cache of the board                  |

What changes from today: scoring stops being a cron poll with a hand-written lock; ink leaves
D1; clients stop polling; one shared password becomes a token per person.

D1 is the single owner of scores and of who is tracked. The room's copy of the board is a
cache: every update carries the time it was scored and the room keeps only the newer one, so
a push and a refresh can never put an older score over a newer one, and a restarted room
refills from D1.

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
call: roughly 20 s saved on an average of about 65 s. The call itself (10–60 s) is the larger
part and is a cost decision, see section 10. Viewers get feedback sooner than either: the
overlay shows "new message" and "scoring" within a second.

In the alarm:

1. Compute when it may run from stored state: the latest of the debounce time, the
   per-person minimum interval, any backoff, and the slot it was given in step 3. A poke
   never shortens a backoff. (A Durable Object has one alarm, so a careless re-arm would.)
2. Build the transcript and fingerprint the person's own messages (ids and text). Same
   fingerprint as the last score: stop, no call. This makes Slack retries, sweeper pokes and
   alarm re-runs free, and makes edits and deletes trigger a re-score, which they do not
   today.
3. Ask for admission (below). If refused or given a later slot, re-arm for then.
4. Record "call started" in the Scorer's own storage, then call Claude with SDK retries off
   and one abort deadline of 150 s around the whole stream. Left at its defaults the SDK
   retries twice, so one admitted call can be three paid requests, and its timeout stops
   applying once the response starts **[tested]**.
5. Save the result in the Scorer's storage, then commit to D1 in one batch: the score with
   its token usage, and the person's fingerprint and watermark. The commit is guarded on the
   moment the person was tracked, so untracking, or untracking and re-tracking, during a call
   discards the stale result. If the commit fails, the saved result is retried without
   paying for another call.
6. Publish to the room: "scoring" at the start, and the result or "idle" at the end, in a
   `finally`, so the overlay cannot be left showing a call that died.
7. Let no error of any kind escape the handler. An alarm that throws is retried about 2, 5,
   9, 19, 34 and 64 s later and then dropped **[tested]**, which would mean seven paid calls
   and then a person who is silently never scored again. A restart mid-call re-runs the
   handler at once **[tested]**; the "call started" record from step 4 turns that into a
   backoff, not a second call.

Failures:

| What happened                    | Response                                                         |
| -------------------------------- | ---------------------------------------------------------------- |
| 429 or 529                       | Everyone pauses for the `retry-after` time                       |
| 401, 402, 403, spend-limit 429   | Everyone pauses 5–15 min, then one probe                         |
| 5xx, network, timeout            | That person backs off 30 s, doubling to 10 min                   |
| Refusal, `max_tokens`, 400       | Mark those messages covered; wait for new ones                   |
| The same messages time out twice | Mark them covered, so one bad transcript is not re-paid for ever |

**Admission is one row in D1, not another Durable Object.** A single conditional update
hands each caller the next free slot, spaced 5 s apart (12 starts a minute across everyone;
30 people all active then get a score about every 150 s each), decrements the budget, and
refuses while paused. Because slots are handed out in sequence, lifting a pause does not
release every waiting person at once. The row holds two pauses that never overwrite each
other: the owner's, which only the owner lifts, and the automatic one from a 429, which can
be extended but never shortened. The budget is per performance, set by the owner, not a
daily counter that resets mid-evening. It is one row the owner can read and edit by hand.

No lock is needed: one Durable Object runs one alarm handler at a time, and a poke during a
run re-arms it for afterwards **[tested]**.

The cron stays, once a minute, as a sweeper. It pokes anyone whose "changed at" mark
(section 4) is newer than the one their last score was built from, which catches a lost poke
for an edit as well as for a new message.

Untracking a person, and the end-of-performance wipe, reset that person's `Scorer`: alarm
cancelled, storage deleted.

Transcript fixes while here: batch the per-channel queries; fetch earlier replies in a
thread, not only its first message; stop the newest-150 limit from dropping the person's own
older messages in a busy channel; chunk the name lookup, which today fails outright past 100
distinct people **[tested]**.

## 3. Live room

**One `Room`, which owns ink in its own SQLite storage. D1 leaves the hot path.** Every
handler becomes validate, write, broadcast in one synchronous turn, so two messages can no
longer interleave around a database await.

- **Ink on demand for what you are looking at.** The client tells the room which messages it
  is showing and gets the saved ink for those, in chunks of at most 256 KB. Live strokes
  still go to everyone. Today every client is sent up to 500 strokes on connect whatever it
  is looking at, and a full room made that one 15.5 MB message with the oldest ink missing
  **[tested]**.
- **Every durable change is numbered and echoed to its sender.** The echo is the
  acknowledgement. This closes today's hole where a clear crossing someone's commit leaves
  that person without a stroke everyone else has **[tested]**.
- **Reconnects lose nothing and repeat nothing.** The client keeps unacknowledged changes
  and resends them after reconnecting; each carries an id so a resend is applied once.
  It re-requests ink for what it is showing and restarts a half-drawn stroke from its first
  point.
- **Clear is undoable and exact.** Clear means "hide everything up to change N", so a clear
  resent after a reconnect cannot hide ink drawn since. Restore names the clear it undoes.
  Hidden strokes do not count toward the room's limit.
- **Scores are pushed.** The board, with each person's recent trend, is sent on connect and
  each change as it lands: "new message" from intake, "scoring" and the result from the
  `Scorer`, tracked and untracked from the API. The 10 s poll goes; the extension polls
  every 30 s only while its socket is down.
- **Limits answer back.** The client splits a stroke at 1,500 points (today one over 2,000
  is silently dropped for everyone else **[tested]**); a full room or a flooding socket is
  told so; a client that is not reading is skipped for live strokes.
- **Presence that is true.** Counted per person, not per tab; sockets that have stopped
  answering pings are pruned.
- **Authentication before the socket exists.** The token travels in the WebSocket
  subprotocol and the Worker checks it before the room is involved **[tested]**. The room is
  told the person's id, name and role by the Worker and trusts nothing the client says about
  who it is. Revoking a token closes its open sockets. Today's "say hello within 10 s" step,
  which leaves token-less sockets open indefinitely **[tested]**, disappears.
- **A protocol version**, so an extension that was not rebuilt is told to update, not left
  half-working.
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
- The same batch keeps a per-person message count and "changed at" mark. That makes the
  score list a cheap read (today each call reads about 33,000 rows for 20 people
  **[tested]**) and is what the sweeper compares.
- After the write, intake pokes the `Scorer` before answering, and tells the room "new
  message" without waiting on it.

Schema, rewritten once the rehearsal check in phase 0 is done: versions and tombstones on
messages; channel names; `collaborators` and `settings` tables; negative caching for names
so an unknown id is not looked up on every run. Ink stays in D1 until the room phase moves
it, and the room then offers an export, since a Durable Object's storage cannot be queried
from the command line **[recalled]**.

**No history backfill.** Consent rests on "you are being scored from now on."

**The end.** An owner-only wipe closes intake first, then deletes all content, resets every
`Scorer` and the room. Real erasure is still uninstalling the Slack app and deleting the
Worker and database, because the database can be rolled back for about 30 days
**[recalled]**.

## 5. Access

**A token per person, issued by the owner, with two roles.** Viewers see scores and draw.
Controllers also track, untrack and clear. The owner has a separate admin secret for issuing
and revoking tokens, pausing, setting the budget, and the wipe.

Today one shared password lets any holder track everyone (spending up to ten Claude calls a
minute), untrack everyone (deleting history for good), clear all ink, and draw under any
name. Per-person tokens give revocation and a name bound on the server, with no outside
login service that could fail mid-performance. Tokens are stored hashed. Each person's
requests are rate limited. Who did what goes to the log, not a table.

Considered and set aside: Slack sign-in (more moving parts and a login dependency during the
show; worth it past about 30 people or if people must join without the owner), and Cloudflare
Access (needs an exception for Slack, and a browser cannot attach its headers to a WebSocket
**[recalled]**).

## 6. Operations

- **Two environments**, rehearsal and production, each with its own database, room, Slack
  app and secrets.
- **Logging on**, one structured line per event, never message text and never the token. A
  status endpoint shows last event, last score, last error, budget left and whether scoring
  is paused; controllers see the same in the overlay, so a stalled pipeline is visible
  during the show.
- **Test overrides locked down.** The settings that point the server at a stand-in Claude or
  Slack are honoured only for localhost, so a stray variable can never send the API key and
  message text elsewhere.
- **No deploys during the performance.** A deploy drops every socket and restarts a scoring
  call in flight **[recalled]**.

## 7. Defects in today's code that this fixes

Found by experiment on copies of the current server, most serious first:

1. A person in a channel with more than 100 distinct authors and mentions is never scored,
   and the failure repeats every minute.
2. A late Slack retry overwrites an edit or resurrects a deleted message.
3. A stroke longer than 2,000 points is dropped for everyone but its author.
4. A clear that crosses someone's commit leaves clients disagreeing about what is drawn.
5. Edits and deletes never trigger a re-score, and deleted text lives on in the stored "most
   helpful reply" quote.
6. A score that finishes after someone is untracked leaves an orphan row.
7. One scoring attempt can silently become three paid requests, and its deadline does not
   bound the response.
8. The score list reads tens of thousands of rows per call, per client, six times a minute.
9. A full room sends newcomers one 15 MB message and silently omits the oldest ink.
10. Sockets that never authenticate stay open.
11. Unsigned requests of any size are read and hashed.

## 8. Build order

Each phase can ship to rehearsal on its own. The end-to-end test is updated in the same
phase as the behaviour it checks; it cannot stay unchanged, since it depends on today's
handshake and timings.

0. **Rehearsal deploy of today's code, used to check everything that could not be checked
   here** (section 9), since it already runs against real Slack and real Claude:
   - a streamed response held for 180 s inside a Durable Object alarm;
   - raw Slack payloads logged for an edit, a delete, a deleted thread parent, and a retry;
   - the extension loaded on real Slack, to see whether badges and ink appear at all;
   - one real score, recording token usage and the account's rate-limit headers.

   Then delete the rehearsal database, so the schema can be rewritten cleanly.

1. **Intake and schema.** New migrations (ink still in D1), versioned writes, tombstones,
   early checks, name lookup fixes, cheap score list. Tests: duplicate, edit, late retry,
   delete, retry after delete.
2. **Access.** Tokens, roles, the admin secret and its endpoints (people, status, pause),
   the subprotocol handshake, role-aware overlay. This comes before scoring and the room
   because both depend on it: scoring needs the pause, the room needs to know who is who.
3. **Scoring pipeline.** `Scorer`, the admission row, a pure policy module with unit tests,
   the sweeper. Tests: a five-message burst makes one call; a message during a slow call
   makes exactly two; a duplicate event makes none; a 401 makes one call then silence; a
   429 recovers without a stampede; a restart mid-call does not pay twice; 30 people
   active against a stand-in that returns 429s.
4. **Live room.** Storage move, numbered echoes, on-demand ink, resend and reconnect, pushed
   scores, undoable clear. Tests: reconnect mid-stroke; clear against commit converges; a
   resent clear hides nothing new; a long scribble survives.
5. **Operations.** Environments, logging, status footer, wipe, a one-page runbook for the
   night.
6. **Full rehearsal**, then tune the policy numbers and set the budget from measured cost.

## 9. What the design depends on that could not be checked here

All of these are checked in phase 0, before anything is built on them.

| Assumption                                                                                                   | If it is wrong                                            | Fallback                                                                                              |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| A Durable Object alarm may spend minutes of wall-clock time waiting on a streamed response **[recalled]**    | The Claude call is cut off                                | The alarm starts a Workflow for the call. That loses the one-at-a-time guarantee, so it needs its own |
| Slack retries about 0, 1 and 5 min after a failure, and expects an answer within 3 s **[recalled]**          | Inline intake could lose events in a long database outage | Put a queue in front of the database                                                                  |
| Edit and delete events carry a usable version; a deleted thread parent arrives as a tombstone **[recalled]** | Versioning needs a different field                        | Use the server's receive order                                                                        |
| Slack's page security policy lets the extension's styles and badges through                                  | Overlay unstyled or absent                                | Adjust how styles are attached                                                                        |
| Slack's message markup matches the selectors in `src/slack-dom.js`                                           | No badges, no ink                                         | Fix the selectors; they are isolated in that one file                                                 |
| The account's Claude rate limits allow 12 large requests a minute **[recalled]**                             | Repeated 429s under load                                  | Widen the slot spacing                                                                                |

Accepted without a fallback: whether a write is durable before the broadcast that follows it
leaves **[recalled]**. If not, a crash could briefly show ink that was never saved; the
numbered echoes correct it on reconnect.

## 10. Decisions that are the owner's

- **Budget.** Rough estimate $0.10–0.18 per score at current Opus prices, from guessed token
  counts. Phase 0 measures one real score, and every score records its usage, so this
  becomes a known number before the budget is set.
- **Speed against cost of each call.** Lower effort or fast mode shortens the 10–60 s that
  dominates the delay. Lower effort is cheaper and may judge less carefully; fast mode costs
  more.
- **Private channels.** Leaving them out removes two Slack permissions.
- **Opt-out.** Whether someone can ask not to be stored at all, which intake would honour.
- **Who is a controller.**

## 11. Left out, and what would bring it back

| Left out                                | Would reconsider if                                                       |
| --------------------------------------- | ------------------------------------------------------------------------- |
| A separate Durable Object for admission | Many more than 30 people scored at once                                   |
| A queue in front of the database        | Sustained traffic above about 50 events a second, or section 9 says so    |
| A room per channel                      | Around 100 or more people connected at once                               |
| Workflows for scoring                   | Alarms cannot hold the call (section 9), or scoring becomes several calls |
| Scoring incrementally                   | Measured cost says prompt caching would pay                               |
| History backfill and gap repair         | The piece wants messages from before the invitation scored                |
| Automatic deletion of old rows          | The system outlives one performance                                       |
| An audit table, per-address rate limits | Collaborators are no longer people the owner knows                        |

If time is short, the smallest version that keeps most of the visible effect is: phases 0
and 1, the SDK and fingerprint fixes from section 2 applied to today's cron, and pushed "new
message" and "scoring" states. That gives up about 20 s of responsiveness and the per-person
tokens.
