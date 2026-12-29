# M²Shelf

**MORI MEDIA SHELF**

[简体中文](./README.md) · [日本語](./README.ja-JP.md) · [한국어](./README.ko-KR.md)

M²Shelf is a Windows app for local anime, movies/TV, comics, ebooks, doujinshi and artbooks. Add a folder on a local drive, removable drive or mapped NAS, then browse, search, play and read your collection.

## Features

- Multiple libraries with recursive and incremental scans. Recognize folders or individual files; smart mixed recognition also organizes books into series, standalone books and categories. Drop folders on All Resources to add libraries, and update a library path after moving it.
- Poster and list views, cross-library browsing, poster density slider with `Ctrl+wheel` zoom, media, multi-tag include/exclude (AND/OR) and unbound filters with dismissible filter chips, and sorting. Search and list filtering support CJK Pinyin, initials, Traditional/Simplified equivalence and space-separated multi-term AND matching across names, filenames, multilingual Bangumi titles, notes, screenshots and starred project files, with filters for library, media type, binding, watch/read status and file format, plus a `?` shortcuts help dialog.
- Automatic or manual Bangumi matching within each library's media type. TMDb supports movies and TV series with the default service or a personal token. It handles bilingual titles, years, season/episode information and common release filenames, with original-language posters. Correct bindings, display names and covers manually.
- Custom tags, named favorites, watch/read status and batch editing. Hide or restore individual items, and choose which libraries appear in All Resources. Review matching and cover issues on the organization page.
- Workbench with Notes, Screenshot Gallery and Project Files. Edit work notes or add multiple local folders to manage Markdown notes with outline, find & replace (`Ctrl+F` / `Ctrl+H`), focus reading, double-click quick paragraph editing, open in the system default external editor with auto-sync, word count, `[[Work]]` wiki links and clickable timestamps that jump to video playback. Add local screenshot folders to browse in original aspect ratio, star, tag, filter by aspect ratio, compare two images side by side, copy images, drag copies out, and auto-link shots from managed mpv sessions. Browse project folders read-only (with sidebar pinning), subfolder expansion, Space quick look (images, PSD, video frames, PDF, text), file stars and notes, built-in mini audio player queue playback, sorting with folders first and PSD first under Type, double-click or Enter to open, and batch drag-out.
- Open videos in the system default or a custom player. Anime details separate main episodes, specials, CDs and other videos, track episodes and jump to the first unwatched item. Sync episode changes and second-level resume with mpv, or resume and track progress with MPC-HC / MPC-BE. Stream CDs and project-folder audio continuously in the bottom mini player with CUE sheet tracks, LRC lyrics and album covers. Browse attachments and reveal files in Windows Explorer.
- Built-in comic and text readers with progress, bookmarks, text highlights and next-volume reading. Recently opened holds up to 30 entries with All/Video/Book filtering and removal.
- Persistent local covers and background thumbnails, with progress and retry controls in Settings. PDFs can use the first page as a fallback. Choose covers from local files, workbench screenshots and project files, available online candidates or book pages.
- Light, dark and system themes; Chinese, English, Japanese and Korean; unified breadcrumb navigation and responsive wrapping tabs; remembered window size and position, sorting, filters and browsing position.

## Reading

Image folders, CBZ, CB7, PDF, EPUB, TXT, MOBI and AZW3. Supported images: JPG, JPEG, PNG, WebP, GIF, AVIF and BMP.

- Comics and PDF: single/double pages (comics support single-cover spread offset with `O`), horizontal paging, continuous scrolling, Webtoon, tap-zone paging and zoomed drag pan, reading direction, zoom, fit, background colors and fullscreen; large PDFs and long-strip comics load on demand.
- Text: paged/scrolling reading, contents (automatic chapter outline for TXT), horizontal/vertical writing mode, local installed system font selection, size/weight, line and paragraph spacing, content width and margins.
- Text books, PDFs, workbench notes and quick look share multiple reading color skins; PDF skins style only chrome and margins by default without altering comic/artbook artwork colors, with an opt-in page color tint for text PDFs.
- Page thumbnails for comics and PDFs; built-in contents for PDFs; in-book search and four-color text highlights (savable to work notes) for text books and PDFs with a text layer.

MOBI/AZW3 supports unencrypted MOBI6/KF8. DRM, ordinary ZIP, RAR and 7Z are not supported as built-in books.

## Download

**Windows x64**

- [Download the latest release on GitHub Releases (Installer / Portable ZIP)](https://github.com/Undermori/M2Shelf/releases/latest)
- [View all releases](https://github.com/Undermori/M2Shelf/releases)

Extract the complete Portable ZIP before running `M2Shelf.exe`. The database, settings and default cache use Windows application data. Replace the complete payload when upgrading an older five-file Portable build.

Check for updates in Settings, or download the installer or Portable ZIP manually.

Microsoft Edge WebView2 Runtime is required. SmartScreen may warn about an unknown publisher.

## Local data

Source media stays read-only. The app stores its index, display names, bindings, tags, favorites, history and settings in its own SQLite database, and covers in its cache. Back up and restore collection data and manually chosen covers from Settings.

Bangumi/TMDb queries and cover downloads need a connection. Local browsing and reading do not. Media files are not uploaded, and no media server or cloud account is required. Video playback uses an external player. Online streaming, transcoding and cross-device sync are not provided.

## Development and documentation

Tauri 2 · Rust · React 19 · TypeScript · Vite · SQLite

```powershell
npm ci
npm run tauri dev
```

Run `npm run check` and the Rust gates in [AGENTS.md](./AGENTS.md). Build Windows releases with `scripts/build_windows_release.ps1`.

- [Windows development and builds](./docs/WINDOWS_DEVELOPMENT.md)
- [Release process](./docs/UPDATE_RELEASE_PROCESS.md)

## Author

[森下Undermori · Bilibili](https://space.bilibili.com/2903441)
