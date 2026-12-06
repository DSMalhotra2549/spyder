-- Indexes for hot query columns (segments by session, distraction flags, review items, sleep).
CREATE INDEX IF NOT EXISTS idx_segments_session ON segments(session_id);
CREATE INDEX IF NOT EXISTS idx_flags_ts ON distraction_flags(ts_ms);
CREATE INDEX IF NOT EXISTS idx_flags_session ON distraction_flags(session_id);
CREATE INDEX IF NOT EXISTS idx_review_items_date ON review_items(date);
CREATE INDEX IF NOT EXISTS idx_sleep_wake ON sleep(wake_ms);
