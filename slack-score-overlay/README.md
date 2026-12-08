# Slack Score Overlay

A Chrome extension that draws a small panel over Slack in the browser. Pick a person, and
Claude reads the messages on screen and scores how helpful that person's replies are, from 0
to 100.

## Install

```sh
cd slack-score-overlay
npm install
npm run build
```

Then in Chrome open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**
and select this `slack-score-overlay` folder. Open the extension's settings (right-click its
toolbar icon, then Options) and paste an Anthropic API key.

It runs on `app.slack.com`, so use Slack in a browser tab; the Slack desktop app cannot load
extensions.

## Use

1. In a channel, DM or thread, click the round button at the lower right, or the extension's
   toolbar icon.
2. Click any message written by the person you want to score. Esc cancels.
3. The panel shows how many of their messages it found. Click **Score replies**.

The panel shows the overall score, four sub-scores with a one-line reason each, a short
summary, and the most and least helpful reply.

## How the score is made

Claude rates four things from 0 to 10, and the overall score is their weighted average
scaled to 100:

| Dimension     | Weight | Question                                         |
| ------------- | ------ | ------------------------------------------------ |
| Relevance     | 30%    | Does the reply address what was asked?           |
| Substance     | 30%    | Does it carry real information?                  |
| Actionability | 25%    | Can the other person move forward because of it? |
| Clarity       | 15%    | Is it easy to follow?                            |

Only replies count. The person's own questions, greetings and banter are left out, and with
fewer than two replies on screen the panel says there is not enough to score instead of
showing a number. The rubric, weights, prompt and model all live in `src/rubric.js`.

## What it can and cannot see

- It reads only the messages Slack currently has loaded in the view you clicked in, which is
  roughly what is on screen plus a little either side. Scroll to the stretch of conversation
  you care about before picking. A thread gives the cleanest read.
- The text of those messages, including other people's for context, is sent to the Claude
  API with your key when you click **Score replies**. Nothing is sent before that, and
  nothing is stored afterwards.
- The score describes one window of one conversation. It is a quick read, not a measure of a
  person, and the same messages can come back a few points apart on a second run.

## If it stops finding messages

Slack has no stable markup, and the selectors in `src/slack-dom.js` are the only part that
depends on it. They are matched against a stand-in page in `test/fixture.html`, not against
live Slack, so check them there first if the picker stops highlighting messages.

## Test

```sh
npx playwright install chromium   # once
npm test
```

The test loads the built extension into Chromium, serves the stand-in page at
`app.slack.com`, answers the API call with a canned response, and walks through picking,
scoring and cancelling. It needs no key and makes no network calls.
