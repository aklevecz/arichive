-- Every message in the channels the Slack app has been added to. Messages from people
-- who are not tracked are kept too: they are the context a reply is judged against.
CREATE TABLE messages (
	channel   TEXT NOT NULL,
	ts        TEXT NOT NULL,   -- Slack's message id, unique within a channel
	ts_num    REAL NOT NULL,   -- the same value as a number, for ordering
	user_id   TEXT NOT NULL,
	thread_ts TEXT,
	text      TEXT NOT NULL,
	PRIMARY KEY (channel, ts)
);
CREATE INDEX messages_by_user ON messages (user_id, ts_num);
CREATE INDEX messages_by_channel ON messages (channel, ts_num);

-- The people being scored.
CREATE TABLE tracked (
	user_id            TEXT PRIMARY KEY,
	name               TEXT NOT NULL,
	added_at           INTEGER NOT NULL,
	last_scored_ts     REAL NOT NULL DEFAULT 0,  -- newest message covered by the latest score
	scoring_started_at INTEGER                   -- set while a scoring run is in flight
);

-- One row per scoring run, so the overlay can show a trend.
CREATE TABLE scores (
	user_id   TEXT NOT NULL,
	scored_at INTEGER NOT NULL,
	overall   INTEGER NOT NULL,
	enough    INTEGER NOT NULL,
	result    TEXT NOT NULL,   -- JSON, as returned to the extension
	PRIMARY KEY (user_id, scored_at)
);

-- Display names looked up from Slack.
CREATE TABLE users (
	user_id    TEXT PRIMARY KEY,
	name       TEXT NOT NULL,
	fetched_at INTEGER NOT NULL
);
