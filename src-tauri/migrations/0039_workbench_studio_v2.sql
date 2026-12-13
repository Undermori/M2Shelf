-- Non-destructive per-file metadata for registered workspace folders.
-- Source project directories remain strictly read-only.
CREATE TABLE workspace_file_meta (
 folder_id INTEGER NOT NULL REFERENCES workspace_folders(id) ON DELETE CASCADE,
 relative_path TEXT NOT NULL COLLATE NOCASE,
 starred INTEGER NOT NULL DEFAULT 0 CHECK(starred IN (0,1)),
 note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=4000),
 tags TEXT NOT NULL DEFAULT '[]' CHECK(length(tags)<=2048),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 PRIMARY KEY(folder_id, relative_path)
);
CREATE INDEX workspace_file_meta_star ON workspace_file_meta(starred, updated_at DESC);
