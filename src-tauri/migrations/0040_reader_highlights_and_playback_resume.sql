-- Reader text highlights/annotations and bounded video playback resume positions.
-- Application-owned metadata only; source media and books remain strictly read-only.

CREATE TABLE IF NOT EXISTS book_highlights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    comic_book_id INTEGER NOT NULL REFERENCES comic_books(id) ON DELETE CASCADE,
    page_index INTEGER NOT NULL,
    block_index INTEGER NOT NULL DEFAULT 0,
    start_offset INTEGER NOT NULL DEFAULT 0,
    end_offset INTEGER NOT NULL DEFAULT 0,
    selected_text TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT 'yellow',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_book_highlights_book_page
    ON book_highlights(comic_book_id, page_index, id);

CREATE TABLE IF NOT EXISTS media_playback_positions (
    media_file_id INTEGER PRIMARY KEY REFERENCES media_files(id) ON DELETE CASCADE,
    position_seconds REAL NOT NULL DEFAULT 0,
    duration_seconds REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);
