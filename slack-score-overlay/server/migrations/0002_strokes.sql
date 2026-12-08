-- Drawings made on top of Slack messages, shared by everyone connected.
CREATE TABLE strokes (
	id         TEXT PRIMARY KEY,
	anchor     TEXT NOT NULL,     -- ts of the Slack message the stroke is attached to
	author     TEXT NOT NULL,
	color      TEXT NOT NULL,
	points     TEXT NOT NULL,     -- JSON [[x, y], …] as fractions of the message's box
	created_at INTEGER NOT NULL
);
