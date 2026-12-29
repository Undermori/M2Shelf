//! Application-owned EPUB/TXT/MOBI/PDF text highlights & annotations.
//! All writes validate book visibility and current revision; source books stay strictly read-only.

use crate::db::{self, AppResult, Database};
use chrono::{SecondsFormat, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

const MAX_SELECTED_TEXT_CHARS: usize = 4_000;
const MAX_NOTE_CHARS: usize = 2_000;
const MAX_HIGHLIGHTS_PER_BOOK: i64 = 2_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookHighlight {
    pub id: i64,
    pub comic_book_id: i64,
    pub page_index: i64,
    pub block_index: i64,
    pub start_offset: i64,
    pub end_offset: i64,
    pub selected_text: String,
    pub note: String,
    pub color: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddHighlightInput {
    pub book_id: i64,
    pub revision: String,
    pub page_index: i64,
    pub block_index: i64,
    pub start_offset: i64,
    pub end_offset: i64,
    pub selected_text: String,
    #[serde(default)]
    pub note: String,
    #[serde(default = "default_color")]
    pub color: String,
}

fn default_color() -> String {
    "yellow".into()
}

fn validate_color(color: &str) -> AppResult<&'static str> {
    match color {
        "yellow" => Ok("yellow"),
        "green" => Ok("green"),
        "blue" => Ok("blue"),
        "red" => Ok("red"),
        _ => Err("COMIC_INVALID_SETTINGS".into()),
    }
}

fn validate_book_revision(c: &Connection, book_id: i64, revision: Option<&str>) -> AppResult<i64> {
    let (node_id, actual_rev, page_count): (i64, String, i64) = c
        .query_row(
            "SELECT node_id, revision, page_count FROM comic_books WHERE id=?1",
            [book_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| "COMIC_BOOK_NOT_FOUND".to_string())?;
    db::ensure_node_visible_conn(c, node_id)?;
    if let Some(expected) = revision {
        if expected.is_empty() || expected != actual_rev {
            return Err("COMIC_PAGE_CHANGED".into());
        }
    }
    Ok(page_count)
}

fn list_conn(c: &Connection, book_id: i64) -> AppResult<Vec<BookHighlight>> {
    let mut stmt = c
        .prepare(
            "SELECT id, comic_book_id, page_index, block_index, start_offset, end_offset, selected_text, note, color, created_at
             FROM book_highlights
             WHERE comic_book_id=?1
             ORDER BY page_index ASC, block_index ASC, start_offset ASC, id ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([book_id], |r| {
            Ok(BookHighlight {
                id: r.get(0)?,
                comic_book_id: r.get(1)?,
                page_index: r.get(2)?,
                block_index: r.get(3)?,
                start_offset: r.get(4)?,
                end_offset: r.get(5)?,
                selected_text: r.get(6)?,
                note: r.get(7)?,
                color: r.get(8)?,
                created_at: r.get(9)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn list(database: &Database, book_id: i64) -> AppResult<Vec<BookHighlight>> {
    database.read_snapshot(|c| {
        validate_book_revision(c, book_id, None)?;
        list_conn(c, book_id)
    })
}

pub fn add(database: &Database, input: AddHighlightInput) -> AppResult<BookHighlight> {
    let color = validate_color(&input.color)?;
    let selected = input.selected_text.trim();
    if selected.is_empty() || selected.chars().count() > MAX_SELECTED_TEXT_CHARS {
        return Err("COMIC_INVALID_SETTINGS".into());
    }
    let note = input.note.trim();
    if note.chars().count() > MAX_NOTE_CHARS {
        return Err("COMIC_INVALID_SETTINGS".into());
    }
    if input.page_index < 0
        || input.block_index < 0
        || input.start_offset < 0
        || input.end_offset < input.start_offset
    {
        return Err("COMIC_INVALID_SETTINGS".into());
    }
    let mut conn = database.connect()?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let page_count = validate_book_revision(&tx, input.book_id, Some(&input.revision))?;
    if input.page_index >= page_count {
        return Err("COMIC_PAGE_CHANGED".into());
    }
    let existing: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM book_highlights WHERE comic_book_id=?1",
            [input.book_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if existing >= MAX_HIGHLIGHTS_PER_BOOK {
        return Err("COMIC_PAGE_LIMIT".into());
    }
    let now = Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true);
    tx.execute(
        "INSERT INTO book_highlights(comic_book_id, page_index, block_index, start_offset, end_offset, selected_text, note, color, created_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            input.book_id,
            input.page_index,
            input.block_index,
            input.start_offset,
            input.end_offset,
            selected,
            note,
            color,
            now
        ],
    )
    .map_err(|e| e.to_string())?;
    let id = tx.last_insert_rowid();
    tx.commit().map_err(|e| e.to_string())?;
    Ok(BookHighlight {
        id,
        comic_book_id: input.book_id,
        page_index: input.page_index,
        block_index: input.block_index,
        start_offset: input.start_offset,
        end_offset: input.end_offset,
        selected_text: selected.to_owned(),
        note: note.to_owned(),
        color: color.to_owned(),
        created_at: now,
    })
}

pub fn remove(
    database: &Database,
    book_id: i64,
    revision: &str,
    highlight_id: i64,
) -> AppResult<Vec<BookHighlight>> {
    let mut conn = database.connect()?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    validate_book_revision(&tx, book_id, Some(revision))?;
    tx.execute(
        "DELETE FROM book_highlights WHERE id=?1 AND comic_book_id=?2",
        params![highlight_id, book_id],
    )
    .map_err(|e| e.to_string())?;
    let remaining = list_conn(&tx, book_id)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(remaining)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_db(label: &str) -> (Database, std::path::PathBuf) {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("m2shelf-hl-{label}-{nanos}"));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let db = Database::new(dir.join("test.sqlite"));
        db.migrate().expect("migrate db");
        (db, dir)
    }

    #[test]
    fn crud_validates_revision_and_bounds() {
        let (db, dir) = test_db("crud");
        let conn = db.connect().expect("conn");
        conn.execute(
            "INSERT INTO library_roots(path, display_name, media_kind, recognition_mode) VALUES('C:/Books', 'Books', 'COMIC', 'FOLDER')",
            [],
        )
        .expect("root");
        let root_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO nodes(library_root_id, parent_node_id, absolute_path, folder_name, display_name, node_type)
             VALUES(?1, NULL, 'C:/Books/book1', 'book1', 'Book 1', 'WORK')",
            [root_id],
        )
        .expect("node");
        let node_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO comic_books(node_id, source_path, source_kind, reader_format, display_name, file_size, modified_at, page_count, revision)
             VALUES(?1, 'C:/Books/book1/a.epub', 'ZIP_ARCHIVE', 'EPUB', 'Book 1', 1024, '2026-01-01T00:00:00Z', 10, 'rev-1')",
            [node_id],
        )
        .expect("book");
        let book_id = conn.last_insert_rowid();
        drop(conn);

        // 版本号不匹配应被拒绝
        let stale = add(
            &db,
            AddHighlightInput {
                book_id,
                revision: "rev-old".into(),
                page_index: 1,
                block_index: 0,
                start_offset: 0,
                end_offset: 4,
                selected_text: "摘录测试".into(),
                note: String::new(),
                color: "yellow".into(),
            },
        );
        assert_eq!(stale.unwrap_err(), "COMIC_PAGE_CHANGED");

        // 非法颜色应被拒绝
        let bad_color = add(
            &db,
            AddHighlightInput {
                book_id,
                revision: "rev-1".into(),
                page_index: 1,
                block_index: 0,
                start_offset: 0,
                end_offset: 4,
                selected_text: "摘录测试".into(),
                note: String::new(),
                color: "purple".into(),
            },
        );
        assert_eq!(bad_color.unwrap_err(), "COMIC_INVALID_SETTINGS");

        // 正常写入、查询与删除
        let created = add(
            &db,
            AddHighlightInput {
                book_id,
                revision: "rev-1".into(),
                page_index: 2,
                block_index: 1,
                start_offset: 3,
                end_offset: 9,
                selected_text: "  关键句子  ".into(),
                note: "批注".into(),
                color: "green".into(),
            },
        )
        .expect("add highlight");
        assert_eq!(created.selected_text, "关键句子");
        assert_eq!(list(&db, book_id).expect("list").len(), 1);

        let left = remove(&db, book_id, "rev-1", created.id).expect("remove");
        assert!(left.is_empty());

        // 越界页码、倒置区间、空文本、超长文本与超长批注均被拒绝
        for bad in [
            AddHighlightInput {
                book_id,
                revision: "rev-1".into(),
                page_index: 10,
                block_index: 0,
                start_offset: 0,
                end_offset: 4,
                selected_text: "越界页".into(),
                note: String::new(),
                color: "yellow".into(),
            },
            AddHighlightInput {
                book_id,
                revision: "rev-1".into(),
                page_index: 0,
                block_index: 0,
                start_offset: 5,
                end_offset: 2,
                selected_text: "倒置偏移".into(),
                note: String::new(),
                color: "yellow".into(),
            },
            AddHighlightInput {
                book_id,
                revision: "rev-1".into(),
                page_index: 0,
                block_index: 0,
                start_offset: 0,
                end_offset: 1,
                selected_text: "   ".into(),
                note: String::new(),
                color: "yellow".into(),
            },
            AddHighlightInput {
                book_id,
                revision: "rev-1".into(),
                page_index: 0,
                block_index: 0,
                start_offset: 0,
                end_offset: 4001,
                selected_text: "字".repeat(4001),
                note: String::new(),
                color: "blue".into(),
            },
            AddHighlightInput {
                book_id,
                revision: "rev-1".into(),
                page_index: 0,
                block_index: 0,
                start_offset: 0,
                end_offset: 2,
                selected_text: "正文".into(),
                note: "注".repeat(2001),
                color: "red".into(),
            },
        ] {
            assert!(add(&db, bad).is_err());
        }

        // 隐藏节点不可读取/写入/删除高亮，删书后级联清理
        let kept = add(
            &db,
            AddHighlightInput {
                book_id,
                revision: "rev-1".into(),
                page_index: 0,
                block_index: 0,
                start_offset: 0,
                end_offset: 2,
                selected_text: "保留".into(),
                note: String::new(),
                color: "blue".into(),
            },
        )
        .unwrap();
        let conn = db.connect().unwrap();
        conn.execute(
            "UPDATE nodes SET node_type='IGNORED' WHERE id=?1",
            [node_id],
        )
        .unwrap();
        drop(conn);
        assert!(list(&db, book_id).is_err());
        assert!(remove(&db, book_id, "rev-1", kept.id).is_err());

        let conn = db.connect().unwrap();
        conn.execute("DELETE FROM comic_books WHERE id=?1", [book_id])
            .unwrap();
        let remaining_rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM book_highlights", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining_rows, 0);

        let _ = std::fs::remove_dir_all(dir);
    }
}
