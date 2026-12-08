# Slack Score Overlay

Live helpfulness scores for people in a shared Slack. A small server collects messages
through the Slack API and has Claude score the replies of the people being tracked; a Chrome
extension shows those scores on top of Slack, as a badge beside each tracked name and a panel
with the full breakdown. Everyone with the extension sees the same scores, and can draw on
Slack messages together in real time.

Built for a performance where everyone in the workspace knows the scoring is happening.

```
Slack ──events──▶ server/ (Cloudflare Worker + D1) ──every minute──▶ Claude
                        ▲
                        ├── scores, read every 10 s ───────┐
                        └── live room (WebSocket): ink, ───┴── extension (this folder),
                            presence, "scores changed"         one per collaborator
```

## 1. Deploy the server

```sh
cd server
npm install
npx wrangler d1 create slack_scores        # paste the database_id into wrangler.jsonc
npm run db:migrate
npx wrangler secret put ANTHROPIC_API_KEY   # pays for the scoring
npx wrangler secret put ACCESS_TOKEN        # any long random string; the extension's password
npm run deploy                              # prints the Worker's address
```

## 2. Create the Slack app

1. At api.slack.com/apps choose **Create New App → From a manifest** and paste
   `server/slack-app-manifest.yml`, with `request_url` set to your Worker's address plus
   `/slack/events`.
2. From **Basic Information** copy the Signing Secret, and from **Install App** install it to
   the workspace and copy the Bot User OAuth Token. Give both to the server:
   ```sh
   npx wrangler secret put SLACK_SIGNING_SECRET
   npx wrangler secret put SLACK_BOT_TOKEN
   ```
3. Under **Event Subscriptions**, have Slack re-check the request URL. It only verifies once
   the signing secret is in place.
4. In each channel that should count, run `/invite @Reply Scores`.

The app sees only channels it has been invited to, and only messages posted after that. It
never sees DMs.

## 3. Install the extension

```sh
npm install
npm run build
```

In Chrome open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and
select this folder. Open the extension's options and enter the Worker's address, the
`ACCESS_TOKEN`, and your name. Everyone who should see the overlay does the same, with the
same address and token.

It runs on `app.slack.com`, so use Slack in a browser tab; the Slack desktop app cannot load
extensions.

## Use

- Click the round button at the lower right of Slack (or the toolbar icon) for the board of
  everyone tracked, best score first.
- **Track someone**, then click any message of theirs. Esc cancels.
- Click a row, or a badge beside a name in Slack, for that person's breakdown: overall score,
  trend, four sub-scores with reasons, and their most and least helpful reply.
- **Stop tracking** removes the person and their score history for everyone.

The tracked list is shared: whoever has the access token can add and remove people, and the
change shows up for everyone else straight away.

## Drawing together

Click the pen button at the lower right, pick a colour, and draw on any message. Everyone
connected sees the stroke on that same message as it is being drawn, and the toolbar shows
how many people are here.

- A stroke belongs to the message it starts on. It scrolls with that message and is placed
  in proportion to it, so it lands in the same spot for someone with a different window
  size. Start a stroke on a message; elsewhere there is nothing to attach it to.
- You only see ink on messages Slack is showing you. If a collaborator draws in another
  channel, it appears when you open that channel.
- Drawings are saved on the server and come back after a reload. **Undo** removes your own
  latest stroke; **Clear all** erases everyone's.
- While the pen is on, clicks go to the drawing instead of Slack. Scrolling still works.
  **Done** hands the mouse back.

## How the score is made

Once a minute the server looks for tracked people who have posted since their last score.
For each, it sends Claude their 40 most recent messages together with what was said around
them in the same channels, and Claude rates four things from 0 to 10. The overall score is
their weighted average scaled to 100:

| Dimension     | Weight | Question                                         |
| ------------- | ------ | ------------------------------------------------ |
| Relevance     | 30%    | Does the reply address what was asked?           |
| Substance     | 30%    | Does it carry real information?                  |
| Actionability | 25%    | Can the other person move forward because of it? |
| Clarity       | 15%    | Is it easy to follow?                            |

Only replies count: a person's own questions, greetings and banter are left out, and with
fewer than two replies the overlay shows no number. The rubric, weights, prompt and model are
all in `server/src/rubric.js`; the size of the window is at the top of
`server/src/scoring.js`.

Cost is at most one Claude request per tracked person per minute, and none while they are
quiet.

## What is stored

The server's database holds the text of every message in the channels the app is in (not
only the tracked people's, since the rest is the context replies are judged against), plus
every score and every drawing. Nothing is deleted automatically. When the performance is over, remove the Slack
app from the workspace and delete the Worker and its D1 database.

## If badges stop appearing

Slack has no stable markup, and the selectors in `src/slack-dom.js` are the only part of the
extension that depends on it. They are matched against a stand-in page in
`test/fixture.html`, not against live Slack, so check them there first.

## Test

```sh
npm install && (cd server && npm install)
npx playwright install chromium   # once
npm test
```

The test runs the Worker locally with a real local database, sends it signed Slack events,
triggers the scheduled scoring, and drives the built extension in Chromium through tracking,
live updates, badges, two windows drawing together, and untracking. A local stand-in plays the Claude API and Slack's
`users.info`, so it needs no keys and no network.
