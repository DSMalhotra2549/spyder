-- P106 (2026-12-03; numbered 13 to leave 009–012 to upstream's migrations): nights' sleep. A gap of 4 h or more in the computer being on is asked about once: bedtime, wake
-- time and quality (poor / ok / good / great). bed_ms / wake_ms stay NULL until answered, and on Skip.
CREATE TABLE sleep (
  id TEXT PRIMARY KEY,
  off_start_ms INTEGER NOT NULL,
  off_end_ms INTEGER NOT NULL,
  bed_ms INTEGER,
  wake_ms INTEGER,
  quality TEXT,
  answered_ms INTEGER,
  created_ms INTEGER NOT NULL
);
CREATE INDEX sleep_off_end ON sleep (off_end_ms);
