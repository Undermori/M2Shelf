# M²Shelf 当前项目上下文

## 2026-12-29 公开发布 0.5.23

`v0.5.23`（`c92f1a40f2ac2865dcaa70ddfaf477ea9520c9a3`）的 Windows x64 安装包与 Portable 由 GitHub Actions（Run `52430637704`）构建，两项产物均通过 GitHub 官方 Sigstore attestation 校验。经所有者通过加密密钥 U 盘离线签名后，已公开发布 `M2Shelf-Setup-0.5.23-x64.exe`（`13a85578be66e9bc9d5cd6f9ad4cfe16bcd8285acb57ac698d0c2e341a2fae50`，12,487,717 字节）、`M2Shelf-Portable-0.5.23-x64.zip`（`62d5dc2e5262e6e3c0467434f9add505607be207d3e7eaf1c9e96ecf982db85f`，16,776,038 字节）与 `latest.json`（`881601568cf3cc00d7a5efff8f571ac75ebe436e9b1a24afa35b5e4fe01fe1b5`，7,172 字节）至 `Undermori/M2Shelf` Release（ID `501805693`）；经随包 `M2ShelfUpdater.exe`（`146e0d1c0c40a8f0253290f2a0380b96d7fd40a136090f0ddf43c68eba9309cf`）`verify` 验签通过，公开 `/releases/latest/download/latest.json` 返回 `0.5.23`，四语 README 与个人博客介绍文档已同步更新。

## 2026-12-26 0.5.23 版本准备：阅读器交互、中文检索、续播/试听、笔记联动、Typora 校对工作台与 CB7 支持（schema 40）

- **版本号与发布说明同步**：同步升级 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json`、`tools/portable-key-tool/Cargo.lock` 至 `0.5.23`，并新增四语发布说明 `docs/releases/0.5.23-notes.json`。
- **数据库与备份迁移（schema 40）**：新增 `src-tauri/migrations/0040_reader_highlights_and_playback_resume.sql`（创建 `book_highlights` 与 `media_playback_positions` 表及索引）；`src-tauri/src/db.rs` 接入迁移、`m2_match` SQLite 自定义函数与 `batched_search_hydration` 兼容；`src-tauri/src/collection_backup.rs` 升至 `SCHEMA = 40` 并保留 `32..=39` 历史备份暂存升级；`tools/smart-mixed-shadow` 与 `scripts/validate_project.py` 同步适配 schema 40。
- **Rust 原生模块与受控依赖**：
  - `src-tauri/Cargo.toml` 新增 MSRV 兼容依赖 `pinyin = "0.11"`、`sevenz-rust2 = "0.20"`（MSRV 1.85，匹配项目 `rust-version = "1.88"`）并为 `rusqlite` 开启 `functions` feature。
  - `src-tauri/src/cjk_search.rs`：实现简繁映射、拼音全拼/首字母/多音字展开、空格多词交集匹配并向 SQLite 注册 `m2_match(text, query)`。
  - `src-tauri/src/text_books.rs` 与 `comic_reader.rs`：保留 TXT 8192 字节稳定分段不变，提取中英文章回标题作为可读目录章节。
  - `src-tauri/src/text_reader_settings.rs`：新增 `writing_mode`（`HORIZONTAL` / `VERTICAL_RL`）与 `custom_font_family` 持久化校验，通过 Win32 GDI `EnumFontFamiliesExW` 枚举系统字体（`list_system_fonts`）。
  - `src-tauri/src/book_highlights.rs`：实现 `list_book_highlights`、`add_book_highlight`、`delete_book_highlight` 及只读跨作品聚合查询 `collect_topic_dossier`（最多 30 部可见作品，单快照汇总笔记、划线与关联截图）。
  - `src-tauri/src/free_notes.rs`：新增 `open_free_note_external`（校验已登记笔记根、防重解析点及 `.md` 后缀后调用 `open_with_default_application` 移交 Typora 或系统默认编辑器）。
  - `src-tauri/src/mpv_ipc.rs`：扩展 `launch_at`、`list_playback_positions`、`clear_playback_position`，mpv 托管会话通过 `time-pos`/`duration` 节流写入续播位置并在 >=90% 时自动清理；支持 MPC-HC / MPC-BE `/start {ms}` 启动与本机 `127.0.0.1:13579/variables.html` 进度轮询。
  - `src-tauri/src/audio_preview.rs`：实现 80 MiB 有界只读音频读取（`read_audio_preview`），单快照验证节点可见性、Root 包含、Windows 句柄路径与音频扩展名白名单；`src-tauri/tauri.conf.json` CSP 新增 `media-src 'self' blob:;`。
  - `src-tauri/src/comics.rs` / `comic_reader.rs` / `search_filters.rs`：新增 `.cb7`（`archive_pages_cb7_file`、`read_cb7_entry`）内存按需只读支持与路径/条目数/大小防炸弹校验，保持普通 `.zip` 附件语义。
- **前端界面与交互模块**：
  - PDF 皮肤解耦：`src/lib/readingSkins.ts` 新增 `loadPdfPageColorAdapt` / `savePdfPageColorAdapt`（默认 `false` 且带无 `localStorage` 内存兜底），更新 `DocumentReaderPage.tsx`、`WorkspaceQuickLook.tsx` 与 `textMessages.ts`。
  - 阅读器操作与排版：新增 `src/hooks/useReaderPointerNav.ts`，扩展 `ComicReaderPage.tsx`（`coverPageAlone` + 快捷键 `O` + 热区翻页/抓手平移）、`DocumentReaderPage.tsx`（竖排/字体、PDF 轻量 `PdfTextOverlay` 文本层与划词高亮直通工作台笔记/复制引用）、`TextReaderControls.tsx`、`EpubContent.tsx`、`PdfReaderCanvas.tsx`、`SettingsPage.tsx`。
  - 检索、筛选与书架密度：新增 `src/lib/cjkMatch.ts`、`src/lib/posterDensity.ts`、`src/components/PosterDensityControl.tsx`，改造 `CollectionStateProvider`、`CollectionFilters.tsx`、`PosterGrid.tsx`、`AllResourcesPage.tsx`、`BrowsePage.tsx`、`FavoritesPage.tsx`、`SmartMixedBrowser.tsx`。
  - 续播、试听、笔记联动与工作台界面对齐：新增 `src/lib/audioPlayer.ts`、`src/components/CdsTrackPanel.tsx`、`src/components/MiniAudioPlayer.tsx`、`src/components/ActiveFilterChips.tsx`、`src/components/WikiLinkSuggest.tsx`、`src/lib/noteProofread.ts`、`src/lib/typoraSnippets.ts`、`src/components/NoteFindReplaceBar.tsx`、`src/components/NoteScriptMetricsBar.tsx`；改造 `MediaFileList.tsx`、`DetailVideoTabs.tsx`、`RecentlyWatchedPage.tsx`（最近打开分类过滤）、`markdownDoc.ts`、`MarkdownDocumentView.tsx`、`MarkdownEditorTools.tsx`、`NoteReadingToolbar.tsx`、`NoteReferenceDrawer.tsx`、`ScreenshotStudio.tsx`、`PrivateNote.tsx`、`UnifiedNotesStudio.tsx`、`WorkspaceFiles.tsx`、`App.tsx` 与 `tabs.css` / `workspace-files.css` / `workbenchStudio.css` / `workbench-v2.css`（面包屑统一 `>` 且修复双斜杠、全站页签自动换行去横滚条、项目文件与截图画廊添加入口移至侧栏标题行 `+` 并统一“添加”文案、截图画廊展开侧栏去重下拉框、笔记侧栏图标统一）；同步更新四语 README 与 `docs/releases/0.5.23-notes.json`、`docs/releases/v0.5.23.md`。

## 2026-12-13 公开发布 0.5.21

`v0.5.21`（`41a74ac0db8ab18f9313ad3bc6e45344a5807d79`）的 Windows x64 安装包与 Portable 由 GitHub Actions（Run `49088690336`）构建，两项产物均通过 GitHub 官方 Sigstore attestation 校验。经所有者通过加密密钥 U 盘离线签名后，已公开发布 `M2Shelf-Setup-0.5.21-x64.exe`（`bfc7b0f785fba92ddbfd3bd1008e65a3a1c8bef6c5cfea79e5c0b889ec0f5036`，12,028,682 字节）、`M2Shelf-Portable-0.5.21-x64.zip`（`f7b9417b90bcab456db04fb98d69dfb7bf6ec1fe09f2a7368f55628a14b8e93e`，16,113,345 字节）与 `latest.json`（`7014c85f79777bef7f2b7b619e1f463c949655037957fa3d3ed615523cf8a6a0`，4,776 字节）至 `Undermori/M2Shelf` Release；经随包 `M2ShelfUpdater.exe verify` 验签通过，公开 `/releases/latest/download/latest.json` 返回 `0.5.21`，四语 README 与个人博客介绍文档已同步更新。

## 2026-12-13 0.5.21 版本准备：大体积 PDF 按需渲染与电子书阅读器修复（schema 39）

- **Rust 快速 PDF 解析与有界读取**：新增 `src-tauri/src/pdf_fast.rs`（`FAST_PDF_THRESHOLD_BYTES` = 2 MiB，按需 `Seek` 读取 xref 表/流、页数、Outlines 与封面画像，超长条漫裁剪顶部 2:3 封面）；`ebooks.rs` 与 `comic_reader.rs` 复用有界句柄池减少大文件高频重开，并修复 `db.rs` 与 `ebooks.rs` 的 Clippy 警告。
- **前端离屏 PDF 渲染引擎**：新增 `src/lib/pdfRenderEngine.ts`（`MAX_PAGE_PROXY_POOL = 12`、`MAX_TILE_CACHE_COUNT = 48`、`MAX_TILE_CACHE_BYTES = 384 MiB`）与 `src/components/PdfReaderCanvas.tsx`（2048px 切片高度与离屏位图挂载，`PAGED` / `SCROLL` / `WEBTOON` 三模式及长条漫自动识别 `isTallComicPage`），配合 `ComicReaderPage.tsx` 与 Range 分片读取实现大体积 PDF/条漫稳定流畅阅读。
- **EPUB / MOBI / AZW3 修复**：更新 `EpubContent.tsx`、`EpubIllustration.tsx`、`DocumentReaderPage.tsx`、`ebooks.rs`、`kindle_books.rs` 与 `textPosition.ts`，解决分栏定位、目录嵌套与 KF8 SVG 插图渲染问题。
- **0.5.21 发布文档同步**：更新 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json`、`tools/portable-key-tool/Cargo.lock` 至 `0.5.21`，新增 `docs/releases/0.5.21-notes.json` 与 `docs/releases/v0.5.21.md`，并同步更新四语 README 与相关测试。

## 2026-11-26 视觉细节与护眼阅读皮肤升级（本地源码 / schema 39 保持）

- **标签裁切与角标重设计**：`src/styles/ui-polish.css` 将 `.user-tag-pill` 与 `.type-pill` 从 `text-box: trim-both cap alphabetic` 中移除；`src/styles/workspace.css` 调整 `.user-tag-pill` 行高与垂直内边距（18px 盒高），并将网格 `.cover-frame > .system-tag` 重做为带 `1px` 细高光描边与磨砂半透底的微标牌；`BookPosterCard.tsx` 为 `series` 卡片补齐 `is-container` 类名，配合 `::before` 森下红竖条统一标识系列卡片。
- **系列后缀统一**：`src/lib/format.ts` 抽出 `appendSeriesSuffix` 并解除 `nodeDisplayTitle` 对 `bindingTitle` 的限制（保留 `manualDisplayName` 原样优先与去重逻辑）；同步接入 `SmartMixedBrowser.tsx`、`AllResourcesPage.tsx` 与 `ComicDetailPage.tsx` (`LogicalBookDetail`)；更新 `src/lib/format.test.ts`。
- **多皮肤护眼阅读体系**：新增 `src/lib/readingSkins.ts` 与 `src/components/ReadingSkinPicker.tsx`（7 套成熟色板 + `APP` / `ORIGINAL` / `CUSTOM`，带 `showLabels` 名称显示及 `READING_SKIN_CHANGE_EVENT` 跨视图同步），扩展 `src-tauri/src/text_reader_settings.rs` 校验白名单与测试、`src/types/textReader.ts`、`src/types/readerFeatures.ts`、`src/lib/freeNotePreferences.ts`（`NoteTypography.skin`）及四语字典（`src/lib/textMessages.ts`、`src/lib/workbenchV2Copy.ts`）；各阅读入口实现单一职责与零重复：在 `ReaderShell.tsx` + `DocumentReaderPage.tsx` 顶栏拆分为独立「皮肤」「笔记」「设置」三面板，`TextReaderControls.tsx` 移除皮肤控件并保留皮肤重置，`NoteReadingToolbar.tsx` + `PrivateNote.tsx` + `UnifiedNotesStudio.tsx` + `FreeNotesStudio.tsx` 顶栏单列 `🎨` 皮肤按钮与 `T` 排版解耦，`WorkspaceQuickLook.tsx` 接入文本/PDF 预览皮肤，`SettingsPage.tsx` 「语言与外观」分组（保持 7 个 `settings-section-body`）提供全局联动；`ui-polish.css` 与 `workspace.css` 统一拉齐设置页全部标签与辅助说明文字规范（14px/600 主标、14px/400 标签、12px/400 次级提示）。测试位于 `src/lib/readingSkins.test.tsx` 与 `DocumentReaderPage.test.tsx`。

## 2026-11-24 统一笔记架构重构与工作台/阅读器健壮性收口（本地源码）

- **统一笔记工作空间与工作台顶栏重做**：
  - 新增 `src/components/UnifiedNotesStudio.tsx` 并在 `src/pages/OrganizePage.tsx` 直接挂载：彻底移除旧版 `WorkNotesStudio` 与 `已有笔记 | 全部作品 | 文件夹笔记` 三重作用域切换（停用 `m2shelf.notes.scope.v1`，启用 `m2shelf.notes.active.v2` 跨挂载持久化最后激活的作品/自由笔记）；新增零数据全幅欢迎舞台与按需弹窗 `WorkNotePickerModal`（支持全库与媒体类型筛选，不再于左侧长期占位）。
  - `src/pages/OrganizePage.tsx` 与 `src/styles/workbenchStudio.css` 将工作台 `<h1>` 改为 `.sr-only` 无障碍标题，`.studio-switch` 重构为 40px 无套盒纯底线页签（森下红 2px 伪元素下划线、移除 Tab 冗余 `aria-controls`），`.notes-studio` 高度适配紧凑顶栏；`src/components/PrivateNote.tsx` (`StudioNoteEditor`) 扩展 `headerLeading`、`extraTools`、`extraMenuItems` 与 `.is-unified-editor`，配合 `src/styles/workbench-v2.css` 实现本地 Markdown 与作品笔记 100% 对称的单行 42px 文档顶栏、`.wb-unified-format-strip`、以及预览干净态底栏自动隐藏；四语文案新增于 `src/lib/workbenchV2Copy.ts`（`notesWelcomeTitle` / `notesWelcomeDesc` / `localNotesSection` / `workNotesSection` / `pickWorkModalTitle` / `searchAllNotes` / `newMarkdownNote`）。
- **多本地笔记文件夹管理、目录树、路径指引与安全删除（2026-11-24 增强）**：
  - 后端 `src-tauri/src/free_notes.rs`、`commands.rs`、`lib.rs` 与 `workbench_watcher.rs` 扩展 `free_notes_directories` JSON 设置键（零迁移保持 schema 39，同步维护旧 `free_notes_directory` 兼容主目录），将 `validate_root_key` 升级为多根 `resolve_root_by_key` 路由；新增 `list_free_note_folders`、`add_free_note_folder`（排重与防父子嵌套重叠）、`remove_free_note_folder`（仅解绑不删盘，兼容离线目录移除）、`open_free_note_folder` 与 `delete_free_note_folder`（拒绝根目录、显式栈深度检查重解析点/敏感路径/有界条目后再逐项安全删除）；`workbench_watcher.rs` 监听全部有效本地笔记文件夹。
  - 前端新增 `src/lib/freeNotesTree.ts`（嵌套目录树构建、跨分隔符实时路径预览与非法/保留名校验、有界折叠记忆），`freeNoteSessions.ts` 扩展 `setFreeNoteActiveRoots` / `removeFreeNoteSessionsForRoot` / `removeFreeNoteSessionsInSubfolder`，`PrivateNote.tsx` 新增 `clearPrivateNote`；重构 `UnifiedNotesStudio.tsx`、`SettingsPage.tsx`、`OrganizePage.tsx`、`knowledgeSearch.ts`、`CommandPalette.tsx`、`SearchPage.tsx`、`workbenchV2Copy.ts`（并纳入 `codexI18nConsistency.test.ts` 四语门禁）与 `workbench-v2.css`，实现侧栏多文件夹目录树、右键/悬停快捷删除、新建/重命名实时磁盘路径预览与编辑区普通路径文本面包屑。
- **自由笔记安全图片、外部只读 Markdown 与共享渲染**：
  - `src/lib/markdownDoc.ts` 与 `src/components/MarkdownDocumentView.tsx` 扩展 `safeLocalMarkdownImage` 与 `LocalMarkdownImage`，按二进制魔数（PNG/JPEG/WebP/GIF/BMP）创建受控 Blob URL 并在切换/卸载时立即 `revokeObjectURL`，外链图片仅输出屏蔽提示芯片而绝不渲染 `<img>` 或发起联网请求。
  - `src-tauri/src/free_notes.rs` 强化 `read_note_bytes` 重解析点/文件句柄检验、`create_new(true)` 独占创建、`MAX_SCANNED_ENTRIES = 12_000`（6s）扫描预算与 `truncated` 返回标记，并新增 `read_note_asset`（目录内相对图片读取）和 `read_external_file`（只读独立外部文件）。
- **窗口位置恢复与后台队列**：`models.rs` / `window_state.rs` / `lib.rs` 扩展 `WindowSize` 可选 `x`/`y` 坐标与 `WindowEvent::Moved(_)` 监听，`resolve_window_placement` 基于全部 `MonitorPlacement` 判定当前或兜底显示区；`video_preview.rs` 改为固定 2-worker 有界队列（24）与 180s 失败路径冷却（最多 512 项）。
- **并发 CAS 与交互可靠性**：
  - `src-tauri/src/workspace_files.rs` 与 `WorkspaceQuickLook.tsx`、`WorkspaceFiles.tsx` 增加 `meta_updated_at` 乐观锁及 `WORKSPACE_META_CONFLICT` 错误映射，新增单事务 `batch_update_starred` 命令；`list_virtual` 改为按项目根数量均分扫描配额，`sort_entries` 修复 `TYPE` 降序 `.psd` 在 `.psb` 前；`WorkspaceFiles.tsx` 实现 2D 方向键几何焦点同步、`> 100` 项拖出提醒；`PdfPreviewStage` 停止吞异常并提供重试。
  - `src-tauri/src/screenshot_gallery.rs`、`ScreenshotStudio.tsx`、`ScreenshotCompareModal.tsx` 新增 `set_screenshot_starred` 原子标星，灯箱同步外部修订变化而不覆写草稿，双图对比拆分左右状态防泄漏与失败重试。
  - `src/lib/knowledgeSearch.ts` & `src/pages/SearchPage.tsx` 实现按选定 `source` 按需检索、识别真实错误并呈现/跳转自由笔记与星标项目文件；`ComicReaderPage.tsx` & `DocumentReaderPage.tsx` 拦截失败退出提供「重试并离开 / 仍然离开」。
  - `src-tauri/src/commands.rs`、`src-tauri/src/lib.rs` 与 `src/lib/api.ts` 同步增加 `set_screenshot_starred`、`batch_update_workspace_starred`、`read_free_note_asset`、`read_external_markdown_file`（四语 UI 与报错位于 `workbenchV2Copy.ts` / `workspaceCopy.ts`）。

## 2026-11-23 笔记升级实现与验证边界（本地源码）

共享解析位于 `src/lib/markdownDoc.ts`，React 渲染位于 `MarkdownDocumentView.tsx`，编辑辅助与模式偏好位于 `MarkdownEditorTools.tsx`；`PrivateNote` 不再反向依赖 `FreeNotesStudio`。查找按模型可见文本偏移生成 React mark 节点，不直接替换 DOM。稳定块 ID、唯一标题 ID 与块内偏移用于重读及阅读位置恢复。

`freeNoteSessions.ts` 按 `rootKey + relativePath` 持有草稿和串行保存/读取代次；`FreeNotesStudio` 使用共享会话、当前筛选引用和列表/正文请求代次，退出编辑及变更目标前校验 flush 结果。`NotesLifecycle` 统一作品/文件夹笔记原生关闭守卫；App 的导航、历史、标题栏重载与 F5/Ctrl+R 路径等待保存，设置页更换目录也先刷出笔记。浏览器 beforeunload 只能同步阻止和启动保存，不能保证操作系统强制结束或用户强行放弃未保存提示时恢复草稿。

`FreeNotesStudio` 和工作台 `WorkNotesStudio` / `PrivateNote` 共用阅读工具与快捷键识别：Ctrl+\、F11、Alt+Shift+Z、Alt+Z 同时支持 event.code / event.key，正文 textarea 可切换专注，input 和模态弹窗受保护。工具栏包含清晰图钉、图标文字按钮及窄容器折叠，作品笔记也接入大纲、查找、阅读排版和专注布局。`OrganizePage` 通过 `m2shelf.notes.scope.v1` 恢复 saved/all/folder 范围，明确 request.target 优先；自由笔记模式与作品笔记分开存储，首次默认 preview，原有根身份、最后笔记与滚动恢复继续使用现有有界偏好。

`freeNotePreferences.ts` 在独立 WebView localStorage 键 `m2shelf.freeNotes.reading.v1` 保存排版、固定笔记（最多100）、最近笔记（30）、最近根（20）和阅读位置（50）；不新增数据库表、AppSettings 字段或依赖。原生目录 canonical identity 摘要随 listing/document 返回，全部单文件笔记 IPC 必须携带 expectedRootKey，目录切换和操作共用 lifecycle 锁。非 UTF-8 标记 `readOnly/encoding`，后端拒绝非 UTF-8 与空 revision 覆盖；文件名后缀判断使用安全字符边界。

`workbench_watcher` 将工作台 active 意图与 running 线程分离，空配置激活后首次登记目录可启动，notes 根优先占用最多60个监听槽。返回工作台主动对账，`wasInactiveRef` 保留首次挂载不重复安排 160ms 对账的保护。`tauri.conf.json`、`window_state.rs`、页面根最小尺寸及 `validate_project.py` 统一为 560×520；窗口恢复测试覆盖两个单独低于下限的维度、恰好下限、DPI 转换及工作区收缩。仅 main capability 提供 `core:window:allow-set-always-on-top`；置顶为两类笔记共享的本进程会话状态，失败保持原状态。海报源 URL、缩略图、框尺寸、滚动与 content-visibility 契约未修改。

此前可靠性轮次的验证记录为 `NOTES_READING_UPGRADE_20261123.md`，其中描述的限制和替代检查属于当时环境。本次修复通过 TypeScript、rustfmt、6 项窗口状态测试及 96 项非迁移结构检查；快捷键矩阵、保护条件、模式默认值、四语键一致性、CSS 解析及原生 JSON 另经直接断言。完整 Rust 套件为 552 通过、6 失败、17 忽略：两项既有 mpv named-pipe 测试 ConnectTimeout，四项 Portable 事务测试因临时文件原子替换拒绝访问（os error 5）失败。移除 screenshot_gallery 重复 allow 属性、借用 Path 比较及等价折叠 PSD 匹配分支三项机械修正后，严格 all-targets Clippy 及 3 项 PSD/有界 JSON 读取定向测试通过；不改变文件校验、事务或解码语义。Vite/Vitest/浏览器进程创建受 EPERM 限制，完整 Python 校验的临时 SQLite 阶段受权限限制，因此不能宣称完整门禁或渲染验收通过；本轮未进行真实 Windows WebView、副屏和置顶验收。版本、schema、依赖锁、图标与签名/发布状态保持。

## 2026-11-21 工作台 Studio V2、实时自动同步与独立文件夹笔记（本地 0.5.19 / schema 39）

- **数据库与迁移**：新增 [0039_workbench_studio_v2.sql](file:///d:/MS/src-tauri/migrations/0039_workbench_studio_v2.sql)（`workspace_file_meta` 及星标索引）；`collection_backup.rs` 升至 `SCHEMA = 39` 并支持 32–38 历史备份暂存升级；`tools/smart-mixed-shadow` 兼容 schema 25–39。
- **Rust 原生模块（零新增依赖）**：
  - `psd_preview.rs`：只读提取 PSD/PSB 的 `8BIM` 缩略图与有界 Raw/PackBits 合并预览及画布元数据。
  - `video_preview.rs`：只读调用 Windows Shell 原生 `IShellItemImageFactory::GetImage(SIIGBF_THUMBNAILONLY)`（隔离 STA 线程、2 并发限制与 6 秒超时）提取 MP4/MKV/MOV/WebM 等视频真实预览帧，自动修复全零 Alpha 并并入 `workbench_cache`。
  - `workbench_clipboard.rs`：纯 Win32 FFI `CF_DIB`（32-bit bottom-up BGRA）复制位图至 Windows 剪贴板。
  - `free_notes.rs`：独立笔记文件夹配置与 `.md` / 子文件夹原子 CRUD，带受保护源根/应用目录/系统路径/重解析点隔离与 CAS 修订冲突检测。
  - `workbench_watcher.rs`：按需启停的 Win32 目录变更监听器，350ms 防抖推送 `workbench-fs-changed`（`files` / `gallery` / `free-notes`）。
  - 扩展 `workspace_files.rs`（Flat View 递归列举、虚拟视图 `STARRED`/`RECENT_PROJECTS`/`SEARCH`、单文件星标/备注/标签、PSD 缩略图缓存与预览、`encoding_rs` 文本预览、PDF 2 MiB 分段读取、批量拖出 `drag_sources_batch`、剪贴板复制、封面读取）、`screenshot_gallery.rs`（`list_filtered_v2` 未关联/无标签/横竖方图筛选、`target_links` 聚合查询、剪贴板复制、封面读取）与 `cover_selection.rs`（`apply_from_bytes`）。共通过 190 项前后端命令契约校验。
- **前端界面与交互**：新增 `WorkbenchContextMenu`、`WorkspaceQuickLook`、`ScreenshotCompareModal`、`DetailWorkbenchLinks`（含 `WorkCoverPickerModal`）、`FreeNotesStudio`（含安全 `SafeMarkdownPreview`）与 `NoteReferenceDrawer`；改造 `OrganizePage`（3 态笔记导航 + 右侧参考抽屉）、`PrivateNote`（外部插入与编辑/分栏/预览模式）、`WorkspaceFiles`（可折叠导航栏、PSD 缩略图、Flat View、多选批量拖出与操作条、Space QuickLook、右键菜单、子目录关联入口常驻、静默实时同步）、`ScreenshotStudio`（可折叠文件夹栏、未关联/无标签/比例筛选、双图并排对比、右键菜单、灯箱 `S`/`C`/`F` 快捷键、实时监听刷新）、`CommandPalette`（纳入自由笔记与星标文件）、`WorkDetailPage` / `ComicDetailPage`（工作台关联入口）、`SettingsPage`（缓存与维护内新增独立笔记目录配置，保持 7 个分组）及 `App.tsx`（按需启停监听器 + `sessionStorage` 重载位置恢复）。

## 2026-11-16 公开发布 0.5.19

`v0.5.19`（`f6a16c1e80197692eee9c25cdeb6991e03dfc865`）的 Windows x64 安装包与 Portable 由 GitHub Actions（Run `43854382521`）构建，两项产物均通过 GitHub 官方 Sigstore attestation 校验。经所有者通过加密密钥 U 盘离线签名后，已公开发布 `M2Shelf-Setup-0.5.19-x64.exe`（`393e04a642f4225a72017686927fe64fb9f9fc532f6edfec9d446d9195391784`，11,589,866 字节）、`M2Shelf-Portable-0.5.19-x64.zip`（`43df505130ae44fe5d1500c9839abf11d0242e9734264bcd8414daa200255e05`，15,408,722 字节）与 `latest.json`（`05cc893834380590716d754dc487f50cff9f384f141fdad226cc4e68fceaa8d5`，3,415 字节）至 `Undermori/M2Shelf` Release；公开链接重下并以随包 `M2ShelfUpdater.exe verify` 验签一致，`/releases/latest/download/latest.json` 返回 `0.5.19`，四语 README 与个人博客介绍文档已同步上线。

## 2026-11-16 Round 12（本地 0.5.19 / schema 38 保持）

Rust 后端于 `models.rs`、`db.rs`、`commands.rs`、`lib.rs` 与 `collection_backup.rs` 新增 `workbench_sort_files` / `workbench_sort_gallery` / `workbench_sort_notes` 独立设置键及 `get_workbench_sort_preferences` / `update_workbench_sort_preference` IPC，并复用 `read_setting_value` / `write_setting_value` 辅助函数纳入安全备份键；38 个历史数据库迁移保持不变。

前端 `App.tsx` 为工作台三视图接入并发安全队列 `changeWorkbenchSort` 与启动加载，并在 `restorePreviousNavigation` 及子目录跳转路径中确保用户最新排序不被历史快照覆盖；`OrganizePage`、`WorkspaceFiles` 与 `ScreenshotStudio` 接入双向持久化回调，同时移除 `directoryViews` 对项目排序的局域覆写。

交互与视觉稳定性：`WorkspaceFiles` 引入细粒度 `entryActionLocks` 与 `foldersReady` 脱离 `locked` 全屏禁用，取消“已交给系统默认软件打开”/排序切换多余 Toast 及底部 `openHint` 提示并统一文件夹与文件为单击选中、双击/Enter 进入或打开；`workspace_files.rs` 类型排序在 `FOLDER` 置顶后固定将 `PSD`（`.psd` 先于 `.psb`）排在第一类型；`ScreenshotStudio` 引入 `starringIds` 并发锁、`silentRefresh` 关闭刷新通道及 `autoScan` 变更指纹校验；`Icon.tsx` 新增矢量 `star`；`workspace-files.css`、`workbenchStudio.css`、`gallery-round8.css`、`motion.css` 统一 `36px` / `13px` 度量、`.view-toggle`、基线底线 Tab、中性选中态并取消 `opacity: 0` 全屏透明闪变。所有验证证据汇总于 `ROUND12_REPORT_20261116.md`。

## 2026-11-16 Round 11（本地 0.5.19 / schema 38 保持）

`screenshot_gallery` 的 list/locate 共用 MODIFIED/NAME/SIZE 及方向参数，默认 MODIFIED DESC，以同方向 ID 消除分页同值不稳定；无迁移。`ScreenshotStudio` 通过串行 flush 与代次保护合并最新草稿，普通输入 450ms 防抖，离开等待保存；失败草稿保留供重试。

`workbenchThumbCache` 独立调度四路工作台图像请求，160 项 / 48MiB 的保留缓存以源种类、身份、修订和尺寸模式作为键；活动引用和未完成 decode 不提前撤销 URL。视口观察器提前 480px 请求并释放离屏引用。`workbench_cache.rs` 只从缩略图读取进入，按需创建数据库目录下 `cache/workbench`，4000 文件 / 256MiB、单项 4MiB；Windows 祖先目录句柄固定、重解析点与三类源根交叠检查、校验摘要和有界 LRU 清理均保留。失效/不可写安全回退为原有受检源读取。Triangle 与 JPEG q90/快速 PNG 替代工作台 Lanczos/慢编码，未修改主库海报缓存。

`toast.ts` 提供应用统一回执事件，App 持有 ToastStack；通知为 feature-detected manual popover，旧运行时保留固定定位回退。原生 dialog 打开时通知区域进入当前 dialog，普通模态隔离与焦点循环包含通知按钮。定时器分别 3500/5000ms，鼠标/焦点共同暂停。`PrivateNote`、`HiddenNodesDialog`、`CollectionBackupSettings`、工作台画廊/项目/笔记导出均迁移了操作回执。

`libraryDrop.ts` 将拖入建库限定至全部资源顶层，`LibraryDropImport` 同时检查模态及请求代次，避免异步路径验证跨页后触发旧建库。版本、38 个旧迁移、依赖锁、公钥与图标保持；完整证据见 `CODEX_ROUND11_REPORT_20261116.md`。

## 2026-11-16 Round 10（本地 0.5.19 / schema 38 保持）

`App` 的导航快照增加侧栏来源与工作台位置；各栏目的最后现场与顶层快照分离。父级导航查找已有历史项，逐次popstate到目标序号，保持前进栈；弹窗草稿继续拦截。详情/资源列表恢复仍读取当前SQLite数据并保留代次保护。工作台、设置访问后常驻，隐藏工作台不被其他栏目的旧快照重置；项目目录保留有界会话筛选状态，列表就绪后恢复滚动。

`WorkspaceFiles` 根导航合并、字面父路径、网格/列表共用排序；`ScreenshotStudio`前台静默刷新使用300ms防抖、2.5秒节流、串行登记文件夹处理和代次校验，失败保留已展示内容。mpv通过已确认IPC执行expand-path展开特殊目录，沿用UTC毫秒、即时会话与5秒心跳证据。

`workspace_drag` 以无新依赖COM ABI提供CF_HDROP，typed命令在只读根/路径/revision/句柄校验后交给主STA，最多100项，DoDragDrop只传COPY=1。前端共享7px指针手势只接入工作台两处。原生结构与安全测试不启动阻塞真实OLE。实际外部软件接收未纳入合成验收。

截图与项目缩略图改为透明底原比例contain，明确替代下文Round9的cover策略。多选使用单一按钮焦点、同步对勾和柔和底色；鼠标模态不绘制outline，键盘focus-visible与forced-colors保留。绑定标题与外链图标垂直居中。

全软件品牌强调色、主按钮、破坏性/确认弹窗按钮与核心警示统一采用森下红（Morishita Red）：`--logo-red: #a13436`、悬停 `#8f2d30`、纯白文字 `--on-brand: #ffffff`。亮暗主题均遵守；严禁使用高明度浅粉红 `#ef9290` 作为暗色确认按钮或核心警示色。错误正文可以使用独立、可读的语义文字色。

本轮不增加依赖或迁移，不改变0.5.19/schema38；完整门禁、视觉矩阵、无凭据未签名本地交付及其边界以 `CODEX_ROUND10_REPORT_20261116.md` 为准。

## 2026-11-16 Round 9（本地 0.5.19 / schema 38）

新增 `workspace_files` 原生模块与 `0038_workspace_files_and_mpv_shots.sql`：项目根登记、只读直接子项浏览、面包屑、受限位图缩略图和校验后的默认软件打开/定位均通过 typed Tauri commands。项目目录不进入媒体扫描和作品计数；`notes_export` 将其纳入禁止写入范围。收藏备份结构检查保留旧 schema 的原结构校验并支持迁移到 38。

媒体、截图与项目根共用 `read_only_source_paths` 写入保护：笔记/收藏备份导出和封面缓存路径均拒绝这些源目录，项目导入也拒绝与现有封面缓存互相包含。智能书库影子适配器支持 schema 25–38，未来 schema 仍拒绝；其夹具使用实际 0038 迁移验证兼容性。

`mpv_ipc` 仅从本应用管理、PID 和索引身份已验证的会话记录播放时间窗与截图目录，保留随机管道、原字面媒体路径参数和有界读取。`screenshot_gallery` 在导入/刷新与显式自动匹配时使用当前未独立绑定截图、稳定源修订和唯一证据写入关联，并返回按播放/标题来源划分的真实计数。

工作台新增 `WorkspaceFiles` 与四语资源；三个面板常驻并以 `hidden` 切换。项目网格与列表共用目录结果，命令面板可定位已登记目录。画廊卡片调整为 16:9 cover，灯箱保持 contain；扩展名恢复按钮移到添加行。版本配置同步为 0.5.19，依赖不增加。核验、构建和限制以 `CODEX_ROUND9_REPORT_20261116.md` 的最终实测记录为准，以下版本说明保留为历史记录。

## 2026-11-16 Round 8（本地 0.5.17 / schema 37）

`knowledgeSearch` 对原搜索、`list_work_notes` 与 `list_screenshots` 独立有界聚合；`openStudio` 用真实类型目标和一次性请求串接 App/详情/工作台。`notes` 在现有表上完成排序和单快照导出，`notes_export` 仅接受有界 `.md`，复用安全路径和原子替换检查；无新 migration 或 WebView 文件权限。

`screenshot_gallery` 新增批量命令与精确标签过滤、按ID定位页；批量最多100个ID，校验源revision及note/tags/star/ownTarget后在Immediate事务修改。`ScreenshotStudio` 保持48张分页，跨页灯箱复用同一编辑器并拦截脏草稿，读取/Blob预算保持。`floatingPanelPosition` 为 Select/Filters/WorkPicker 提供共享视口几何，ContextMenu/BatchContextMenu保留既有焦点生命周期。`ShortcutHelp` 使用原生modal dialog，阅读器、App和窗口菜单识别原生modal，避免后台快捷操作。

新的专项测试和合成浏览器证据位于 Round 8 输出；本地无凭据构建按任务单的独立流程执行，未使用要求生产令牌的公开发布包装器。报告区分合成浏览器、Rust/SQLite和真正Windows WebView验收。

## 2026-11-16 Round 5（本地 0.5.17，schema 37 保持）

`DetailVideoTabs` 接收原索引分区的 CDs 文件、文件夹和原操作回调；音乐视频与附件在同一个 tabpanel 呈现。`WorkDetailPage` 删除下方独立 CDs 区块并修正仅 CDs 的空态，资源去重、视频统计及所有原始身份保持。Rust 增补合成 SQLite 详情载荷回归，不更改生产 IPC。

`tabs.css` 是全部资源、详情与工作台页签的共同视觉来源；删除 `ui-polish.css` 中 Round 4 的灰框、计数方块、双底线、utility 边框和设置窄列覆写，同时清理其他样式中的重复页签规则。共享圆角为 4/6/10px，常规字重为 400/500/600，集合工具栏统一 36px。窗口栏、侧栏、设置、菜单、弹窗和阅读器沿用语义主题与原功能边界。

工作台使用单行编辑器底栏、受控可搜索作品弹层、全部文件夹管理入口、16:10 contain 画廊、独立星标按钮和灯箱快捷保存。`workbenchStudio.css` 按组件职责整理为单一来源。备注继续共用 CAS 草稿与 flush，截图使用原有有界读取、revision、Blob 清理和 schema 37。

本轮是无私密输入的本地未签名重建；版本、依赖锁、图标、更新公钥和 Portable 八文件契约不变。完整门禁、视觉证据、归档校验及原生验收限制见 `CODEX_ROUND5_REPORT_20261116.md`。下面 Round 4 的独立 CDs 呈现及页签视觉由本节替代。

## 2026-11-16 工作台重构（本地 0.5.17，schema 37）

`OrganizePage` 保留既有导航目标，界面统一为工作台，使用 `studioMessages` 和 `workbenchStudio.css`。旧 `BookCatalogueStudio`、`WorkbenchHealthStudio`、旧工作台消息与样式已移除。`StudioNoteEditor` 与详情 `PrivateNote` 共用内存草稿、原生 `private_notes` 和 CAS 修订；`list_work_notes` 在 SQLite 快照中按可见真实 NODE/BOOK 身份筛选并分页，返回标题、所属库和备注时间，不枚举媒体磁盘。

增量迁移 0037 添加截图夹/图片轻量元数据及私人笔记更新时间索引，不复制笔记正文、不创建另一套作品身份。`screenshot_gallery` 原生模块承担目录授权、扫描、图片签名/尺寸/修订/打开句柄归属校验、有界二进制读取和原图定位；写入只发生在应用数据库。前端 `ScreenshotStudio` 使用分页、可见区加载、双读取队列及 Blob 释放，和海报管线独立。旧 schema 32–36 备份继续按原结构校验后升级至 37。

`video_presentation` 增加 `CDS` 分类，扫描与逻辑归属共享音乐目录规则；`cdResources` 对已有详情载荷分区去重。`DetailVideoTabs` 顺序为 MAIN / SPS / CDS / OTHER。设置恢复默认使用 `videoExtensions` 的八项常量，并通过测试核对 Rust 默认值。

本轮仅本地未签名构建，版本保持 0.5.17，依赖、图标、更新公钥与 Portable 八文件契约保持。实际门禁、浏览器合成数据矩阵、打包校验和验证边界见 `CODEX_ROUND4_REPORT_20261116.md`。下方旧三页签实现说明仅保留为历史记录。

## 2026-11-15 第三轮巡检与有界扫描（本地源码）

`WorkbenchHealthStudio` 接入 `OrganizePage` 第三个 Tab；通过 `listRoots()` 刷新持久化的 `scanHealth.changes`，复用现有海报缓存 API 和 App 的扫描/隐藏内容回调。没有新增 scanReport 命令或统计存储。媒体类型来自现有枚举；书籍目录与问题队列共享所选 Root。异步刷新、缓存轮询与失败详情均有代次及卸载保护，磁盘统计仅在初次、刷新或缓存任务结束时读取。

视频的 `scan_directory` 和漫画/电子书共用的 `ComicScan::directory` 采用 Enter/Finish 显式栈。`player::test` 保留每流 8192 字节上限，Windows 通过 `PeekNamedPipe` 读取已可用字节，停止标记/总截止时间让读取线程退出；两路输出共享 150ms 收束，终止后的进程回收不阻塞调用。`useModalFocus` 新增默认开启的可选激活参数，支持常驻隐藏/重复打开组件。`ToastStack` 独占计时并处理外部撤销焦点项，App 保留四条上限及按 ID 撤销。

入口 HTML 声明 light/dark，主题 CSS 明确原生控件色系并保留标准滚动条与旧 WebKit 降级。扩展名错误、通知区域及健康页新增文案均提供四语。版本、schema、依赖和签名契约不变；验证与真实环境边界见 `CODEX_ROUND3_REPORT_20261115.md`。

## 2026-11-15 第二轮修复与馆藏工作台（本地源码）

`OrganizePage` 现在提供问题指标筛选、多选治理及 `BookCatalogueStudio`，复用原生问题/提醒、匹配、封面、智能目录和带 revision 的纠偏 API。新消息集中在 `workbenchMessages`，样式沿用共享主题并位于 `workbench.css`。异步读取按请求代次提交，操作期间防止重复写入；目录纠偏保持 Root/原索引身份和原有事务校验。`useModalFocus` 处理自定义弹窗的焦点、Escape/输入法和背景隔离；菜单保持普通按钮语义并按实测尺寸避开窗口边沿。

`collection_backup` 增补向后兼容的 journal 封面代次字段，持久化候选终态后才改变内存阶段，失败回到受校验恢复。`comics` 扫描通过同一个已验证只读句柄调用归档/文档索引；`library_relocation` 按资源附件身份区分单图片文件与核心图片目录。`portable_update` 的 JSON 读取在实际句柄上核验路径、长度并限流。阅读进度/书签命令拒绝缺省或空 revision；通用播放器入口复核当前索引与可见性。四个单项/批量分类入口成功后撤销 raster、file lease 和 reader 代次，海报响应也拒绝旧代次完成。

版本、schema、依赖、迁移、图标与更新信任根保持不变；无签名、打包、安装或发布。完整门禁、合成测试、浏览器矩阵和未覆盖的原生边界见 `CODEX_ROUND2_REPORT_20261115.md`。

## 2026-11-11 公开发布 0.5.17

`v0.5.17`（`15213d5177e16ac00d878ca9d217f42025d3fbc1`）的 Windows x64 安装包和 Portable 由 GitHub Actions 构建并验证来源。经所有者 USB 签名后发布两个包及 `latest.json`，公开文件重新下载后与签名产物一致，稳定更新入口返回 0.5.17。四语 README 已同步下载链接。

## 2026-11-11 本地 0.5.17 界面与搜索修复

局部集合筛选框按 Enter 只保留当前页筛选，不再跳入全局搜索；侧栏、窗口菜单和命令入口的主动全局搜索保持。全部资源、资源库、收藏夹及待整理的其他过滤逻辑和导航快照保留。

新增最后加载的 `src/styles/ui-polish.css`，只覆盖应用内容及侧栏的共享呈现；复用语义主题 token，未修改全局颜色值。收藏夹/最近打开计数集中在标题旁，附件路径保留到悬停提示，待整理宽窗口操作与条目并排，窄窗口换行。MediaCard、BookPosterCard、SearchResult 复用现有 Icon 组件新增的书本图形。AllResourcesPage/BrowsePage 移除隐式全局搜索回调，其余搜索入口保留。应用清单和锁文件一致升级 0.5.17，schema 仍为 36；没有后端行为、依赖、Skill 或 Windows 窗口栏改动。构建与最终验收见 `UI_POLISH_0.5.17_REPORT.md`。

## 2026-10-29 显示名称及手动 TMDb 剧集入口

修改显示名称预填当前界面实际标题（含当前语言的提供方标题），已有人工名称仍原样优先。保存后用原生返回的显示名称/人工意图局部更新当前卡片、详情及导航快照，再沿原通道重验；保存期间不重复提交或关闭对话框。名称只属于应用数据库，不修改源目录。

资源库右键入口在支持多个提供方时使用共享“搜索并添加/修改绑定”文案，不再误标为仅Bangumi。手动TMDb入口支持真人影视及兼容VIDEO的作品和含已索引视频的CONTAINER系列，排除隐藏Root、书籍、动画绑定及多来源虚拟聚合。系列只使用TV身份；普通作品保留原索引自动判断，并可显式选择电影或剧集以纠正模糊命名。打开已有TMDb绑定时选择原提供方及其类型；电影/TV同号结果不得互相标为已绑定。可选mediaType仅属于手动搜索参数；自动匹配仍传空值、遵守原有类型/年份/精确标题/作品边界。绑定、原语言海报、人工封面、取消和过期快照校验保持。增量迁移0036只替换TMDb写入触发器，使有效TV系列能插入、更新和恢复启用；普通作品仍兼容旧Movie载荷，旧绑定、封面及其他数据不重写。备份schema升至36并严格保留32–35旧备份的原触发器校验和恢复升级；应用版本与凭证不变。


## mpv自然结束及收藏夹提示（2026-10-27，本地0.5.15）

mpv管道接收不能在检测到子进程退出时直接丢弃待读缓冲。接收循环仍立即响应会话取消，退出后先处理管道尾部事件；写查询失败且进程已经结束时也允许读取已有数据，空闲等待/断连仍沿用原退出与重连边界。新增确定性Windows命名管道用例，先等待合成子进程退出再读取其EOF/shutdown消息。

Protocol只为本次文件已通过path/working-directory/time-pos确认的自然end-file/eof发出一次Finished动作，start-file、其他结束原因及重复EOF清除/拒绝旧证据。Session只转发与最后一次已验证索引路径及真实file/owner匹配的FINISHED事件。它只通知界面核对已提交状态，不再写观看记录、增加历史或撤销手动清空；文件级状态仍由原FILE路径及同一数据库事务产生。App、观看控件及卡片沿用既有局部更新和会话代次；退出、错误和未确认文件不冒充播放完成。无秒级续播或自动修改作品收藏状态。

收藏夹删除成功提示在四语言中简化；新建/重命名收藏夹去掉重复眉题。删除收藏夹仍保留确认及原删除动作，使用普通主色按钮、中性提示图标和共享主题边框，不改变媒体或索引行为。实际载荷、自然EOF/清空回归和弹窗矩阵见MPV_EOF_FAVORITES_20261027_REPORT.md。版本/schema、Windows窗口栏、海报和阅读器管线不改；只交付本地未签名测试包。

## 保留现有交互的重复计算削减（2026-10-27，本地0.5.15）

全部资源仍一次返回原目录卡片、穿透作品和书籍两种展示所需的完整数据，不在切换展示方式时增加请求或等待。此前每个聚合作品的进度投影都会重新扫描整个 LogicalWorkIndex 并计算来源分组键；card_progress::Hydrator 现在在同一个读取快照内建立一次 progress_membership_index，以原 is_source/group_key 规则复用成员。不能复用写操作的 membership_index，它的边界不同。单个来源、文件顺序、逐组处理顺序和原有临时文件批量上限保持；预取和详情使用同一份来源计划，省去重复解析。没有新增持久缓存、数据库表或公开 IPC 参数。

MediaCard / BookPosterCard 的状态与进度订阅下沉到原摘要文字对应的子组件；摘要变化不再执行海报的测量、观察器和封面 Hook。BookPosterCover 保留原属性并 memo。CardProgressStore 对所有展示字段相等的确认保留原对象引用、跳过无变化通知，但仍更新快照序号、失效代次及缓存保留顺序。真实变化照常通知。设置页已有共享配置时直接显示原控件，统计和错误处理继续走原通道。播放器事件原有 FILE 过滤保留，不宣称本轮新加了该行为。

启动仍在配置、侧栏和初始全部资源就绪并提交后显示窗口；不新增加载页、逐卡片补状态、滚动卸载图片或样式变化。版本/schema/扫描/匹配/播放器/阅读器/更新协议不变。本地前后对照、原生合成回归及交付边界见 PERFORMANCE_PRESERVATION_20261027_REPORT.md；不是私人资源库或干净 Windows 虚拟机验收。

## 资源库侧栏切换（2026-10-27，本地0.5.15）

动画库切换的另一个热点在 browse_library_snapshot：校验父节点曾加载完整活动元数据；卡片进度即使已有来源身份缓存，也仍需构造全部来源文件DTO和来源摘要后才能命中。现在父节点只查所属Root；card_progress::Hydrator::library_nodes通过episode_watch::PresentationReader的Root索引代次直接命中纯身份行，再批量读取本次SQLite快照的已看键。代次复用schema25已有的book_organization_state.revision（触发器覆盖所有媒体Root的节点/视频/Bangumi写入），结合数据库身份、当前Root、节点/视频/绑定数量以及TMDb当前行，保护跨Root移出和未被旧触发器覆盖的TMDb变化。缺少代次行回退流式索引摘要。未命中回退原归属/解析，并在同一个4096项/32MiB缓存中记录入口；按拥有的内存计量，省去大系列的缓存大小JSON序列化。进度、修改签名、历史和用户状态不缓存。无schema、扫描、前端布局、窗口栏、版本或海报传输变化。

最终本地 V3 已通过 430 项 Rust、312 项前端测试及两种实际 Windows 载荷的隔离回归。10,400 视频系列再次切回中位数约71→33ms；183卡片库约98→91ms，首次收益较小。启动与详情另做对照，没有新增初始加载屏；海报滚动与状态首帧保持。准确样本、限制和未签名包见 `LIBRARY_SWITCH_20261027_REPORT.md`，不能把热缓存收益说成所有首次切库瞬开。版本与发布状态不变。

## 整体流畅度与详情单快照（2026-10-27，本地0.5.15）

本轮以此前目录提速包为基线，测量真实点击到观看控件可用，而不只测标题出现。`get_node_detail` / `get_work_detail` 在 blocking worker 的同一 SQLite 快照内返回原完整详情及可选 `episodeWatch`；共享归属图、已取文件和卡片 Hydrator，避免详情出现后再启动第二个初始观看查询。书籍响应仍保持原阅读详情。前端首帧使用内联观看值，元数据/mpv/重试继续重验；请求携带进度代次，旧响应不能盖掉新确认。

原4096项/32MiB纯身份行LRU改为按来源作品的当前索引证据复用，系列可以复用子卡片已解析的季集身份。完整来源/文件证据、Root路径与识别模式、展示模式及“整个集合是否只有一个文件”仍参与键；不参与身份的活动时间、计数与卡片摘要不再导致重复解析。修改签名和文件名从当前快照重建，真实观看状态每次仍读SQLite；没有另建进度表或缓存观看值。保持原文件顺序、来源ID、独立版本、聚合目标及原完整事务校验，并与未缓存解析逐项比较。

封面尺寸观察器共享 ResizeObserver 的批量 border-box 结果。等宽海报网格在一次提交中只测一个真实封面宽度，立即为同网格的已准备封面建立正确尺寸地址；这个临时测量在微任务结束即丢弃，不跨提交猜尺寸，不在每张卡片挂载时重复强制布局。无来源占位图不测量。只有固定高度视频行允许浏览器跳过离屏内容布局，全部DOM保留；有变动日期/时长的行沿用原布局。封面框保持原布局及原img/src，不应用离屏内容跳过，以免缩短浏览器图片预取范围。零位置的新目的地在插入新DOM之前复位，非零历史位置仍在目标提交后恢复。方向导航使用已知恢复位置建立基线，不在提交时读scrollTop。视频/漫画已确认详情在异步导航期间保留并设为inert，返回工具栏可用；相同目的地重选也取消旧导航请求。

Windows窗口栏、版本、schema、封面磁盘格式/档位/后台任务、扫描和匹配行为不改。研究来源、前后指标、隔离原生验收与本地未签名交付见 `SMOOTHNESS_STABILITY_20261027_REPORT.md`；未用私人数据库或媒体替代合成验收。

## 目录打开与卡片摘要批量投影（2026-10-26，本地0.5.15）

状态首帧保持D82。进一步移除每卡片的完整观看操作快照：PresentationReader在同一SQLite读快照里复用来源证据、季号和文件解析，按作用域批量读取真实已看键，只计算展示计数；不为海报计算修改签名、失效记录或最近播放文件。临时解析上限20,000项，集合以32个视频卡片一组构造临时DTO；不是前端分批补显示。修改/清空/mpv仍用原完整快照和校验。

Hydrator预取当前卡片拥有的视频，记录已查询的空节点，避免同一读请求重复空查询。普通详情及单Root目录摘要使用load_for_root_detail，归属图只读当前视频Root；跨Root作品聚合保持原全局边界。纯身份投影另有进程内4096项/32MiB预算LRU，键为完整当前索引DTO、展示模式及Root路径/识别模式的摘要，来源排序确定；不保存已看状态，不代替文件打开校验。每次查询仍读取当前快照中的观看键，锁失败回到原算法。原命名解析器、书籍批量统计和D81海报传输不改。没有新增数据库字段、持久摘要缓存、加载屏或UI布局变化。当前验证、目录点击计时与本地未签名包见FOLDER_LATENCY_FULL_AUDIT_20261026_REPORT.md。

## 状态首帧修复（2026-10-26，本地0.5.15）

发现前轮只改变摘要常驻/订阅，首次挂载仍由CardProgressStore每16项异步补查，导致状态晚于卡片。现通过原生Hydrator在集合的SQLite快照内附加可选MediaNode.cardProgress；全部资源含原文件夹/聚合/编辑来源/智能书库、库内browse、收藏、最近、搜索和详情子卡片均覆盖。书籍复用带anchor的原拥有边界CTE，每500个Node批量统计；视频复用归属图和共享populate_owned_video_files，不为摘要构造无关资源或活动展示。Browse及收藏读取放到blocking worker；不新增schema或持久摘要表。

api在返回响应前同步接收摘要，CardProgressStore以请求代次/顺序抵御过期响应；已挂载值不受4096项非活动LRU淘汰，前端代次随导航载荷保留以便重新校验旧快照。原card_progress的16项命令保留给兼容/失效重验，不承担正常首帧加载。手动勾选、清空、mpv和阅读事件的原身份与安全边界保持；D81封面链路不改。

本地包及原生首帧/滚动/跨媒体证据见WATCH_STATUS_FIRST_PAINT_20261026_REPORT.md。版本0.5.15/schema35不变，无提交、推送、签名、发布或覆盖安装。只用隔离合成数据验收，不宣称用户私人库已复测。

## 原生封面传输修复（2026-10-26，本地0.5.15）

主展示通过 `lib/posterResource.ts` 与 `poster_resource.rs` 使用 `m2poster` 的受限索引图片地址，替代 `useCoverDataUrl` 内的Base64传输、JS解码队列和128图片字节LRU。hook名称和兼容命令保留。`usePosterThumbnailSize` 首次测量后才发出正确尺寸请求；`PosterImage` 保留单个img、原生lazy调度和同步解码，先确认比例再显示。同一身份升级档位不换元素，滚动不移除src；观察器仍用于优先级和缺失PDF准备。

Windows自定义协议不能依赖HTTP缓存命中；原生有32 MiB/4096条编码图片LRU、4096条派生文件租约及四路有界读取，后者复用SQLite连接和已验证缓存作用域。`PreparedPosterReader` 只找已存在派生图；`PreparedPosterFile` 每次读取仍做规范路径/重解析/校验和/图像上限校验。Book快速查询共享原 `cover_identity_conn` 的修订/索引校验，不改变阅读。未命中回到原poster_cache生成/原图/PDF兜底，后台检查点与磁盘配额不变。选封面和绑定变更以相关Node/Book代次失效；缓存/Root变化清理原生状态并阻止旧任务回填。源目录仍只读，无schema、依赖、主题、布局或版本变化。

本轮以同一合成SQLite和512个真实扫描的图片漫画目录，对安装与便携载荷验证首次进入及未限速往返滚动；同时检查首屏对比和跨媒体原生回归。最终数据、包哈希与限制以 `POSTER_RESOURCE_20261026_REPORT.md` 为准；旧的本地包和正式资产保留。本轮没有提交、推送、签名、发布或覆盖安装。

## 自查修复与常驻进度（2026-10-26，本地0.5.15）

视频分页与观看身份共用每个来源的标题证据，先保护已确认的来源标题，再判断附加内容标记，避免Special/Bonus等标题词误判。每个来源只解析一次；分页中的显式S/E证据直接复用media-parser现有语法的轻量投影。普通直属/分碟文件若既有语法探针已排除季集标记，直接归正片；存在标记及其他嵌套命名仍保留原语义解析，季0及附加内容优先。不增加扫描或持久详情缓存。

`NodeDetail.videoSections` 采用稀疏偏差表：缺省直属文件为MAIN、缺省嵌套文件为OTHER，只传不同于缺省值的分类，文件列表和原始ID仍完整返回。分页与首播选择使用相同缺省语义，兼容旧的完整分类表；不能把缺省项当成缺失视频。

按用户补充，SPs现在使用独立FILE身份，保留手动勾选、双击标记、清空与mpv同步；不混入正片季集编号。系列观看投影包含本系列及未忽略后代作品，保留原文件和所有者身份，相同季集编号在不同子作品中分别计数；普通系列的单集写入不得跨所有者scope传播，聚合作品仍保留经过验证的跨版本关联。系列清空沿用原单事务和快照校验；正文目录/子作品归属不改变。SPs分页不逐行重复目录名称，完整路径与来源仍保留。

主页摘要不再受海报滚动观察器控制：页面卡片主动请求，最多16项/批、单请求在途，连续批次没有人为等待。摘要按真实Node/workView身份常驻复用，最多4096条小型内存记录；刷新时保留已确认值，成功勾选/清空和观看快照直接更新对应摘要。读取失败不缓存为“无进度”，有界重试后停止，离开再返回可重新尝试。

海报沿用原持久派生与128项/32MiB URL缓存。相同图片不因元数据key变化而重挂载；有界读取槽内预解码，只有128项尺寸元数据，没有第二份图片缓存或Canvas/Bitmap重绘。已准备图片及浏览器解码命中可在首帧显示，保持原包含/裁切判定与真实错误处理。队列以零边距共享观察器标记实际可见优先级，可见请求先于旧的屏外队列，仍保持四并发及排队任务完成；网格提前3000px预热、4200px保护，三种观察状态取并集避免异步交付顺序导致误释放。退出请求保留区不清除已显示图片，直到精确LRU项真正淘汰才释放屏外引用。缓存原件的无关节点时间戳不再触发重读，真实封面修订准备期间保留当前图片。

本地验收完成：295项前端、417项Rust、10项独立parser测试通过；15项既有专用/外部测试保持忽略。最终安装器和便携载荷在隔离合成库的900×640/1280×800原生WebView通过，包括8组mpv切集及两份载荷的实际SPs自动勾选。180本地封面在约6000px/s上限的首次及往返滚动无可见空白帧；同库1000文件详情中位耗时从107.70ms降为91.79ms，前轮保留包为88.78–89.62ms。未测试任意速度零I/O或真实私人库；完整证据、截图及本地未签名包见 `SELF_AUDIT_FIXES_20261026_REPORT.md`。版本/schema/Windows窗口栏不变，未提交或发布。

## 路径向导、视频分页与集合卡片（2026-10-26，本地0.5.15）

添加资源库显示完整所选路径及独立“更改…”操作；路径编辑预填当前值，取消或确认后保留尚未创建的媒体类型、识别模式及自动关联选择。编辑期间暂停原向导的焦点管理，避免双重模态；实际创建仍经过原生路径验证。

视频作品及系列详情通过 `video_presentation` 对已有归属文件投影为正片/SPs/其他视频，复用结构化季集、补充目录及分碟证据，不重新枚举磁盘或修改扫描分类。已有SPs目录、NCOP/NCED/CM和第0季进入补充分页；普通直属/可确认的分碟与季集保留正片，无法确认的其他嵌套视频保留独立分页。每个拥有的视频只显示一次，独立子作品仍保持原边界；原始文件ID、播放、定位及观看身份不变。切页仅改变本地展示状态。顶部播放在无续播记录时优先正片，已有最新勾选续播规则保留。

全部资源与库内浏览共用 `CollectionFilters`，将标签及观看/阅读状态收进“筛选”；已选数量可见，关闭后条件保持，提供清除和逐层Escape。全局搜索页面继续保留五个显式条件。海报标题最多两行并保留完整悬停提示，标题与副信息间距2px；副信息使用共享正常文字色。海报比例、缩略图读取及缓存不变，标签仍在原固定元数据行。

`card_progress` 在SQLite只读快照中返回真实进度；视频复用详情的逐集身份，书籍复用已有阅读位置及归属。WebView只为可见卡片合并请求，单批最多16个、单请求在途，256项内存缓存及代次保护；不把播放历史猜成完成，不新增持久进度表。局部标记、清空及阅读保存使摘要失效。卡片显示未开始、看到n/n或已看完，书籍使用对应阅读文案；手工已完成状态继续有效。新原生命令置于blocking worker；不恢复逐卡片全库详情载荷。

最终本地安装/便携载荷均用隔离合成库通过原生WebView验证；本轮不变版本、schema、Windows窗口栏或正式发布资产。回归范围与限制见根目录 `COLLECTION_REFINEMENT_20261026_REPORT.md`。

## 资源库展示开关与同步提示修复（2026-10-26，本地0.5.15）

侧栏资源库右键可“不在全部资源中显示”或恢复；文件夹图标切换为隐藏图标。schema35新增 `library_all_resources_visibility`，以Root外键保存展示偏好，默认可见，删除Root时正常级联清理。只在All Resources的普通目录、聚合作品、书库逻辑分类/散书、书籍卡片及识别提示投影中过滤。跨库同作品保留可见来源的海报/数量，操作仍携带完整逻辑作品快照，详情与原聚合写入边界不变。搜索、库内浏览、收藏夹、最近打开、扫描、匹配与索引不受影响；隐藏不是忽略或禁用库。32/33/34备份先按原schema独立验证，再正常升级；35备份保留该偏好。

原收藏状态控件统一称“观看 / 阅读状态”，筛选默认项为“全部状态”，收藏夹命名及数据不变。私人笔记标题按用户最终修正改为“笔记”；自动保存、冲突与失败处理保持。播放器路径下新增mpv进度同步推荐说明，不恢复自动检测或内置选项。

mpv退出前可能先关闭IPC；同步器等待进程退出，仍运行时有界重连并重新订阅属性。连接/文件/结束/失败事件携带会话ID，旧会话与正常结束不弹失败；真正超时、断连、数据或保存错误分别提示。重连同一文件不覆盖手动清空。Windows窗口栏不改；减少详情横线的预览已获用户确认：所有媒体及系列详情共用笔记/进度工具栏，展开笔记保持在整行下方；绑定与文件分组使用留白，仅保留表头分隔线。

## 自定义mpv切集同步（2026-10-25，本地0.5.15）

当前明确选择的CUSTOM播放器为 `mpv.exe`/`mpv` 时，通过本次启动独享的随机Windows命名管道接入官方JSON IPC。仅观察已开始播放的文件和切换事件，不读取终端文字、不扫描来源、不生成播放列表、不写mpv配置。系统默认及其他自定义播放器仍只传原始媒体路径，不自动探测安装位置或运行版本探针；mpv自身的脚本/播放列表行为保持。

管道服务PID必须等于本次启动的子进程。读取使用现有Tokio版本的有界异步管道、超时和大小限制，数据库写入放在blocking worker。新播放会取消旧会话的同步，但不关闭旧播放器；app退出后不继续后台跟踪。候选路径只在当前Root索引查找，未知/远程/隐藏/已重定位来源忽略，不打开任意回传路径。基于最新逻辑归属复用原观看身份，在单事务记录标记及最近活动；首文件不重复计算启动历史。相同一次文件加载只记录一次，因此手动取消/清空不会被时间事件反复覆盖。

原生事件 `mpv-playback` 回传会话生命周期及文件/所有者ID或具体失败原因。当前详情仅重读观看快照，海报、文件表和滚动位置保留；全局集合在后台更新。双击标记与mpv回传竞争时接受已经确认的结果。仅同步文件级位置，不新增秒级断点、媒体完成率或内置播放器。无法连接时保留普通播放和手动标记，并显示四语言提示。

## 观看进度同步与状态搜索（2026-10-25，本地0.5.15）

视频详情的观看快照支持真实作品及系列直属文件，独立子作品仍保留原归属，不为系列展开独立内容。勾选、取消及清空只更新局部快照；成功播放后在后台更新最近打开和全部资源，不重载当前详情。观看摘要显示“已经看到：文件名”，记录最后一次勾选的有效文件；顶部播放优先此文件，没有标记则保持原先首项顺序。双击成功启动后标记，单击播放保留原行为。

`clear_episode_watch` 在一个 IMMEDIATE 事务内重新验证详情/成员/状态快照，只重置当前有效身份；不删除来源、笔记、收藏状态、历史未解析记录或其他作品。最后勾选信息来自既有 `episode_watch_states` 的来源及更新时间，无迁移或新进度表。

搜索中的封面状态入口替换为收藏状态（含想看/想读、进行中、已完成等），仍保留五项筛选。状态条件进入 Node/Book/视频命中 SQL 后再 LIMIT，使用同一 SQLite snapshot、显式 Node 状态优先及原后代归属；旧 cover API 条件保留兼容。绑定栏扩大至13/14px文字、20px图标和36px操作，使用共享主题。Windows窗口栏及版本不变。

## 详情按钮与播放器选项（2026-10-25，本地0.5.15）

详情操作区按钮与状态选择器高44px，播放/阅读入口加宽并使用全局主按钮配色；更换封面等沿用全局次按钮样式。文件行播放、阅读与已看控件提供36×36px点击区域，已看圆标保留较轻的22px视觉尺寸；观看状态加载前即预留操作列。播放器设置按“系统默认播放器→使用自定义播放器→路径”排列，只调整显示顺序，已选模式、保存路径、测试和启动逻辑保持。Windows窗口栏不变。

## 紧凑媒体库布局（2026-10-25，本地0.5.15）

内容区采用独立的 `src/styles/collection-layout.css`，沿用共享语义主题和系统字体。全部资源、各资源库、收藏与最近打开共用更紧凑的海报和文件表；海报仍保留固定比例、双行标题及固定元数据行。侧栏库名采用单行，完整路径保留在 tooltip 和无障碍名称中；主导航固定可见，只有资源库列表独立滚动。

视频、书籍和系列详情统一为小幅缩小的海报、标题/来源/数量、操作栏、单行绑定信息和折叠笔记。完整路径仍可查看；文件表保留子目录来源、进度和修改时间。资源管理器、改名、标签等原操作集中在既有更多菜单，绑定搜索、更改、重试及清除入口保留。视频顶部“播放”复用原启动回调并指向现有文件表顺序的首个直接文件（没有时为首个拥有的子目录文件），不宣称恢复外部播放器位置；单击不改变已看状态。书籍未打开时可从顶部开始阅读，有进度时继续沿用原续读选择。

Windows 窗口栏、菜单、拖动区域、主题/语言入口及原生窗口按钮保持。样式不作用于窗口栏或阅读器；扫描、匹配、索引、缓存、导航和数据模型不变，版本/schema 不变。

## 详情与阅读交互统一（2026-10-25，本地0.5.15）

资源库Browse不再显示扫描变化统计条；扫描记录、设置诊断和后台任务保持。漫画/电子书多卷详情去掉每行状态、封面、笔记，集中到hero操作区及hero下方。真实作品/系列使用自身Node元数据；单本作品保留原Book目标，未锚定的逻辑聚合在集中区显式选择真实书籍来源，不伪造Node。视频与书籍的真实CONTAINER系列同样可保存独立状态/封面/笔记，不覆盖子作品或旧卷册记录。筛选优先采用已显式设置的节点状态。

视频文件行双击后，只有播放器成功启动才标为已看；单击播放按钮保持原行为，勾选仍可手动撤销。沿用原来源快照与事务，失败不会显示假成功。

图片/CBZ/PDF从书籍表进入阅读时携带该表的实际顺序。末页继续向前翻或在底部继续滚动直接接到下一本，不再要求卷号连续或另点提示；先完成进度保存，预检及再验证目标，再恢复下一本自己的位置和适用偏好。没有下一本时停止，目标失效或保存失败留在当前本。该路径不重新枚举媒体、不自动改组织关系；文字书及没有明确列表上下文的入口保留保守续卷逻辑。此规则取代下文历史版本的逐行控件和“只有手动勾选”策略。

## 私人笔记操作简化（2026-10-23）

共享 `PrivateNote` 删除“取消”按钮；保留自动保存、保存/重试、清空及失败草稿保护。作品、书籍详情和阅读器共用该组件。本轮不改保存逻辑或数据库结构。

## 书籍详情 UI 对齐（2026-10-23，本地，版本不变）

`ComicDetailPage` 及无独立 Node 的 `LogicalBookDetail` 按动画详情统一展示：单本书的真实 BOOK 状态和封面操作位于 hero 操作栏，私人笔记位于 hero 下方，文件行只保留格式、容量、进度及阅读/显示文件操作。多本目录仍按真实 Book ID 分别编辑，控件置于各行独立区域，展开笔记使用完整行宽；不建立合成父级状态或笔记。Bangumi 区复用 `MetadataBindingPanel`，统计间距和标题类型使用共用详情规则。最小窗口下书籍操作栏自动换行。

本轮不改 Rust、数据库 schema、扫描、阅读定位、封面选择/缓存管线或正式发布资产。实际原生 WebView 验证、截图及同版本本地测试包见 `DETAIL_UI_ALIGNMENT_20261023_REPORT.md`；此前六项增量及其报告保留。

## 0.5.15 六项本地增量（2026-10-23，未发布）

当前本地 schema 34。0033 追加 `private_notes` 和 `book_manual_covers`；0034 追加独立的 `episode_watch_states` 及作用域/来源索引，不改旧迁移和源媒体。私人笔记区分真实 NODE/BOOK，CAS 修订、防抖保存、卸载冲刷和原生关闭保护；现有全局搜索返回原实体及命中摘要。收藏备份导出 schema 34，仍接受经完整结构核验的 schema 32/33 备份，在隔离暂存库升级后恢复；笔记、书籍手工原件及手动分集状态进入同一备份契约。

`next_volume.rs` 在单次索引快照中复用现有书籍归属、SMART 系列、人工覆盖、内嵌元数据及 `comics::book_volume`。只推荐可确定且连续的下一卷；作者目录、缺卷、重卷、版本或绑定冲突均保守拒绝。阅读器先验证目标可读，成功冲刷当前进度和文字设置，再确认归属快照后切换；目标使用自己的位置。正文尾部提示与详情续读共用查询。文字最后章节号不代表正文结束；未确认过实际文字末尾时，详情继续本册。`reader-session` 保持跨册全屏容器，切书不追加重复导航层。

`episode_watch.rs` 以现有作品/聚合来源快照和共享命名解析器构建季集身份；无可靠集号时明确使用文件状态，电影和补充视频不虚构分集。重复压制共享状态，合并集映射多集。手动事务写入与最近播放、作品收藏状态分开，旧快照拒绝写入。来源被替换且身份不再可信时保留旧记录等待确认。作用域/来源批量读取避免逐行 IPC 和全库历史物化。

漫画与 PDF 的 `ReaderPageThumbnails` 共用虚拟侧栏，使用160×240以内、单并发、32项/8MiB的面板生命周期内存缓存；关闭/切书释放URL和任务，不持久化。图片源仍经安全读页；PDF复用当前文档与前台优先串行调度，预览有取消、8秒期限及晚完成清理。既有作品海报、四档缓存和后台队列不参与页面总览。

`CoverSelector` 的短期票据在 Rust 绑定目标及元数据快照，候选只作预览。有效 TMDb Movie/TV 绑定读取各自官方 posters，Bangumi 使用绑定的一张实际图片；图片书页复用安全读取，PDF 按既有范围读取渲染，EPUB/Kindle 仅提供实际内嵌封面。确认后仍写既有手工原件目录，通过原 `poster_cache` 与 `useCoverDataUrl` 定向更新；不改四档、版本、warmup、LRU 或 PDF 首页兜底。`FeatureModal` 通过 body portal 避免列表操作按钮样式污染。BookContextMenu 不扩充。

`LibraryDropImport` 接 Tauri 2 原生 webview 拖放事件，最多 20 个路径逐项经 Rust 验证后，顺序进入原识别向导；可编辑绝对路径，创建、媒体类别、识别模式和匹配策略仍需确认。`Ctrl+K` 复用现有搜索与 App 导航/扫描回调；阅读器、输入、IME 和已有模态不抢焦点。文字阅读器 `Ctrl+F` 按章/页增量查找，保留原 UTF-16/章节/页定位及安全 React 高亮；500 命中、2000 页、20 MiB 文本、30 秒预算，不 OCR，不因查找本身记录进度。

`library_relocation` 在设置中预检完整相对结构、索引大小/时间及最多 32 个内容样本。原位置离线时明确仅按索引核对，不能声称与离线原件完成内容比对。短期计划在单事务内重新校验并映射 Root/Node/Video/Resource/Book/图片页/索引元数据来源路径；保留实体 ID 和个人数据，只重置本库绝对路径扫描基线。命令与扫描生命周期及封面缓存门禁协调，不写或移动媒体。

本轮仅用隔离应用 ID、合成库和合法公开格式样本验收，未读取用户生产索引。最终门禁、实际 Windows WebView 截图、本地包和明确的实测边界以根目录 `IMPLEMENTATION_REPORT.md` 为准；下文是历史轮次记录，不是当前迁移上限。

## 0.5.15 收藏状态、备份恢复和最近打开（2026-10-22，未发布）

当前本地 schema 32：0031 将最近打开独立为 typed NODE/BOOK 活动表，首次只导入最新 30 项，此后移除和清空不再从旧进度/播放历史补回；0032 追加手动收藏状态。默认未设置，作品使用真实 Node，独立书籍使用 ComicBook ID；状态与进度、标签、绑定分离，重扫沿用原身份。全部资源和各资源库共享批量状态快照及适用的筛选，不建立虚拟系列状态或自动完成判断。

`collection_backup.rs` 提供 formatVersion 1 / schemaVersion 32 的 `.m2backup`：SQLite online Backup API 一致性快照，经非敏感设置白名单和 VACUUM 清理，附带有界、已登记的手工封面原件及逐项 SHA-256/长度清单。排除媒体源、自动封面/派生缓存、日志和凭证。恢复只在运行时校验和暂存，确认后重启；恢复子进程先有界等待旧进程退出，再走原单实例锁；在 Database::new 之前原子替换，Committing 中断回到已校验旧库，Completed/RolledBack 终态清理可恢复。离线资源库及索引保留，本机 Credential Manager 和 TMDb 凭证来源保持。新增 manual originals 使用独立的缓存代次目录，旧原件不覆盖，仍走既有海报派生管线。当前格式仅接受完整 schema 32 的本功能备份，拒绝更高或未支持结构。

最近打开复用已有编辑工具栏，提供单项、混合批量和确认清空；书籍卡片在网格/列表统一标题、打开时间、数量。未带时间的普通卡片不增加时间行。设置维护分组增加备份和恢复，不新增顶层导航。验收仅使用合成库和隔离原生应用 ID；详见 `CHANGE_REPORT.md`，本轮不发布或修改公开 0.5.15 资产。


## 文件格式空白项修复（2026-10-22，未发布）

扩展名枚举在 SQL 去重/数量限制前排除空字符串和空白值，SearchPage 同时过滤空白文本，避免无扩展名附件进入格式菜单成为空行。不删除原索引、不更改扫描或无扩展名文件的打开行为；沿用 0.5.15 / schema 30。

## 搜索与侧栏局部调整（2026-10-21，未发布）

按已确认的预览调整正式 SearchPage：输入/搜索在上，资源库和原四项过滤在下方常驻；小窗口按三列折行，清空同时重置库范围但保留关键词，扫描新增上下文仍保留。Sidebar 删除“浏览”分组文字，“待整理”改用共享 Icon 中的 shelf 线条图标。沿用原五项筛选的状态、原查询/API、导航快照和共享 Select；不改原生逻辑、缓存、扫描或版本。

## 0.5.15 四项本地增量（2026-10-21，未发布）

当前本地 schema 30：0029 保存每库最新物理节点扫描差异；0030 保存真实匹配结果及节点/问题类型提醒偏好。28 及以前迁移不替换，原 ID、绑定、手工名称/封面、标签、收藏和阅读状态保持。公开 0.5.15 资产不受本轮本地测试包影响。

- `scan_changes.rs` 仅从扫描范围前后索引读取源修订字段，接入原扫描收尾，非完整范围不确认删除。`ScanChanges` 同时用于资源库工具栏和设置扫描状态；查看新增使用原 SearchPage。
- `search_filters.rs` 与 `Database::search_filtered` 将组合条件放在每类 SQL 的 LIMIT 之前，复用批量 DTO 水合、当前导航和真实扩展名。封面条件按当前本地有效缓存判断，不为检索启动来源读取/网络/生成；新条目须在封面准备完成后刷新查询。
- `organize.rs` / `OrganizePage` 批量读取可操作问题及忽略偏好，使用原 MediaCard 和 App 变更动作。匹配诊断仍由原自动匹配器产生，不因打开页面而扫描或联网；现有有界诊断界面保留。
- `pdf_cover.rs` / `pdfCoverFallback.ts` 为已有 PDF 封面空结果增加按需首页栅格输入。`comic_reader` 保留原封面接口并增加安全 PDF 上下文，复用原分段读取；`poster_cache` 在前台空结果分支记录准备观察，增加输入接头和只读缓存状态检查，旧 source/key/generate/warmup/retry 路径不重写。首次成功后使用原本地四档缓存；PDF.js 不进入有封面的正常请求。

具体四项验收、实际原生截图、旧封面回归对照和本地 Windows 测试包见 `FOUR_FEATURES_20261021_REPORT.md`。只使用独立应用 ID、合成 SQLite 和合成媒体验收，不能将此等同于用户私人库或干净虚拟机验收。


## 0.5.15 本地响应速度优化（2026-10-21）

继续保留 schema 28、版本 0.5.15 及下方全部修复。视频展示使用统一归属模型的轻量加载：取消无分碟节点的标题解析，省去图中每节点的重复递归时间统计；详情仅读取分碟证据和当前作品所需的视频载荷，聚合详情只构造所选组。完整成员/后代快照、独立版本和人工边界保持。全部资源用批量忽略子树替代逐项祖先查询；详情原生命令转至 blocking worker。没有新增持久详情缓存、迁移或前端等待阶段，漫画书籍详情路径不变。

196 项前端测试、343 项 Rust 测试（13 项原有忽略）、135 项项目检查、rustfmt 和严格 Clippy 通过。新增复杂夹具逐项对比轻量与完整索引的物理/聚合详情、文件身份、活动时间、归属、改名/绑定后的状态及 WorkTarget；旧快照在改名后仍被拒绝。前端另验证详情查询期间转到其他作品或设置时，迟到结果不会覆盖新页面。原生开发构建在同一合成库（600 作品、7200 视频、300 历史）各运行三次、实际点击各九次：完整首屏中位数 1303.1 → 1071.5 ms；点击到详情中位数约 158 → 51 ms；聚合查询约 262 → 22 ms。窗口显示时仍有 600 卡片、1 个资源库且加载状态为 0。结果限于合成索引、无真实封面及后台扫描关闭的本机测试，不代表冷启动或私人资料库验收。

本轮忽略记录在 `.tmp/responsiveness-20261021/`；本地交付包为 `bundle/local-performance-20261021-0.5.15/`。不提交、推送、签名、安装或替换公开 Release 和正式签名资产。

## 0.5.15 本地启动优化（2026-10-21）

在下方改名及详情修复工作树上继续，仍为 0.5.15 / schema 28。setup 用封面配置键和 Root 路径查询替代完整设置/带数量 Root 查询；资源库数量、全部资源及最近记录改为原生 blocking worker。按用户随后明确反馈，窗口必须等主题、侧栏及初次全部资源请求结束、React 提交内容后才显示，撤回“提前显示框架再加载资源”的策略。最近记录仍按需读取；封面恢复和既定启动后台工作在显示后排队。保留请求代次、更新健康回执和所有缓存安全校验，并防止较慢的启动响应覆盖新排序与扫描开关。没有修改扫描、元数据匹配、源文件或版本号。

首轮 187 项前端测试、341 项 Rust 测试（13 项原有环境依赖忽略）、135 项项目检查及严格 Clippy 通过。首轮窗口可见中位数 1089.0 → 585.2 ms 只证明已撤回的提前显示策略，不能代表当前完整首屏耗时。修正后 194 项前端测试通过，包含四语言、双主题、等待侧栏/资源、错误时仍能显示及历史按需读取。首轮记录位于 `.tmp/startup-20261021/`；修正记录与包分别位于 `.tmp/startup-ready-20261021/` 和 `bundle/local-startup-ready-20261021-0.5.15/`。不替换公开 Release 或正式签名资产；仅使用隔离合成索引，不访问私人资料库或媒体。

修正后的实际 Windows WebView 以仅审计构建中的转发探针核验真实显示调用：600 个卡片、1 个资源库均已提交，加载状态为 0；随后正常读取 300 条历史。停止并行编译后的三次完整首屏可见耗时为 1070.3 / 1120.1 / 1079.8 ms，中位数约 1.08 秒，不能据此宣称完整首屏获得显著提速，也不是冷启动保证。修正包校验确认最新前端、精确八文件 Portable、安装包载荷一致及原有正式资产保留；审计探针未进入交付包。

## 0.5.15 本地定向修复（2026-10-20）

当前未提交工作树为 0.5.15 / schema 28，版本号保持不变。新增人工名称优先标记并兼容旧改名数据；视频详情的直属/下层视频先于可读附件；阅读统计统一数字样式；两种改名弹窗移除重复眉题。绑定资料、源文件和既有读取/播放边界不变。该工作树与下方已公开 0.5.15 提交及产物应分别理解；本轮不修改远端 Release，本地修复包输出至 `bundle/local-fix-20261020-0.5.15/`。181 项前端测试、341 项 Rust 测试（13 项原有环境依赖忽略）、135 项项目检查及严格 Clippy 通过；智能聚合适配器完整测试通过。合成浏览器场景覆盖四语言、双主题、三种窗口尺寸及视频系列顺序；独立应用标识的实际 Windows WebView 验证了名称保存、重载、绑定保留及视频优先。未访问真实用户索引或媒体；不代表已在用户安装环境覆盖安装。

## 0.5.15 已正式发布（2026-10-11）

已发布提交的源码为 0.5.15 / schema 27；功能沿用下方 0.5.14 开发实现。v0.5.14 已固定到提交 adf79dd8cc56c4cce10eb46ae78b79e830b50ba7，但 Actions 38133148455 在 Rust 1.88 Clippy 常量检查和 Windows TEMP 短路径测试断言处失败，未生成正式候选或 Release，标签保留，不移动或复用。0.5.15 将构建生成的默认服务值声明为只读 static，保持配置行为；Shell 测试核对规范路径与同一文件，兼容 8.3 TEMP 别名，不改变实际 Explorer 调用。CI 每条质量命令现在单独检查退出码，测试失败不能被后续成功命令覆盖。

0.5.15 已正式发布：固定提交 34452c84a3fde5bbd2cc7912ef81c24891787538，Actions 38134908346 全部门禁通过，两个候选的官方来源证明与产物摘要已核验；所有者完成 USB 签名后，由仓库发布脚本再次验签并核对远端 digest。公开资产恰好为安装包、Portable 和 latest.json；重新下载三个资产及固定 latest.json 地址已验证，两个包的 Ed25519 验签通过。默认 TMDb Actions Secret 已经项目所有者授权配置；生产更新私钥未进入 Actions、源码或日常开发存储。

本地与 CI 使用同一固定源码；本地 Rust 1.88 验证为 340 通过、13 项原有忽略，前端 173 通过，仓库检查 135 通过。本地与 CI 两种分发包分别核对版本、图标、八文件集合、源代码许可证包、隐私扫描及载荷一致性。本轮没有执行干净 Windows 虚拟机安装、真实私人资源库升级或最终生产 ID 的图形交互验收；此前隔离原生/浏览器夹具结论仍按各报告限定范围理解。

发布收尾修复仅涉及运维脚本：USB 显式盘符接受裸字母，固定磁盘提示指向显式盘符；发布器兼容 PowerShell 7.5 日期解析，并使用确切 Release ID 核对及恢复完整草稿。恢复仍重跑全部签名、源提交、远端标签、文件锁、说明和资产摘要检查，不重新上传或修改已公开资产。此脚本修复在发布后独立提交，v0.5.15 仍固定到上面的二进制来源提交。


## 0.5.14 / schema 27 开发实现（历史候选）

2026-10-11 当前实现新增共享 `tools/media-parser`、`media_scraper.rs`、`scraper_metadata.rs`、migration 27、TMDb DEFAULT/PERSONAL 原生服务、Movie/TV 命名空间及共享 ReaderShell/普通菜单。稳定旧状态和八文件 Portable 契约保留。0.5.13 公共版本保持不可变；0.5.14 候选未公开；正式发布状态以本文件顶部 0.5.15 章节为准。

用户追加要求取消 mpv 自动检测：只有 CUSTOM/SYSTEM，默认 SYSTEM；旧 AUTO/BUNDLED 解码为 SYSTEM 并保留路径，旧无模式有路径仍为 CUSTOM。检测路径枚举已移除。SettingsPage 使用独立 PlayerSettings 展示，只有主动测试才启动版本探测；输出双管道各限 8192 字节，5 秒超时，版本只取已知前缀，外部配置错误就近提示并可查看原始日志。不内置 mpv，不改变八文件 Portable 载荷或实际播放参数。

构建默认 TMDb 输入用 `scripts/build_windows_release.ps1 -TmdbTokenFile <private-file>`；Actions 仅从仓库 Secret `M2SHELF_TMDB_DEFAULT_READ_ACCESS_TOKEN` 写入 runner 临时输入，构建后清除，生产更新私钥不进入 Actions。值只进入 Rust OUT_DIR/EXE，不进入 React、日志或文本载荷。没有输入的普通开发构建仍支持个人配置；发行候选要求有效的构建输入，联网成功需独立验收。凭证源存在独立 settings KV，防止旧 AppSettings 快照覆盖；切换推进 generation 并取消过期 mutation/cache。

Bangumi/TMDb 有界诊断仍保存在独立 settings KV；共享手动弹窗已移除“识别依据”和其 UI 专用 IPC structured/lastMatch 字段，预填仍复用相同结构化证据提供原始/提取/候选名称，搜索与绑定不变。TMDbCredentialSettings 在浏览与扫描集中管理来源、就近状态、凭证动作及可展开的官方服务署名，About 无 TMDb 模块。空结果、低可信度和多候选仍分开，404 显式 TMDb ID 回退标题而不熔断。

新增 metadata 表仅应用拥有，源修订不变时复用；目录未重新枚举时不在详情打开阶段回填。组织层按 Book ID 读取内嵌元数据，查询有索引；兼容旧 Shadow fixture 没有此表时使用原索引。完整记录和最终本地制品摘要见根目录两份升级报告。

下节为 0.5.13 已发布状态，不能把它当成当前源码版本。


## 0.5.13 版本与发布（2026-10-10）

0.5.13 已按用户最新授权作为手动下载版本公开：Release 仅含 NSIS 和 Portable，没有 latest.json，不支持本次应用内更新。发布包来自 tag v0.5.13 的提交 4ece4b8ae90283dcf07c7b37e1620fc0aa98b70c，GitHub Actions 38053717905 全部门禁通过；两个包的官方来源证明、上传摘要和公开下载 SHA-256 已复核。本次没有 Ed25519 更新签名，不应把来源证明或摘要描述为生产更新签名。生产公钥、密钥及客户端校验逻辑保持。下段描述的三个资产是正常签名流程，0.5.13 的例外见 D64。

当前源码与锁文件统一为 0.5.13，schema 仍为 26。四语言 README 按现有功能重写，删除旧图片，保留文档、下载和作者入口。Release 说明为 docs/releases/0.5.13.md，更新器四语言说明为同目录 0.5.13-notes.json。发布器只上传 NSIS、Portable 和 latest.json；本地八项签名输入的验证及锁定保持。签名工具的 serde/serde_json 精确版本与当前智能书籍路径依赖对齐，密码输入、密钥容器和签名协议不变。公开发布状态以 GitHub 对应 Release 为准。

下方各轮 0.5.12 的 RC、未发布状态和验证数量为当轮历史记录，不代表 0.5.13 当前发布状态。私人交接文档及 UI 审计截图仅保留在本地，不纳入公开源码。

## 2026-10-10 电影命名与既有海报修复（当前实现）

当前报告 `MOVIE_MATCHING_20261010.md`，本地候选目录 `bundle/local-rc-movie-names-20261010/`；版本仍为 0.5.12 / schema 26。对用户授权目录只读枚举 19 组电影、92 个目录/文件条目，私有名称清单仅在 ignored 输出，不进入项目上下文。旧代码仅 4 组提取可靠年份，当前两识别模式均为 19 组；这属于本地提取验证，不等同于在线命中率。

`title_extractor::movie_release_prefix` 在技术词删除前取发布边界，`movie_title_candidates` 产生独立双语片名并识别明确的广播片名组；`is_safe_movie_query` 局部允许两字东亚片名。`tmdb::automatic_title` 不再二次拆词；普通 Bangumi 解析和季集保护保持。

`tmdb::detail` 通过官方 append_to_response=alternative_titles 补全有界别名。`AutomaticRun::fallback` 最多三查询、五候选详情/节点和 256 详情/运行，严格年份/类型/官方精确别名/唯一候选；不相干的非空结果可尝试另一个本地片名，真歧义或不完整候选池仍拒绝。搜索 128 次上限、失败熔断、原事务和取消边界保持。

`automatic_poster_path_using` 对新手动选择和自动绑定统一原语言海报；旧载荷缺语种时补查同一电影 ID，原语言不存在时优先无语言标记/英文，中文及粤语原片保留中文优先。`posterPolicyVersion` 和 `alternativeTitles` 为兼容 JSON 字段，无迁移。`auto_match_node_with_tmdb` 的已绑定早退改为 `AutomaticRun::refresh_bound`：只修旧版本/失败/缺失封面，不搜索、不改 ID/时间；成功持久化版本，重开和再次匹配复用。`retry_cover_using` 同时复核旧绑定、Root revision、自动政策、取消代次及 MANUAL 封面，失败不清旧图。忽略子树、停用绑定和关闭策略不自动联网。

未读写私人数据库、调用真实凭证或改动媒体；验证使用真实名称的离线提取与隔离合成扫描/HTTP/provider 数据。没有修改 UI、阅读器、Debug/F5、Skill/AGENTS 或数据库结构。

`db::filter_missing_bound_cover_candidates` 在候选过滤前批量 hydrate TMDb；扫描和显式匹配的 SQL 均接受待检查的有效 TMDb 记录。即使保留了 Bangumi 绑定及其本地封面，旧 TMDb 海报也不会被原“已有封面”过滤误挡；完成后退出该修复候选集。

## 2026-10-10 v5 增量（当前行为）

当前报告 `TMDB_V5_20261010.md`，候选目录 `bundle/local-rc-tmdb-v5-20261010/`。仍为 0.5.12 / schema 26，无迁移、凭证变更、发布或覆盖安装。下方 v4 记录保留为历史，真人电影数据源顺序以本节和 D61 为准。

`auto_match::auto_match_node_with_tmdb` 在 `tmdb::automatic_movie_source` 成立后，于 Bangumi 别名/搜索/详情之前直接调用现有自动 TMDb 协调器。分离来源判断和查询安全判断，使标题不确定的电影也不会落回 Bangumi。已有绑定先行保护，非电影沿用原路径。生产扫描和显式 rematch 共用此入口；测试在真实扫描链路使用禁止 Bangumi 的运行缓存，覆盖 FOLDER/VIDEO_FILE × 12 名称 × 导入/重扫/rematch 的 72 组 HTTP 参数/持久化检查。

`NativeAutomaticProvider::detail` 为新自动绑定设置 JSON `automaticPoster`；下载和重试使用 `automatic_poster_path`/`preferred_poster`，官方 images 不带 UI 语言，按 original_language/iso_639_1 及清晰度选择。旧 JSON 默认 originalLanguage=null、automaticPoster=false，因此人工及旧载荷可读、选择不被改写。`MetadataBindingPanel` 由 `WorkDetailPage` 的两个提供方共用；`tmdb_open_page` 根据原生当前有效绑定生成固定 movie URL。`workspace.css` 对共享文案/动作使用弹性列和 480px 容器断点。

`vite.config.ts` 将 optimizeDeps.entries 限定为 index.html，防止归档 .tmp HTML 进入开发依赖扫描。本轮原生验收只载入预构建正式 dist，以单独应用标识与全新合成 DB 运行，不覆盖 Tauri 内部对象，不调用真实提供方 API 或读取私人媒体；来源链接实际打开了公开 TMDb 网页。Debug/F5/阅读器及既有自动后台保持。具体测试、截图和限制见本轮报告。

## 2026-10-10 追加：电影查询链路与调试菜单 v4

最新本地候选：`bundle/local-rc-movie-autotmdb-v4-20261010/`；报告：`MOVIE_DEBUG_V4_20261010.md`。版本 0.5.12、schema 26，未增加迁移。

LIVE_ACTION 复用 `title_extractor::movie_query_title`、`build_movie_match_evidence` 和 `movie_evidence_for_node`：现有 Bangumi 清洗器处理发布组与分隔符，共用片名来源选择、可靠年份和有界别名。FOLDER 优先自己的作品目录；VIDEO_FILE 优先自己的视频名；泛用名仅回退到可信自身视频/源路径中的具体作品目录，绝不使用库根。人工默认搜索使用相同预填，用户编辑后直接调用原 TMDb API。自动搜索不再以前置强年份限制跳过无年份电影；强年份仍是自动绑定必要条件。未绑定显式重新匹配也可进入 TMDb；已存在任一 provider 绑定、关闭自动策略及人工封面边界保持。

扫描仍使用原生命周期。`run_scan_with_matcher` 和 `run_auto_match_using` 是同一生产执行体的依赖注入边界，测试替换 provider 而非另写扫描器。TMDb 首次无结果时可用原有候选片名最多查询三次；每次计入原每轮 128 搜索上限，出现候选歧义/冲突不继续挑选结果。请求 `query` 与可靠的 `primary_release_year` 分开。诊断通过原 SQLite settings 的独立 `tmdb_auto_diagnostics` 键保存最多 128 条 / 64 KiB；设置页 TMDb 区域展开时按需加载，区分未查询、凭证缺失、401、429、请求失败、无结果、年份不确定和已绑定/封面失败，不存凭证或完整路径。

Debug 保留 Reload F5，新增返回、上一页、下一页、全屏和书签五个真实菜单动作。App 将当前阅读器原 `turn/step/fullscreen/bookmark` 回调注册给 WindowTitlebar；退出时注销，边界/加载/写入状态驱动禁用。菜单键位以 grid 对齐，移除旧静态快捷键段落。阅读器对打开的菜单不处理自己的翻页/Escape；关闭菜单后原按键仍可操作。Ctrl+R 和菜单的保存/禁用逻辑不变；F5 仍保留此前明确要求的原生 WebView 行为，不能将其描述为经过菜单回调保护。

验收：前端 160 测试、135 validate、Rust 318 通过 / 13 既有忽略，fmt、严格 Clippy 和 Windows unsigned 构建通过。生产扫描夹具覆盖两识别模式 × 首扫/重扫/显式重匹配 × 十二片名样本（72 条最终 HTTP 参数核对），封面经现有验证/原子写入并重开复用。浏览器真实当前组件验证四语言、两主题、三尺寸与五种文档阅读器；Windows WebView2 用独立标识与合成漫画库验证，不覆盖私人数据库或真实在线提供方验收。完整边界与证据见报告。


## 2026-10-10 追加：匹配精修、Debug 快捷键与自动 TMDb

最新本地候选为 `bundle/local-rc-polish-autotmdb-20261010/`，报告 `POLISH_AUTOTMDB_20261010.md`。版本保持 0.5.12，schema 26；没有迁移、依赖、权限或旧候选覆盖。以下旧轮次记录保留，当前行为以本节和 D59 为准。

`auto_match::run_match_nodes_with_tmdb` / `auto_match_node_with_tmdb` 继续优先 Bangumi；提供方故障后停止本轮后续 Bangumi 请求，但允许后续符合条件的真人电影走备用来源。`tmdb::AutomaticRun` 复用原 Credential Manager、search/detail/cover 和请求边界，单轮最多 128 次备用搜索，失败后停止继续请求该备用提供方。`automatic_evidence`、`unique_movie`、`automatic_snapshot` 校验类型、强年份、精确标题、类型排除、唯一性及目标状态。读取归属文件与 Root revision 使用同一 SQLite snapshot；写入前再次校验指纹，在 IMMEDIATE 事务内检查取消和过期结果。`save_binding_if_absent` 同时排除已有 TMDb 行，防止跨提供方异步覆盖。无新凭证存储、TV 接口或第三方 host。

`MatchingResults` / `BangumiModal` 共用状态和绑定回调；完整点击行使用原选择按钮的扩展命中区域，关闭该按钮按下时会改变定位包含块的旧滤镜，避免点击到整行边缘时失效。`workspace.css` 删除结果列表旧底描边，局部统一维护操作与路径控件。`SettingsPage` 只去除顶部小品牌字及加入维护动作容器。`WindowTitlebar` 将重载标注为 F5，四语言快捷键说明进入 Debug；没有原生 F5 拦截或新原生 hook，原 Ctrl+R 行为保留。

验证：前端 25 文件 / 156 测试、135 项 validate、Rust 316 通过 / 13 既有忽略、fmt 和严格 Clippy。浏览器使用真实当前组件与合成 IPC 验证四语言、两主题、三窗口尺寸及系统主题切换；不代表私人数据库或在线提供方验收。原生 WebView2 使用完整 App、独立应用标识与空数据库，实际验证 F5、Ctrl+R 和菜单重载（文档加载计数 1→2→3→4）；早期白屏来自验收夹具错误覆盖 Tauri 内部对象，已撤除该做法。生产应用入口和配置未被更改。最终构建与摘要见本轮报告。

## 2026-10-10 追加：跨库书籍展示与窗口栏间距

最新本地候选见 `bundle/local-rc-all-books-20261010/`，报告为 `ALL_RESOURCES_BOOK_FIX_20261010.md`；下方五项定向修复候选保留。版本仍为 0.5.12，schema 26，无迁移或索引转换。

`Database::list_all_resources` 在同一 SQLite read snapshot 返回书库与 Catalogue；SMART_MIXED 调用共享 `smart_mixed::catalogue_conn`，LEGACY 仅补充隐藏 Root 的直属核心书籍。隐藏 Root 与已投影智能库不再重复进入物理卡片或 comicNodes。`bookCollectionEntries` 同时供 SmartMixedBrowser 与 AllResourcesPage 使用；All 页复用 MediaCard/BookPosterCard，封面仍走原本地缩略图路径。`App::selectRoot` 可携带现有 history 中的逻辑目的地，系列/分类使用既有页面与返回路径；单本保持真实 ComicBook ID。元数据补丁同步 Catalogue 锚点，归属纠错通知共享集合刷新，侧栏数量与实际投影一致。窗口语言按钮删除旧的 28px 左占位，恢复左右 8px。

验证覆盖四类书库 × 三种识别方式、六种核心文件格式、分类/系列/未完成逻辑关系回退/忽略目录、全部资源两种总览、过滤排序及阅读返回。浏览器合成 IPC 与原生/私人数据验收分开；具体结果与候选摘要以追加报告为准。未访问用户数据库或媒体、覆盖安装、签名、发布、提交或推送。

扩查修复同一父节点造成的搜索/最近打开合并：`SearchHit::ComicBook` 携带原 book payload；搜索有界查询书名并复用元数据批量 hydration，保留 Node/视频命中、Root 范围与隐藏边界，单本 Node 命中去重。`list_recently_watched` 在读快照内按 `(node_id, book_id)` 区分视频与书籍，附原书籍 DTO。SearchPage、RecentlyWatchedPage 读取本书封面并由 App 进入原 reader；共享 BookContextMenu 只对无独立 Node 的书籍提供源位置操作。没有迁移、进度写入或源文件访问。

## 2026-10-10 五项 UI 定向修复（最新 0.5.12，schema 26）

最新本地候选目录为 `bundle/local-rc-ui-targeted-20261010/`，追加修复报告为根目录 `UI_TARGETED_FIXES_20261010.md`。前一轮主返工和 TMDb v2 的功能全部沿用，本轮不改 Rust、数据库、扫描、海报缓存、reader 或 provider。原候选与报告保留为历史记录。未安装、启动默认主程序、访问私人库、签名或发布。

`SettingsPage` 将 TMDb 整块声明和两按钮从 About 搬到 Bangumi 开关下方，仍调用 `api.tmdbConfigure` 和 `open_external_url`。`Select` 增加 `popupAlign=end`，只由窗口栏语言/主题启用；layout effect 在首绘前计算位置并监听窗口/触发器 resize。`LibraryRecognitionModeDialog` 为视频也使用选择状态和创建按钮，无效提交时才渲染提示，聚焦第一张卡片；焦点陷阱不再因父组件回调重建而每次重新抢焦点。底层模式及自动关联值不变。

`workspace.css` 增加局部 UI 选区和扫描语义色，`LibraryScanHealth` 为状态添加类及 span。缓存路径子项使用 34px 实际内高，外框仍为 36px。视频/书籍卡片共享间隔和完整边框规则。四语言仍复用现有 typed i18n 文案，没有新增密钥、网络 host 或权限。具体测试、截图和构建摘要以追加报告为准；Chrome 合成 IPC 与真实 Windows WebView、原生 DPI、Credential Manager 验收分开。

## 前一轮：2026-10-10 主返工 + TMDb 匹配/识别 v2（0.5.12，schema 26）

当前本地 RC 为 `bundle/local-rc-repair-20261010/`，根目录 `REPAIR_REPORT.md` 是本轮交付记录；旧 `DELIVERY_REPORT.md` 及 Phase 3 候选保留为历史材料。本轮没有安装、启动默认主程序、访问私人数据库/媒体、签名、发布、提交或推送。

`BrowsePage` 持有标准工具栏和筛选；`SmartMixedBrowser` 仅投影同一 SQLite snapshot 中的逻辑组与真实目录 Node，使用 `PosterGrid`、`MediaCard`、新增 `BookPosterCard` 和标准 `ComicDetailPage`/`ComicBookList`。独立单本直接进入现有 reader；系列使用标准详情。真实 Node 的标签/收藏/绑定沿用现有回调，缺少独立 Node 的文件不伪造 Node 或共享写入其父元数据。纠错放入现有右键菜单。逻辑根计数是 App 中的会话展示值，不改物理 Node 或索引计数。

`get_book_cover_data_url` 以真实 book ID/revision 进入 `comic_reader::cover_identity` 与共用 `poster_cache::thumbnail_data_url`，复用源验证、256/384/512/768 档位、磁盘衍生物、四请求门禁、前端 LRU 与单图片 renderer。首次缺失的无锚点书封面按需生成，此次没有另造后台生成队列或承诺每本书在扫描结束时已预生成。

滚动栏根因为 `.content-scroll` 的 flex 子项被限制在一屏高度，内容溢出后 sticky 被父范围截断；改为真实可增长块容器，保留 8px/24px 方向滞回和布局占位。`.document-reader .text-reader-navigation` 用明确优先级保持三列 56px 固定底栏，避免后加载 comics.css 覆盖成 flex。普通复选框与识别卡使用共享主题，视频二选一创建流程保持。

文字定位为稳定 chapter/segment + block index + UTF-16 offset；`textPosition.ts` 捕获/恢复可见正文，`DocumentReaderPage` 处理翻页、重排、模式/窗口/全屏变化、异步章节、书签和退出 flush。迁移 0026 只向 progress/bookmarks 增加可空 block 和有界 offset；原页/章索引、书 ID、附件 FK 及 1–25 迁移不变。Kindle 重建按原 locator 保留这些位置。`ebooks::navigation` 有界解析 EPUB3 nav / NCX，打开时映射原 spine 和片段，无法解析时保留安全章节回退。

`BangumiModal` 持有单一 provider/query/results/request generation；`MatchingResults` 共享渲染，`TmdbMatch` 是类型适配器。TMDb 搜索调用原 `tmdbSearch(nodeId, query, null, locale)`，直接选择仍传 movie ID 和 native snapshot；Bangumi 保留真实 Subject。原生 `tmdb.rs` 生产实现与快照逐字核对相同，修改仅在测试区；`tmdb_credentials.rs`、凭证协议、绑定表和 About 不变。

本轮通过 134 前端测试、308 Rust 测试（13 忽略）、135 仓库校验、fmt、严格 Clippy；Phase 1 的 35 invariant + 49 golden、Shadow 默认/production 各 42 测试通过。Chrome 真实 React DOM + 合成 IPC 共 469 项检查，覆盖三窗口/双主题/四语言及系统切换；截图位于 `docs/ui-repair/20261010/screenshots/`。Windows x64 主程序、NSIS、updater、MOBI worker 和精确八文件 Portable 已构建并校验摘要、版本、helper 公钥和构建路径。原生 Tauri WebView 中部滚动、真实 TMDb/Bangumi 网络、用户书籍未实机验证；未建立私人数据库备份，首次运行前需由所有者备份完整应用数据。

## 历史记录：2026-10-09 Phase 3、电影展示和 EPUB（已被本轮展示修复部分替代）

该轮候选版本为 0.5.12，迁移总数当时为 25；当前为 26，见上方最新记录。未提交、推送、签名、发布或替换用户正在使用的程序；本轮只使用合成数据库和自建测试样本，不运行私人索引迁移或媒体扫描。最终构建、测试和截图清单见根目录 `DELIVERY_REPORT.md`，浏览器夹具与原生应用检查分开记录。

最终本地候选位于 `bundle/local-rc-phase3-0.5.12/`：NSIS `M2Shelf-Setup-0.5.12-x64.exe`，SHA-256 `9c5f48087d3804a50366851afa8479db8e5e0234fcda3ec416fe7c602a4cbf90`；八文件 Portable `M2Shelf-Portable-0.5.12-x64.zip`，SHA-256 `082e1f5678b065d99ae8ff32e89f3f4e742599a3fd2a13067fbebde5e546534a`。标准脚本构建、摘要、x64、helper identity/公钥和私有构建路径检查通过，均未签名。通过 124 前端测试、304 Rust 测试（13 默认忽略）、135 项目校验、rustfmt/严格 Clippy、Phase 1 的 35 invariant+49 golden、Phase 2 的 42 测试，以及 458+97+2 项浏览器夹具检查。未启动默认主程序：Portable 仍使用正常 AppData 数据库，首次运行会迁移 25，须由用户备份后决定验收；真实 WebView、私人库、问题原 EPUB、在线 TMDB 和 Windows 代理热切换仍未实测。

`smart_mixed.rs` 复用 `tools/smart-mixed-lab` Phase 1 识别器和 `tools/smart-mixed-shadow` 只读适配器；后者默认仍接受 schema 24，显式 production feature 当前兼容 25/26；默认独立 Shadow 仍为 24。迁移 0025 给 Root 添加不可变 `book_organization_strategy`，旧值 LEGACY；SMART_MIXED 只允许四类书籍的底层 FOLDER 模式。增量逻辑组/真实 book FK 成员/人工覆盖/Root revision 独立持久化，不重建 Root 或 ComicBook。扫描 worker 完成健康检查后归组，写入事务 CAS 拒绝过期 revision；失败、取消保留旧组和物理兜底。人工修正复用扫描生命周期并在 blocking worker 运行。图片身份标注为 indexed image book，实际二进制验证保留在 reader，不声称索引逐页验证。

该轮的 `SmartMixedBrowser` 曾提供独立目录 UI、显眼原目录切换和无锚点占位，已由 2026-10-10 标准组件 projection 及真实书封面修复替代；Node 身份与五种人工修正继续保留。没有加入 edition-link、全局模糊匹配、第二套扫描器或十万项任务平台。

`ebooks.rs` 的 EPUB 块增加 ImageReference，`read_epub_illustration` 通过 Root/句柄/revision/CRC 校验按需读取 8 MiB 内插图，复用两次前端读取、12 项/128 MiB 解码缓存。章节 XML 4 MiB、30,000 节点/128 层等限制保留；单章过大不再阻断整本索引。开发诊断记录具体限制、实际值或下界及脱敏资源摘要，前端保留目录、其他章节和插图重试。

`tmdb.rs`、`tmdb_credentials.rs`、`TmdbMatch` 提供用户主动选择的 movie provider。独立 `tmdb_movie_bindings` 保留 Bangumi 行和原 Node 手工封面，绑定网络完成后验证来源快照及取消 generation。固定官方 API/图片 host、2 MiB JSON、20 秒超时、有限重试、64 项/15 分钟缓存、15 MiB 封面预算；凭证只进入 Windows Credential Manager。官方 Logo 和非商业/商业许可提示在 About；真实用户凭证和在线 TMDB 尚未验收。Bangumi 客户端在原重试预算内遇到连接/超时错误时重新采样当前系统代理；未对实际系统代理切换作端到端确认。

`BrowsePage` 将影视可读附件置于海报后折叠区，保留原核心视频表；`useDirectionalHeader` 监听实际 content-scroll，8px 上滚/24px 下滚滞回且不移除布局空间。`WindowTitlebar` 新增真实重载菜单、语言图标合并触发区域。App 标记输入方式，解决 Chromium 文本框鼠标点击同样命中 focus-visible 的行为；Tab/方向键保留键盘焦点。设置删除三条不再使用的说明及四语言键，Root 策略显示智能识别。现有海报本地缩略图、主题、设置 writer、播放器和 updater 安全流程不重写。

## 2026-10-09 MOBI/AZW3、设定集与局部窗口菜单（本地未发布）

详见 [本轮验收记录](READER_LIBRARY_EXTENSION_20261009.md)。新增固定版本 LGPL libmobi 独立 worker，直接支持合法未加密 MOBI6/KF8/AZW3，复用安全文档 IR 与全部文字阅读设置、目录、稳定章节进度、书签、图片和内嵌封面；无 Kindle/Calibre 安装要求、DRM 解密或书内脚本/网络/CSS/字体。worker 受 Windows Job、句柄、内存/时间/输出预算保护，完整对应源码、许可证和独立重建脚本随程序提供。

0023 增加扩展 reader_format 与附件来源 FK/原始秒级 stamp，0024 增加不可变 ARTBOOK 子类型及独立 auto_bangumi。新四类书籍库默认不自动关联，旧策略/绑定不清理；同人本/设定集可手动 type 1 绑定，opt-in 自动关联额外要求精确标题证据。所有 Root 统一附件内置打开，旧 MOBI/AZW3 等索引直接进入共享阅读表，统计和列表按来源去重，无需先重扫；其他资源只显示剩余附件。两种模式的书籍重扫提升旧附件时保留原书 ID/进度/书签；Kindle 适配重排按原始 chapter locator 保留状态，移除标题元数据空屏。书籍增量配置升为 5。

WindowTitlebar 提供真实文件/显示/转至/帮助菜单，并按用户追加要求删除文件前的小 Logo；原生控制和空白拖动区域保留，右侧主题/语言共享原 SettingsStore。Settings 仅移除进度区重复底线。ARTBOOK 已接入共享筛选/索引/封面/阅读/收藏标签，没有重做海报路线。

最新本地测试产物 `bundle/local-test-20261009-124745/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `43623DDFD19FE312713CF35AEECC261395BBA1CF1583DB6E6089532C849C5F7C`。精确八文件包含 worker/完整源码/notice；旧五文件 updater 不兼容新载荷，正式升级路径仍需发版流程安排。未提交、推送、签名、发布或改版本。正式 bundle、公钥、canonical 图标与 Skill 保持。测试及 Windows 原生/浏览器证据分开记录，NSIS 仅构建未安装。

## 2026-10-09 资源库主页分区标题精简（本地未发布）

`BrowsePage` 仅在 `currentNode` 存在时显示海报区的下级资源标题/继续浏览/节点数。Root 主页直接显示原 PosterGrid，顶部标题旁项目数量、筛选、排序、编辑、其他内容表格及进入子目录后的标题保持。无 CSS、翻译、数据或封面逻辑修改。

完整重跑通过 117 前端测试、278 Rust 测试（10 默认忽略）、135 项目校验、rustfmt、严格 Clippy；实际 React 浏览器夹具通过 231 项检查，覆盖四语言、双主题、三种桌面窗口、六类别/两识别模式及下级目录标题保留。标准 Windows 构建及五文件 Portable 包校验通过，新本地包 `bundle/local-test-20261009-102624/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `AA147D54B171777632B8AFD66D14DFC6E9C52178571391795B20688901BE684D`。已备份用户当前本地测试目录的五个程序文件，正常关闭旧窗口、替换为已验证的新文件并重新启动，确认窗口响应正常；没有直接修改应用数据库或媒体文件。版本仍为 0.5.11，未签名或发布。

## 2026-10-09 资源库同步及最新本地程序（本地未发布）

在当日定向更新基础上，按用户补充将 `BrowsePage` 与 `AllResourcesPage` 同步为共享 `collection-toolbar` / `collection-heading` / `collection-title` / `collection-filters` 排版。资源库显示标题/当前列表数量、原管理动作和单行筛选工具栏；保留目录路径、嵌套面包屑、核心视频/书籍表、下级海报及其他资源顺序。数量计入当前展示的子节点和直属核心文件/附件，快筛只影响原来支持快筛的节点，不改变表格的数据范围。长名称可换行，路径省略时可悬停查看完整内容。六类类型 Tabs 仍只在全部资源；各库创建时的不可变类别及识别模式保持。

海报紧凑 footer 和窗口外观快捷设置已是共享实现，所有资源库、详情内下级海报及收藏页继续复用，没有新增封面加载路径或业务 state。此次没有更改 Rust、迁移、媒体文件、Skill、版本或正式发布产物。检查通过：117 项前端测试、278 项 Rust 测试（10 项默认忽略）、135 项项目校验、rustfmt、严格 Clippy；另通过 195 项资源库浏览器检查（24 组语言/主题/窗口组合及 12 组类别/识别模式）和原有 135 项浏览器回归。

已用标准 Windows 构建脚本重新编译当前工作树主程序及 helper，隐私路径检查通过；在隔离打包目录运行原 Portable 打包脚本，未覆盖正式包。本地包 `bundle/local-test-20261009-100839/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `CE4C660CE46258C24317FB41EE192609661795A25717A9B58018D92561156BF7`。解包后的最新版主程序已在正常 Windows 环境中启动并确认窗口响应；浏览器页面截图与该原生启动检查分别记录，未宣称完成实际 WebView 全页面交互验收。详情见 `UI_TARGETED_REFRESH_20261009.md`。

## 2026-10-09 全部资源、海报 footer 与窗口栏定向更新（本地未发布）

直接在本地最新工作树实施三个局部变化，未采用此前任何整套独立原型。`MediaCard` 保持图片框、左上角角标、共享图片/加载/缓存 hook，标题仍最多两行；删除独立标签行，数量与一个标签及 +N 共用 20px 元信息行。1280×800 同数据夹具中图片框仍为约 166.59×249.89px，footer 从约 102px 降为 72px，网格横纵间隔未改。

`AllResourcesPage` 使用标题/动态数量与三个原管理动作 → 六类 Tabs → 快筛/标签/排序/视图的结构。沿用 App 的 `allMediaKind`、`allFilter`、`allTagFilterId`、`allSort`、`viewMode` 和导航快照；旧 VIDEO 筛选兼容、聚合来源和编辑语义保持。新增短标签四语言键，不改其他页面筛选器。

窗口栏仍为 36px 自绘 caption，仅品牌区域可拖拽，最小化/最大化/关闭原调用保持。新增主题和语言共享 Select。`AppSettingsProvider` / `SettingsStore` 将设置页原序列化自动保存提升为应用生命周期的单一完整设置 writer：初始化读取去重，乐观发布、修订保护、保存合并与失败回滚共用同一状态；设置页卸载后保存继续，App 统一应用外观和报告失败。首次使用创建库后的播放器路径同样通过该队列并等待保存，避免另一路旧快照覆盖快捷设置，原创建顺序保持。设置保存回执时序、缓存统计独立加载及旧目录请求保护保持，无新依赖、SQL/IPC 或数据库迁移。

验证结果和私有截图见 `UI_TARGETED_REFRESH_20261009.md`。本轮未修改 Rust/数据库/媒体/封面渲染或权限，未签名、发布、自动提交或切换分支；旧项目 Skill 保持原文。

## 2026-10-08 单一成品封面与文案清理（本地未发布；标签布局已由 2026-10-09 更新）

用户明确改为参照 OpenComic 的缓存图片直接显示方案，取代预览图到高清 Canvas 的二次切换。已核对上游缓存和模板源码（提交见 D23）。`PosterImage` 精简为单个异步图片，提前确定 cover/contain；删除渐进缩放队列、滚动结束重绘、Canvas 及最终位图缓存。Rust 现有 v2 持久缩略图、DPR 选档、四路 IPC、实际滚动根预热、精确 URL LRU 和修订保护不变，有效成品封面直接复用，无缓存版本升级或全量重建。

网格类型角标移到海报左上角；本轮原设 22px 独立标签行，已由 2026-10-09 的定向更新替代为数量/标签共用 20px 元信息行。两种布局均保持标签增删不改变图片框或网格行高，完整标签通过悬停可见。滚动容器预留固定滚动条槽。删除全部资源/最近打开/收藏夹介绍、资源库 eyebrow、设置的内置阅读默认说明/外观说明/缓存说明，并缩短 Bangumi 和启动扫描的指定尾句；四语言同步删键。设置格式支持和添加库提示保留。

验证：TypeScript/生产构建、108 项前端测试、278 项 Rust 测试（10 项专用/外网测试默认忽略）、135 项项目校验、rustfmt、严格 Clippy 均通过。浏览器实际组件夹具在四语言、深浅主题及 900×640 / 1280×800 / 1920×1080，分别使用 DPR 1 / 1.25 / 2，完成 24 组 161 张卡片的快滚/回滚/列表/最近/收藏/资源库/设置检查。可见图片元素替换 0、可见裁切方式变化 0、海报框宽度变化 0；空标签/长标签的卡片、文字区和网格行位置逐项相等，无页面脚本错误或横向溢出。另检查短标签保持完整、长标签在固定行内省略。浏览器夹具和原生后端测试分别记录，不冒充实际 Windows WebView 交互验收；未重启用户现用程序。未修改媒体、数据库结构、版本、Logo、公钥或正式发布产物。

标准 Windows 脚本完成主程序/helper 构建；最终生产资产确认无旧 poster preview/Canvas 标记，包内版本/构建路径隐私/五文件 ZIP 解包与逐项摘要通过。本轮本地未签名测试包：`bundle/local-test-20261008-230502/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `E87B2E26DD70EF7420E3BA3D01A25E49F56EEC829F7D6EFA011E47715E86EDBF`。正式 Portable/边车、公钥和 Logo 摘要与本轮开始一致。

## 2026-10-08 PNG 内容识别、分卷封面范围与文案精简（本地未发布）

在原封面修正之上增量修改。已定位一项实际失败：PNG 扩展名的页面实际是 JPEG，旧 `comic_reader::image_dimensions` 按扩展名分支拒绝。扫描的图片格式/自然排序不变，原生读取改按受支持的二进制签名识别；首图与 EPUB 图片返回实际 MIME，前端漫画 Blob 交由图片解码器识别。保留 Root/handle/revision、CBZ entry/CRC、容量与尺寸边界。真实索引副本的该项原生读取和完整图片解码通过（181,528 bytes，980×1487）；只读来源，未写入真实数据库或媒体。

`comics::PRESENTATION_CTE` 以可见 Root 子节点为锚点，沿现有 `owned_nodes` 的人工分类和绑定边界计算折叠目录；`POSTER_ELIGIBILITY` 共用于后台封面分页、数量、失败诊断和重试。扫描后和现有资源匹配也排除折叠目录。系列/独立作品及不同绑定版本继续匹配，DOUJIN/电子书行为不变；不删除已有绑定、封面、进度或书签。实际索引副本由 500 个后台候选缩至 242 个，排除 258 个详情内目录；SQL 检查约 39ms，无媒体目录枚举。完成检查点仍直接复用；只有保存的失败数大于零时校正当前可见失败范围，数值未变不重写检查点，有效派生文件不因这次范围变化重建。没有新增迁移或 IPC。

删除封面生成/失败区域的长说明、重建索引的媒体安全说明，以及设置、标签、收藏夹中的同类重复文字；状态、原因、重试和必要确认保留。四语言同步删除不用的键，现有 Favorites 文案静态校验按新的无重复说明要求更新；添加库格式指引不变。

验证：TypeScript/生产构建、107 项前端测试、278 项 Rust 测试（10 项专用/外网检查默认忽略，其中来源失败图片探针已单独运行）、135 项项目校验、rustfmt、严格 Clippy 通过。浏览器实际组件夹具完成四语言、双主题、900×640 / 1280×800 / 1920×1080、DPR 2 的 24 组检查，覆盖精简说明、失败原因/重试/停止轮询、详情分卷行及 PNG 后缀的 JPEG 页面解码，无页面错误或横向溢出。未重启用户 Windows 窗口，浏览器夹具与原生后端检查不能冒充实际 WebView 交互验收。版本保持 0.5.11，无提交、推送、签名或发布。

标准 Windows 脚本构建主程序/helper 完成，版本、最终可执行文件构建路径隐私、五文件 ZIP 解包及逐项摘要通过。本轮本地未签名测试包：`bundle/local-test-20261008-221950/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `98DBE74BBFAF1FE05430F4DAC0F8DDFFE24F495DD99F377747D1A563A0E47859`。派生版本仍为 v2，沿用已有有效尺寸；正式 Portable/边车、生产公钥和原 Logo 摘要未变。

## 2026-10-08 封面完成复用、断点续跑与失败重试（本地未发布）

保留当前分支和全部未提交工作。实测原先四档全部无损编码接近 512 MiB 配额，后台淘汰后又补回；完成状态仅存内存，重启重新全量检查。这轮参照 OpenComic 的质量 95 JPEG 磁盘缩略图，以及 Jellyfin 的来源/参数版本键命中复用，调整现有有界缓存，不引入外部服务或运行依赖。普通不透明封面使用质量 95 JPEG、透明封面保持无损 WebP；EXIF/ICC、等比尺寸、DPR 选档和原图不变。派生键升至 v2，升级只删除严格命名的普通 v1 派生文件，其他目录/原图不参与。后台不淘汰已生成图片来补其他档位；容量不足独立记录暂缓，浏览按需生成仍受原 4096 项/512 MiB 上限和 LRU 保护。

新增迁移 0022，只添加 `poster_cache_failures`，Node 外键删除级联；`poster_cache_checkpoint` 是独立 settings 键，不进入 AppSettings 全量快照。每项结果和 keyset 游标同事务保存；启动完成且无失败时仅恢复该记录，不 COUNT/遍历 Nodes/原图或缩略图目录；已有失败仅校正当前 SQL 候选范围，不重新读取图片，未完成任务从游标继续。缓存切换/清理取消旧任务，检查点写入复用缓存读屏障，清理写屏障同时清除记录和内存状态，避免旧失败数留在界面。扫描/匹配/封面变化检查缺项，不重写有效尺寸；启动增量扫描报告目录未变化时沿用 Resume，不重新开始封面检查。保留单生成门禁，容量计数仅在共享写入代次改变时刷新，避免为每个档位重复枚举目录。

`PosterCacheProgress.tsx` 独立轮询运行快照，每秒至多一个请求，其他设置字段不因进度重绘。失败诊断按需获取前 100 项，显式重试处理全部失败 Nodes；任务级错误从已保存位置续跑。查看原因/重试、错误阶段及图片无效指引覆盖四语言，操作使用共享按钮和语义主题；卸载/缓存切换/清理丢弃迟到诊断。无新桌面权限或媒体写入。

本地优化版 Rust 实际索引副本检查：500 项，生成 1,524 个派生文件，共 286,358,925 bytes（约 273 MiB），首次约 79.3 秒，容量暂缓 0；重新创建 Database 并恢复完成状态约 1,322 微秒，目录文件/大小/修改时间完全一致，重写 0 项。1 项来源首图返回 `COMIC_IMAGE_INVALID`，记录原因并可重试，未把该项误报为生成成功。此检查只读实际来源，数据库/派生输出均为开发私有副本，不修改真实索引、缓存或媒体；1.3ms 是后台状态恢复时间，不能表述为整程序启动或首次绘制耗时。持久小图仍需首次磁盘读取/解码，路由返回沿用内存缩略图 URL LRU，后续已移除 Bitmap/Canvas 路径（见 D23）。

验证：TypeScript/生产构建、106 项前端测试、276 项 Rust 测试（9 项专用/外网检查默认忽略，其中真实索引副本检查已单独运行）、135 项项目校验、rustfmt、严格 Clippy 通过。浏览器实际组件夹具在四语言、深浅主题、900×640 / 1280×800 / 1920×1080、DPR 2 下完成 24 组失败详情/重试/离页停止轮询检查，无页面错误或横向溢出。未重启用户原有 Windows 窗口，浏览器夹具与原生后端检查不等同最终 WebView 交互验收。

标准 Windows 脚本已构建并核验最终主程序/helper，版本、构建路径隐私和五文件 ZIP 解压摘要通过。最终本地未签名测试包：`bundle/local-test-20261008-214332/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `2B6C16902D36E8BE8314B2F950B9D405EC54DA24F79267E1D94268016C43D01C`。首次运行此版需要一次 v1→v2 派生格式转换，之后持久复用；原封面和媒体不变。正式 Portable/边车、生产公钥和原 Logo 摘要保持，版本仍为 0.5.11；无提交、推送、签名或发布。

## 2026-10-08 设置加载解耦与封面后台进度（本地未发布）

保留 `ui/global-visual-refresh` / `f7f5c1e` 的已有未提交工作。设置页原先把 AppSettings 与缓存统计放在同一个 `Promise.allSettled` 中，四档持久缩略图增加待统计文件后，整页需要等待磁盘枚举；同步原生命令还占用命令执行线程。现在首次显示只等待设置，缓存统计独立加载并移到 `spawn_blocking`。活动缓存位置使用轻量配置/Root 路径查询，验证三个子目录后只统计严格命名的普通文件，跳过链接、目录及外来文件，不逐文件重复 canonicalize。自动保存不等待统计，缓存切换/清理/卸载通过请求代次丢弃旧结果，原清理与写入边界保持。

原后台缩略图队列维护运行快照，并通过后续迁移 0022 持久保存游标、结果和诊断；单个 worker 保留排队、处理中、完成、停止、失败以及已处理/总数/失败数；每个任务有独立取消标记，清理/切换位置使旧任务结果失效。候选总数由 SQLite 轻量 COUNT 获取，处理包含缓存命中、缺失补齐及失败项，不声称全部尺寸永久驻留。`get_poster_cache_status` 只读取内存快照，无文件枚举或新权限。后台持久化与完成复用见本页最新修正。设置的缓存分区显示“适配封面”进度，每秒串行查询，离开设置停止查询但后台继续；完成时补刷缓存统计。手动扫描/匹配成功提示到设置查看，启动后台扫描仍保持安静。新增文案通过 `posterMessages.ts` 覆盖四语言，进度使用共享语义主题。

验证：TypeScript、生产构建、102 项前端测试、272 项 Rust 测试（8 项既有专用/外网测试忽略）、135 项项目校验、rustfmt 与严格 Clippy 通过。新增测试覆盖统计和进度均挂起时仍可编辑设置、清理和位置切换后的旧统计隔离、保存不等待统计、进度更新及离页停止轮询、扫描/匹配完成提示，以及原生后台四档生成/命中/源缺失失败计数/取消和 1024 项缓存统计。浏览器夹具覆盖四语言、双主题、三种窗口的 24 组加载/进度更新场景，以及 49 组状态/双请求挂起检查；模拟统计延迟 1800ms 时设置显示约 103～276ms，不能等同真实 Windows WebView 性能。深浅主题渲染已核验。未重启用户现有原生窗口，原生 UI 交互仍待最终测试包验收。

标准脚本已构建最终 x64 主程序/helper，并验证版本、构建路径隐私及五文件解压摘要。本地未签名测试包为 `bundle/local-test-20261008-181708/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `2FE49F0EA776B90ED935A020875371916608E3457FC89782A4E85A67DC30AA43`。本轮版本仍为 0.5.11，未提交、推送、签名或发布；正式 Portable/边车、生产公钥与原 Logo 摘要保持不变。

## 2026-10-08 持久海报缩略图与自动选档（本地未发布）

在当前 `ui/global-visual-refresh` / `f7f5c1e` 未提交工作上增量修改，保留既有 UI 与媒体行为。新增 `poster_cache.rs`，采用 `image` 0.25.10 的 JPEG/PNG/WebP 解码、EXIF 方向和 ICC 保留、Lanczos3 等比缩小；后续编码修正为普通图质量 95 JPEG、透明图无损 WebP；256/384/512/768px 四档，小原图不放大。原缓存文件路径/长度/修改时间或索引首图 revision 参与带版本的派生键，带摘要容器防止损坏缓存继续使用，同目录暂存后原子替换。

原生派生文件仅位于验证过的应用封面缓存 `posters` 子目录，每项最多 4 MiB，共限 4096 项/512 MiB，前台按需最近使用淘汰、后台容量不足暂缓，清理复用既有缓存屏障且只识别本应用严格命名文件。一个合并后台队列通过 SQLite keyset 分批补齐，启动恢复已完成状态或中断游标，扫描/匹配完成、封面更新和缓存位置切换检查变化；不阻塞扫描完成，切换位置或清缓存取消旧任务。前台命中直接读小图，冷缺失通过异步 Tauri 命令的 blocking worker 重建；失败保留既有原封面回退。漫画首图仍复用 Root/revision/句柄校验，无媒体写入或新权限；迁移 0022 仅保存任务失败诊断。

`usePosterThumbnailSize.ts` 用一个共享 ResizeObserver 及显示缩放监听，按 CSS 宽度 × DPR（≤2）向上选档；列表、搜索和详情统一传入 width。数据 URL LRU 与请求去重按源修订和档位区分，升级尺寸时保留同源预览；原有四路传输、两路绘制、128/32 MiB 预览、128/128 MiB Bitmap、64 项 Canvas 工作集和滚动延后绘制保持。持久缓存减少重复大图解码和缩小，不保证完全没有读取或初次绘制。

验证：TypeScript、生产构建、96 项前端测试、270 项 Rust 测试（8 项既有专用/外网测试忽略）、135 项项目校验、rustfmt 与严格 Clippy 通过。原生临时目录测试覆盖四档尺寸/透明度/方向、原图不变、数据库重开复用、源变化和损坏重建、配额与安全清理、资源库/链接目录拒绝；真实索引扫描测试验证同人首图缓存及重扫失效。实际组件浏览器夹具完成四语言/双主题/三尺寸的 316 项页面检查，以及 100%/125%/150%/200% × 三窗口的 12 组选档与 180 张海报滚动恢复检查，Canvas 工作集未超过 64；另以 DPR 仿真加 resize 事件验证运行中换档，期间未出现空白帧。上述浏览器证据不等同真实跨显示器或原生 WebView 验收，没有重启用户正在使用的窗口。

标准 Windows 脚本构建主程序/helper 并通过版本、构建路径隐私和 ZIP/解压摘要验证。本地未签名测试包为 `bundle/local-test-20261008-174822/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `0519205664C17805AAEDBC9FA8CBEEADEF753B046846B97EE1B786846072AFE3`。正式 Portable/边车、生产公钥和原 Logo 摘要保持；版本仍为 0.5.11，没有提交、推送、签名或发布。

## 2026-10-08 文案、计数字体与快速滚动（本地未发布）

首次使用页移除欢迎语和宣传标题，保留品牌、目录/播放器选择及只读说明。书籍格式支持说明从详情移到设置“内置阅读”，该分区说明移除外部播放器文案，添加资源库说明保持；四语言同步。侧栏数字显式优先 Segoe UI、16px/600 字重、20px 行高，避免中文 Windows 的 system-ui 回退到微软雅黑 UI Bold。

`posterViewportObserver.ts` 按内部滚动根与 margin 共享两个可见性观察器，批量分发并在最后订阅离开时销毁；64 项工作集、预热/保护距离和源图/Bitmap 缓存上限保持。`posterScrollActivity.ts` 按根共享被动滚动监听，快速滚动时把新高质量缩放延至停止约 120ms 后，现有 Canvas 和源预览保留；绘制仍最多两个，源读取仍最多四个。`PosterImage` 不重复绘制已同步恢复的 Bitmap，并复用 ResizeObserver 的物理尺寸，减少强制布局读取。没有新增数据库迁移、权限或媒体写入。

验证：TypeScript、生产构建、93 项前端测试、265 项 Rust 测试（8 项既有专用/外网测试忽略）、135 项项目校验、rustfmt 与严格 Clippy 通过。实际组件浏览器夹具完成 316 项检查，覆盖四语言、深浅主题、900×640 / 1280×800 / 1920×1080、文案位置、添加库说明和 100% / 125% / 150% / 200% 缩放下实际 Segoe UI Semibold 字体。180 张虚构海报、125% 缩放、4 倍 CPU 限速的生产构建滚动压测中，单次旧基线平均帧耗时 69.3ms，最终三次为 31.3–33.6ms；这是浏览器夹具压力测试，不代表真实用户库或原生 WebView 帧率。滚动停止后 10 张可见海报全部恢复高清，高清 Canvas 工作集保持 64 项，无页面错误。

标准脚本完成最终 x64 主程序/helper 构建、版本和构建路径隐私检查、ZIP 与五文件解压摘要验证。本地未签名测试包为 `bundle/local-test-20261008-170150/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `F2D74A4048A7BC2CE9EEFA3F5FA8DE33E1AD8C73E9A2D68FA339EE1097337872`。未重启用户正在操作的原生窗口，最终包尚未进行原生 WebView 交互验收。正式 Portable/边车、生产公钥和原 Logo 摘要保持；版本仍为 0.5.11，没有提交、签名或发布。

## 2026-10-08 共享控件、同人本与 TXT（本地未发布）

沿用 `ui/global-visual-refresh` / `f7f5c1e` 当前基线，保留既有 UI 与功能。增加同人本库、TXT 与文字阅读设置，不改版本、Logo、生产公钥或更新协议；没有签名、提交、推送或发布。

`Select.tsx` 统一所有下拉菜单（类型、标签、排序、范围、设置及阅读器/书签），主题化固定位置弹出层仍在当前 modal 子树，支持 ARIA、方向键、Home/End、Esc 和 typeahead，保留原生 change 契约。label 内的菜单项阻止默认 label 转发点击，避免选择后重开。阅读器快捷键让位于 combobox/listbox。搜索复合框只有一层焦点提示，强调以 Logo 红 #A13436 为基准，深色文字采用同色系亮色；浅色侧栏灰色 hover 提高对比。视频/书籍绑定条共用普通标题与官方跳转提示，漫画子目录改为共享 PosterGrid。

迁移 0021 给 Root 添加不可变 doujin_library 标记、书籍添加 text_encoding；不重建旧表/外键，不丢弃绑定、手工 metadata 或记录。当时 DOUJIN 属于 COMIC 存储家族并全面排除 Bangumi；2026-10-09 由 migration 0024 和 D54 的独立策略/手动绑定替代。类型筛选与添加库一致；旧 VIDEO 的绑定 type 可拆分，无绑定内容仍在两个视频筛选可访问。首图封面回退从索引找到自然排序 page 0，复用 revision/Root/句柄/图片校验，预览最多 8 MiB、原生四请求门禁与既有 poster LRU；缓存/手工封面优先，不写源文件。没有可用首图的 PDF 等作品显示普通占位，不误报缓存封面损坏；本地首图缓存键包含扫描/源修改时间，重扫刷新且丢弃旧请求的迟到结果。

`text_books.rs` 以 32 MiB 源限额识别 UTF-8、UTF-16 与 GB18030/GBK，按最多 8192 字节稳定范围并保存 SHA-256，单段读取核验摘要后输出安全文字块。重扫保持原 ID、进度、书签，TXT 不重复出现在附件；book 增量配置提升到 4，使旧库也重新识别。`text_reader_settings.rs` 的有界结构独立写 settings.text_reader，不被完整 AppSettings 保存覆盖。`TextReaderControls` 与 EPUB/TXT 共用字体、对齐、间距、宽度/边距、背景与基础滤镜；CSS columns 按真实可用视口分页，窗口/字号变化重排，滚动模式阅读当前章节/文本段。进度/书签持久定位章节/文本段，当前不持久化段内屏号。未复制 OpenComic 源码、资产或字体。

验证：TypeScript、生产构建、87 项前端测试、265 项 Rust 测试（8 项既有专用/外网测试忽略）、135 项项目校验、rustfmt 与严格 Clippy 通过。实际组件浏览器夹具 821 项检查覆盖四语言、两主题、900×640 / 1280×800 / 1920×1080、五类添加库/六项筛选、菜单键盘、焦点/hover、TXT/EPUB 重排、背景与设置写入，以及滤镜作用于有界正文视口、同时覆盖文字/背景且不影响工具栏。默认无滤镜不创建额外合成层。真实 Windows WebView 在 1546×1032 窗口验证类型弹出菜单、漫画筛选、详情/下级续作海报和同人本添加说明及两种识别选项；取消添加，没有产生测试资源库。现有应用索引先用 SQLite 只读连接备份，实际 migration 21 启动升级成功，旧绑定、标签、收藏、书籍、进度和书签逐列核对保持。TXT 编码/读取/重扫与同人本无网络路径由 Rust 测试覆盖，文本阅读设置与重排由真实组件浏览器夹具覆盖；本轮没有新增 TXT/同人本的真实用户库端到端验收。

标准脚本构建最终 x64 主程序/helper，并检查版本、构建路径隐私、ZIP 与五文件解压摘要。最终本地未签名测试包为 `bundle/local-test-20261008-110354/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `A5AF8F83DECAD38FB9F05910CD09BE0D2EC5A73BB414EC11052A8B071C3C73EE`。本轮较早临时包已在真实 WebView 启动；最终包进一步移除重复外链箭头、修正本地封面缺失/刷新状态和文字滤镜边界。这些最终修正通过前端回归/浏览器检查，尚未重启正在由用户操作的原生窗口。正式 Portable/边车、生产公钥和原 Logo 摘要保持；版本仍为 0.5.11，含 additive migration 21，未签名或发布。

## 上一轮：2026-10-08 全局视觉更新

已有全部功能修复先保存在 `backup/ui-before-global-refresh-20261008` / `47dd0fa`，当前工作分支为 `ui/global-visual-refresh`。本轮只更新表现层、相关静态验证及耐久文档，Rust、IPC、数据结构、扫描和阅读逻辑没有变化。未推送、合并、签名或发布，版本仍为 0.5.11。

`workspace.css` 保持共享语义主题，侧栏 288/256px、品牌 108px、导航 48px；集合顶栏以 Grid 将标题和管理操作并列，筛选/排序/视图独立一行，无面包屑时不留下空行。海报网格最小 164px、2:3 框，标题两行；`MediaCard.tsx` 仅将已有 `mediaBadge` 从图片覆盖层移到标题下方的类型/数量行，标签、绑定/重试/选择/菜单回调与缓存生命周期保持。`SettingsPage.tsx` 为七个分区增加纯呈现正文容器，1120px 居中、宽窗分组说明与配置分列，窄窗上下排列；原设置及自动保存、失败回滚不变。详情 256px 封面与 36px 标题、连续核心文件/目录/附件区。`comics.css` 仅调整常驻阅读控制条和设置面板的排版，不改 artwork 计算、进度、书签、虚拟化或读取边界。

静态检查同步到新的明确尺寸，并增加两行标题、普通结构标签、七分区正文及窄窗口排列的正向约束；没有删除或放宽分类、采样、焦点、读取或数据库保护。私人证据包含修改前后浏览器页面及真实 Windows 原生窗口中的实际资源列表、东京喰种详情、漫画页面和设置。图片及媒体路径不进入公开历史。

验证：TypeScript、前端生产构建、83 项前端测试、135 项静态检查、Rust fmt、262 项 Rust 测试与严格 Clippy 均通过，8 项既有专用/外网测试默认忽略。浏览器产品组件夹具共 2956 项检查，涵盖四语言、深浅主题、900×640 / 1280×800 / 1920×1080、长标题、系统主题与减少动态效果、标签实际位置和单项/批量编辑入口、收藏与最近打开、导航/筛选/排序/菜单/绑定入口/定位 IPC、七分区设置、漫画/PDF/EPUB 控制/进度/书签及实际索引详情快照；文字对比度采样 11378 项通过。灰阶和去边框渲染单独核验。原生 Windows WebView 使用现有应用数据，在 1467×947 普通窗口记录主界面、14 项主篇详情、194 项独立续作、真实漫画页和设置，并在 2560×1392 最大化窗口确认设置居中。浏览器模拟 IPC 与原生窗口验收明确分开；本轮原生检查执行正常浏览/阅读、已配置播放器启动、图片目录的真实 Explorer 打开和 Alt+Left 返回；阅读/播放历史由应用按原规则记录，没有编辑库、绑定、标签或媒体源。

标准脚本完成最终 x64 主程序/helper 构建及路径隐私检查；本地未签名测试包为 `bundle/local-test-20261008-085522/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `425CF30CCD9CB4090BD34B2CC913CE7DFA4CED78BF9677F34A88F6C1D98E089B`，五文件解压摘要和解压程序启动已核验。正式 Portable/边车、公钥与原 Logo 摘要保持；版本仍为 0.5.11，没有新增迁移。

## 上一轮：2026-10-08 视觉精修与大目录详情批量读取

上一轮在 `main` / `9fc5b28` 的既有未提交工作上增量修改。`workspace.css` 统一标题、间距与圆角 token；弱化集合工具栏和重复外框，详情绑定改平面条带，书籍/视频/附件、搜索结果和设置资源库使用连续行。格式信息不再借用成功色，路径提升到 12px，深浅主题辅助文字与选中库路径保持可读对比度。网格快速匹配只在悬停或键盘聚焦时显示，动作和可达性不变。设置继续在主内容区居中、最大 980px，长资源库名可换行。侧栏 272/248px、海报尺寸与缓存、原 Logo、四语言文案及所有设置分区保留。隐藏的批量标签和收藏归属对话框不再监听 Esc，避免触发父组件重渲染干扰当前菜单关闭；增加两项回归。

大书籍目录的瓶颈是逐 Node 读取书籍、逐祖先加载完整 metadata，再把已经展开的册目录完整加载后丢弃。`comics::owned_nodes` 一次递归查询返回父子关系，`books_for_nodes`、`db::list_resources_for_nodes_conn`、`db::list_remaining_children_conn` 按最多 500 个 ID 分批读取，只为保留入口加载 metadata；`works::node_detail` 跳过书籍分支的重复初始加载。归属、忽略/人工独立/不同绑定边界、修订、进度、书签及字段均保持，仍在单一 SQLite 读取快照中执行，不增加文件名特例、缓存、扫描或迁移。505 个目录的回归覆盖跨批次排序、源身份、进度/书签和附件入口。

所有者实际应用索引以 SQLite 只读连接复制到临时数据库测量，真实索引和媒体没有写入。194 项目录五次原生详情查询由 2681–2725ms 降至最终 21–26ms；只在临时索引将目录显示名和文件夹名改为普通名称后为 24ms，整份书籍 DTO 相同。此数值是原生详情查询耗时，不是完整 Windows 窗口首屏耗时。

已安装 `frontend-design-codex`，新增本地 `.agents/skills/m2shelf-ui` 与约束参考，AGENTS 增加 UI 入口。该目录沿用现有忽略规则；全局 skill 和本地 skill 不属于公开发布载荷。产品规格与 D46/D48 同步本轮稳定行为。

验证：TypeScript、前端生产构建、83 项前端测试、135 项静态检查、Rust fmt、262 项 Rust 测试与严格 Clippy 通过。8 项默认忽略包括 5 项既有外网和 3 项所有者专用夹具，其中本轮大目录计时夹具已单独显式执行。产品组件浏览器夹具共 2436 项检查：四语言、深浅主题、900×640 / 1280×800 / 1920×1080；菜单、筛选/排序/搜索、绑定入口、定位 IPC、居中设置/添加库、独立子目录/附件、阅读控制/进度/书签/续读/全屏、系统主题和减少动态效果；另核验 9504 个文字对比度采样与 188 字符混合长标题。私人 `.tmp/ui-refinement-*` 保存前后截图、日志与验收说明。这些浏览器检查使用模拟 IPC，实际索引详情快照与原生 Rust 测试单独验证；本会话原生 UI 自动化不可用，未冒充真实 WebView、播放器进程或硬件鼠标返回键验收。

标准脚本完成 x64 主程序/helper 构建及路径隐私检查。本地未签名测试包 `bundle/local-test-20261008-010736/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `578E55A0DD194B63EA6161BD96DCF03EA739FF3F50B28A511DCAE94005DDF56B`；版本和五文件解压摘要已核验。正式包/边车、公钥和 Logo SHA-256 与基线一致，未修改已安装程序、签名、提交、推送或发布。本轮未新增迁移；运行本地包仍使用现有应用数据目录。

## 2026-10-08 漫画详情一致性与 Explorer 路径修复

`NodeDetail.comicBooks` 可选字段在书籍详情中由 `comics::populate_detail` 与子目录、附件一起从 `works::node_detail` 的同一 SQLite 事务快照生成；视频契约保持兼容。沿用既有独立分类/不同绑定/忽略边界，展开所属书籍的祖先目录，排除重复图片集和格式目录，收集这些已展开目录的非核心附件。没有阅读内容的附件目录及独立子版本保留入口；打开详情仅查索引。`ComicDetailPage` 顶部和书表采用同一数组计数，下级可读内容与其他资源分区，旧兼容加载拒绝过期响应；通用数量四语言改为“项”，共享目录行识别书籍数量而不标为视频或纯附件。

真实文件的普通路径可被 `ILCreateFromPathW` 识别，Rust canonical 生成的 verbatim 路径会失败。`player::shell_path` 仅在 Explorer/Shell 边界转换 disk/UNC 前缀，逐 UTF-16 单元保留 Unicode、空格、方括号等名称，Root/打开句柄/元数据检查不放宽。原生 PIDL 回归同时覆盖普通和 canonical 文件路径，以及 UNC 转换。

本轮补充完整详情回归，覆盖 14 个本篇卷目录和 194 个独立续作条目、展开的格式目录、深层附件、隐藏分支以及离线索引。所有者实际目录验证只使用临时应用数据库和私人 `.tmp` 快照，独立续作边界仅在该临时库模拟，不读取或修改真实应用数据库；真实媒体目录只读。两个实际目录分别返回 14 个所属书籍/续作入口、63 个 PDF/7Z 附件目录；所有表中书籍通过原生打开验证，PDF 有实际有界段读取，文件与图片目录的 Explorer 原生调用成功，源路径及全部文件 SHA-256 前后一致。旧段落的测试包与通过项是前一轮记录，不能替代本轮验收。

本轮 TypeScript、前端生产构建、81 项前端测试、135 项静态检查、Rust fmt、261 项 Rust 测试及严格 Clippy 通过；7 项默认忽略包括 5 项既有外网和 2 项所有者专用夹具测试，本次漫画真实目录夹具已单独显式执行通过。使用原生实际索引快照和产品完整样式，四语言、两主题、900×640 / 1280×800 的 336 项浏览器检查通过，包括独立续作与 7Z 附件目录导航；这不是用户真实数据库/WebView 的自动化验收。按项目脚本完成 x64 主程序/helper 构建和隐私检查，本地测试包为 `bundle/local-test-20261008-000802/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `1B06800B0CB7A7A08BF5566AB991DF61857FAA63AE6284A030CEDF7D6E9AB82C`，ZIP 解压后的五文件摘要已核验。未变更版本号、正式资产、公钥或 Logo，未签名、提交、推送或发布。

## 2026-10-07 后续修复：书籍识别、详情与 EPUB

Migration 0020 移除旧 COMIC/FOLDER-only 触发器，统一识别模式不可变约束；不重建 Root 表、不转换现有库。书籍单个文件模式使用兼容存储值 `VIDEO_FILE`，`comics.rs` 将 CBZ/PDF/EPUB 和图片集索引为隐藏 Root 下的独立 Node。完整成功才清理未见索引，忽略及增量未变子树保留，失败/取消不删除未读旧行。`App.tsx` 将成功创建的新 Root 排入扫描队列，等待已有 worker 结束后扫描；原生 SCAN_WORKER_BUSY 表示收尾/竞争，队列保留任务并有限频率重试，其他失败正常报告。既有库保持原模式。

`comics::owned_books` 从 SQLite 平铺所属下层书籍，保留册 ID、进度、书签和原路径；人工独立分类、不同绑定及忽略子树保留边界。`open_comic_in_explorer` 验证 Root、打开句柄和元数据后复用 native Shell 精确选择文件，图片集打开对应目录。支持提示固定在 hero 册数上方，核心书籍仍在其他资源之前。

`ebooks.rs` 支持 UTF-8/UTF-16，安全剥离普通外部 XHTML DOCTYPE 而不下载 DTD，仍拒绝内部实体声明。输出有限标题、段落、列表、引用、预格式文本与强调/上下标，不输出原书脚本、CSS、网络或字体；每章插图限制 3200 万总像素。`EpubContent.tsx` 只渲染安全 React 元素与本地 raster data URL，正文限制行宽、插图适应高度。章节读取串行并跳过过期队列，缩放不重读章节或重置滚动。阅读器共用底部 `BookmarkSelect`，删除上方重复标记。EPUB 章节操作与共享加载/错误/历史/扫描文案覆盖四语言。

添加库标题/关闭改为两列；集合顶层操作右对齐，类型筛选器完整复用标签样式；设置最大宽 980px 在主内容区居中，作者链接加粗。测试范围限定实际 `src`，防止私人备份的旧测试重复运行。

验证：前端 78 项、Rust 258 项通过；5 项既有外网测试保持忽略，真实 EPUB 测试默认忽略但已显式执行。所有者提供的两本书 58/12 章全部读取成功，源 SHA-256 不变；少量安全章节块只放私人 `.tmp` 用于实际封面/正文渲染。四语言/两主题/900×640、1280×800、1920×1080 修复检查 336 项，PDF/EPUB 回归 154 项通过，无书内外部请求。TypeScript、生产构建、静态验证 135 项、rustfmt 与严格 Clippy 通过。浏览器实际渲染及原生单元测试仍不等同于真实 WebView、Shell 点击及用户库端到端验收。

依赖筛查将 Vitest 固定至官方修复版 4.1.11，显式声明 `@testing-library/dom` 并更新 source-map-js/Tinypool；`npm ls --all` 完整，`npm audit` 为 0 项，升级后 78 项测试通过。仍使用 Vite 6，开发/构建需符合 PDF.js 的 Node ≥22.13 要求，本地通过 Node 24 验证。EPUB XML 增加有限深度预检，首部空白 run 使用一次 drain，避免恶意深层文档与大量空白块产生平方级处理开销；普通书籍仍通过全部章节检查。

标准 `build_windows_release.ps1 -Bundles none` 生成 0.5.11 x64 主程序/helper，私人打包脚本写入独立目录并验证解压摘要及构建路径隐私。最新测试包：`bundle/local-test-20261007-212743/M2Shelf-Portable-0.5.11-x64.zip`，SHA-256 `C87C67F723F63ADA0CE23A5AC9BAF7F487DC05076069E1EE744525603BD1A435`。未操作真实用户数据库、正式资产、公钥、Logo、版本、生产签名、提交、推送或发布。

本文记录仓库当前实现，供新开发者和新 Agent 定位代码。产品行为以 `PRODUCT_SPEC.md` 为准，稳定约束以根目录 `AGENTS.md` 为准。

## 漫画资源库与内置阅读器（本地未发布）

后续本地修订：migration 0019 增加不可变 `book_library_kind` 和 `video_subject_scope` 子类型列，保留原 Root 表/外键/身份及旧 VIDEO 混合行为；DTO 映射为 COMIC/EBOOK 与 ANIMATION/LIVE_ACTION。当时新库五类（含 DOUJIN）；现增加独立 ARTBOOK，并以 migration 0024 扩展 Root 策略。Bangumi 查询、缓存、评分和写入继续按 1/2/6 隔离，同人本默认关闭自动匹配但允许手动绑定，旧库及绑定不改写。为兼容当前 DTO，尚未完成 migration 19 的旧数据库重分类推迟到全部当前 DTO 列齐备的 migration 24 事务中执行；已经完成旧重分类的数据库不重复执行。

书籍标题保留卷号和 `:re`，具体子版清除会压过自身的父标题候选，最终硬冲突拒绝错误卷/续作。卷号支持中文和全角数字；通用目录只有一本书时保留该文件名的版本证据，多册目录不继承首册卷号。普通流程不替换旧绑定，历史错误需显式重新匹配所选。普通 ZIP 不索引为书，CBZ/PDF/EPUB/TXT 和图片目录保留；书籍增量配置版本提升以刷新旧识别。核心书表复用视频表格 class，附件 SQL 排除同一核心路径及直属图片页，子目录在其他资源区只展示一次；源码不删除源文件。

PDF `MAX_PDF_BYTES=512 MiB` 与单图片限制分开。`read_pdf_range` 复用四请求门禁、Root/打开句柄/修订/元数据前后校验，每次 ≤2 MiB；PDF.js NativePdfTransport 串行请求并在卸载中止，禁止自动整本预取。默认 fitPage 同时考虑视口宽高、DPR ≤2 / Canvas ≤16MP。文档与漫画共用设置面板入口和书签状态样式，统一 SVG 设置图标；路径去掉橙色库徽标，添加库去掉图标/识别 eyebrow。8MP 显示预览降低高分辨率漫画缓存成本，原始索引尺寸与源文件不变。

2026-10-07 在现有未提交 UI 上增量实现，不覆盖旧改动，不变更版本 0.5.11 或已公开 Release、Logo、生产公钥、updater。

- migrations 0015–0017：不可变 `library_roots.media_kind`、Node 漫画计数、`comic_books` / `comic_pages` / `comic_reading_progress` / `comic_bookmarks`，并保留旧绑定与人工别名数据扩展支持 Subject type 1。初版 COMIC/FOLDER 限制由 0020 替代，书籍也允许 `VIDEO_FILE`，统一模式不可变，旧数据保持原值。旧 Root 默认 VIDEO；旧表及其元数据不丢弃。册修订摘要基于有序页面的索引元数据，进度/书签/读取拒绝旧修订。
- `comics.rs`：独立只读书籍扫描，图片目录与 CBZ 册索引（普通 ZIP 仅附件）、自然排序、ZIP/ZIP64 中央目录分配前有界校验（16 MiB / 20,000 项）、错误保留和祖先计数。现有增量快照包含资源类型，未变化子树与归档保留索引，不解压/解码页面。视频逻辑作品归属读取 VIDEO 存储家族；书籍不参与视频聚合。
- `comic_reader.rs`：从 SQLite 获取册/页面，按需读取一个有界页面，通过规范路径及 Windows 已打开句柄验证 Root 归属，验证文件元数据、归档 CRC、格式与尺寸。使用二进制 IPC（`read_comic_page`），不新建协议或 broad fs 权限。原生并发最多 4；进度与书签事务提交。
- Bangumi：`search_for_kind`、自动候选池/评分/缓存按 ANIMATION 2、LIVE_ACTION 6、COMIC/EBOOK 1 隔离，旧 VIDEO 2/6 兼容；手动绑定服务端核验 Node Root。书籍证据使用目录/册名并保留卷与续作，不使用页面文件名；沿用三查询、五候选详情、运行 256 详情预算及熔断。
- `ComicDetailPage` / `ComicBookList`：共享海报与整理入口，卷册行支持双击/键盘阅读。`ComicReaderPage`：分页/双页/方向/宽页/滚动/Webtoon/缩放/全屏/快捷键/续读/书签；默认 LTR，保留已有设置，上下控制条常驻且不遮挡正文。
- `ComicPageCache`：每本书独立，2 个读取并发、最多 12 页/128 MiB（字节加解码像素估计）；远页撤销 URL，排队过期需求取消，在途结果只进入原书的有界缓存，卸载后丢弃；保留尺寸用于稳定滚动占位。可视页解码成功后才更新进度，700ms 节流，离开时串行刷新。
- Root/Node DTO 添加 mediaKind 和漫画计数；AppSettings 的 comicReader JSON 沿用 settings 表。全部资源新增会话内类型筛选；`list_recently_watched` / watchedAt 等兼容字段仍保留，但 UI 为最近打开，查询合并视频历史与每 Node 最新漫画阅读并携带 comicBookId 供续读。搜索包含册名，不枚举磁盘。
- 新文案在独立 typed `comicMessages.ts` 四语言资源，`comics.css` 在 workspace 层之后加载；默认窗口与 900×640 支持。未引入 OpenComic 的 GPL 代码、素材或新的字体。

验收记录见 `COMIC_INTEGRATION.md`。源码门禁与虚构 IPC 浏览器检查不等于用户真实媒体库的原生验收；没有操作真实媒体、账号或生产密钥。

本轮最终本地包为 `bundle/local-test-20261007-173657/M2Shelf-Portable-0.5.11-x64.zip`（未签名，0.5.11 不变），摘要见验收记录。72 项前端测试、254 项 Rust 测试（5 项既有网络测试忽略）、135 项项目验证、TypeScript/build/fmt/严格 Clippy 通过；四语言/两主题与最小/默认窗口浏览器夹具共 619 项检查通过。Windows 主程序/helper 构建、x64 身份、构建路径检查和 ZIP/解压摘要通过；正式包及边车逐字节恢复，没有提交、推送、签名或发布，也未操作真实用户数据库。

### 漫画匹配与 PDF/EPUB（同轮本地增量）

部分失败书籍库不再整体跳过匹配；仅有可读册或可读后代的作品/系列进入 type 1 候选，视频系列规则不变。清理话数与完结后缀，卷号保留为具体版本证据，不把合集年份作为硬出版年约束。忽略警告存于独立 settings 键，DTO 携带 `warningsIgnored`，不改扫描结果/基线。

Migration 0018 给 `comic_books` 添加 `document_format`（PDF/EPUB）；保留既有文件容器 source_kind 存储兼容，通过显式格式分派，不把 PDF 交给 ZIP 读取器。`ebooks.rs` 用 lopdf 索引 PDF、roxmltree/zip 读取 EPUB spine 和安全章节块；`read_book_document` 复用修订、Root/打开句柄、元数据及四请求上限。EPUB 验证章节大小/CRC，仅返回文字及有界本地插图。

`DocumentReaderPage` 使用本地 PDF.js worker（DPR ≤2、Canvas ≤16MP）或 React 章节块，复用串行进度/书签，不执行脚本/请求网络。Vite 仅打包 CMaps/wasm/license，不附带字体。PDF.js 需要 Node ≥22.13；本地使用 Node 24。`WindowTitlebar` 配合 decorations:false 和四项最小窗口权限，与主体共享主题。海报基准约 +15%，Logo、采样缓存不变。

## 全部资源展示开关（未发布）

`AppSettings.allResourcesFlattened` / Rust `all_resources_flattened` 使用既有 SQLite settings 键值表，不新增 schema migration；缺省 false。设置页复用既有开关样式和序列化自动保存。App 从该持久设置派生 folders/works 展示，复用 `AllResourcesResult.nodes` / `.works`，导航快照不再保存聚合模式，避免返回页面覆盖最新选择。保存失败（包括设置页卸载后失败）按既有请求版本保护回滚；模式变化清空编辑选择。四语言说明明确只影响全部资源页面。后台扫描、逻辑归属、详情和 Root 识别模式不受开关控制。

PR Windows CI 暴露 TEMP 8.3 短路径与注册 Root 长路径不一致的测试夹具问题。扫描相关夹具在规范化临时父目录下建立，保留原有断言；仅测试代码改变，不关闭路径校验或放宽扫描边界。

2026-10-06：PR #1 的 Windows CI（run 37487682033）通过后已 squash 合并到 main，提交 `9fc5b28`；本地 main 同步。展示开关是合并后的本地未发布修改。45 项前端测试、230 项 Rust 测试（5 项既有外部网络测试忽略）及 120 项项目校验通过；TypeScript、前端 build、rustfmt 和严格 Clippy 通过。新增回归覆盖四语言、深浅主题状态、选择持久化、重启恢复和卸载后保存失败回滚；未进行新增开关的原生窗口视觉实测。未创建新 tag/Release，也未替换已有安装或处理签名密钥。

已通过 `scripts/build_windows_release.ps1 -Bundles none` 和既有 Portable 封装脚本生成本地未签名测试包，位于 `bundle/local-test-20261006-234636/`；已解压供用户运行。主程序、helper 的 x64 身份和构建路径检查以及 ZIP / 解压文件校验通过。版本号仍为 0.5.11，不代表新的正式 Release；原正式 ZIP 和校验文件已逐字节恢复，未推送、签名或替换已安装程序。测试包继续使用应用现有数据目录，不是数据隔离环境；原生界面效果等待用户检查。

2026-10-07 关于页精简后，49 项前端测试、230 项 Rust 测试（5 项既有外部网络测试忽略）、120 项项目检查、TypeScript、前端构建、rustfmt 和严格 Clippy 通过。使用虚构数据在浏览器检查四语言、深浅主题及 1280×800 / 900×640 共 16 组布局，两个关注链接和单条感谢保留，未访问真实数据库。新本地 Portable 测试包位于 `bundle/local-test-20261007-003145/`，完成 x64 / helper 身份、构建路径、ZIP 与解压文件校验；原正式包已逐字节恢复，未提交、推送、签名或发布。本次原生界面效果仍由用户检查。

Bangumi 绑定标题可点击，在系统默认浏览器中打开对应官方条目页面。后端读取当前绑定的 Subject ID 并生成固定 https://bgm.tv/subject/{id} 地址，不接受任意外部 URL。

按最新界面要求，详情页不再渲染别称区块；自动补全、缓存、别称搜索及绑定跳转保持可用。

WorkDetailPage 的资源来源折叠区位于 detail-content 最后；来源数量只显示在该折叠区，不再占用顶部标题区域。

本次 PR 规则和可靠性修订已于 2026-10-06 完成 Windows x64 本地构建及 Portable 打包，并更新现有安装。主程序、辅助程序通过版本、身份、私有构建路径和复制后 SHA-256 检查，原生窗口启动正常；更新前保留程序和 SQLite 一致备份，升级后 quick_check 正常，10 类原始身份与用户数据摘要一致。旧库没有启动扫描设置时按规则保存 false，数据库迁移至 14。此构建保留 0.5.11，不更新公开 Release、tag、公钥或正式签名。当前验证结果见下文。

## PR 规则统一实现

本轮可靠性修订：WorkTarget 摘要排除观看记录、标签和无关时间戳，增加所属文件、独立边界和当前分组成员；成员索引预计算以避免大组重复计算。作品事务单独验证完整有序来源集，不使用普通批量编辑的 500 项上限。`change_work_binding` 在事务内返回 `WorkBindingChange`（旧缓存路径与封面快照），封面阶段不再提交后采集状态；`retry_work_bangumi_cover` 接受可选 `failedSourceNodeIds`，处理损坏缓存及浏览器解码失败，范围受当前 WorkTarget 约束。列表、目录浏览和普通/聚合详情共用 deferred 读取快照；单条分类和祖先刷新使用 immediate 事务。详情与浏览检查隐藏祖先，过期详情刷新后返回资源库；隐藏管理继续保留恢复所需数据。

设置“关于”保留“关注作者”的 Bilibili 链接及独立“特别感谢”信息行，使用 dt / dd 分列显示 Juvenile_A；移除 X 指引、原作者/维护角色/Created by 重复署名，四语言一致。原生 X 白名单仅保留兼容，不再显示入口。构建脚本设置实际 `M2SHELF_BUILD_DATE` 并恢复环境；直接开发构建未提供日期时为 `unknown`，界面显示不可用。回归涵盖千来源事务回滚、失效目标、损坏封面、读取并发和弹窗焦点。当前改动尚未正式发布；公开 v0.5.11 状态见文末，本地构建与公开资产须区分。

### 工作区视觉改版（未发布）

`src/main.tsx` 在原组件 CSS 后加载 `src/styles/workspace.css`。该层统一浅/深主题语义变量、中性纯色表面、272px 侧栏（1000px 及以下 248px）、36px 常用控件、24px 页面标题及 20 / 24px 内容间距。设置由浮动卡片改为平面分区，独立感谢行与其他 metadata 对齐；集合顶栏取消固定大面积留白。独立搜索表单改为标题下一行居中，最大宽 880px、输入/范围/提交高 48px。复合输入的内层轮廓取消，只在外层显示单一焦点框。设置页面停止 Flex 纵向拉伸，按内容高度增长，且 `.content-scroll.is-settings` 使用相同表面，修复首屏背景截断后露出不同底色。最近观看、收藏夹、目录、详情、弹窗和空状态共用视觉体系。海报按钮按图片比例定位，避免不同文字行数影响位置；不修改 `PosterImage`、预览 LRU、Canvas 采样或导航状态管理。Logo 文件、公钥、updater、数据库和媒体源边界未改变。

后续视觉协调将品牌区设为 80px、导航项 40px，并拉开深浅 surface / section / 字段 / 说明层级。设置 header/layout 左对齐且最大 980px；默认视图和三个浏览开关放入 `settings-preference-list`，开关右缘一致，1100px 以下 Select 自然堆叠。普通字段、扩展名、关于品牌和 metadata 不再逐行画线，资源库/维护对象卡片仍保留低对比边框。普通选择、标签和菜单 hover 使用中性 token，品牌色不变。

`SettingsPage` 去除专属底栏，标题旁 `role=status` 使用四语言既有保存文案：初始读取为空、实际保存中持续显示、成功后保留 3200ms，再以 180ms 淡出并清空。计时 effect 在新保存或卸载时清理；最后保存失败不误报成功。持久化队列和父级失败回滚仍使用原机制。版本仍为 0.5.11，未提交、推送或发布，也未执行生产签名。

上一轮协调验证：51 项前端测试（新增保存回执、计时重置、保存中及失败反馈回归）、121 项项目检查、TypeScript 与前端构建、rustfmt、230 项 Rust 测试及严格 Clippy 通过；5 项既有外网测试按原配置忽略。虚构 IPC 数据完成四语言、深浅主题、1280×800 / 1000×700 / 900×640 共 360 项页面/弹窗布局检查，另检查运行中系统主题变化。没有连接真实数据库或媒体盘，不替代原生视觉验收。标准脚本生成主程序/helper 和独立未签名 Portable 测试包 `bundle/local-test-20261007-020055/`，通过 x64/helper 身份、构建路径、ZIP 与解压内容校验；正式 ZIP 和边车逐字节恢复，未覆盖已有安装。Vite 的既有大 chunk 提示与 MSVC 链接输出提示仍存在，不影响本轮门禁通过。

背景与搜索布局修订验证：上述前端和 Rust 门禁再次通过；虚构 IPC 浏览器场景增加 1480×930 窗口、中段滚动背景覆盖、搜索下一行居中及鼠标/键盘单焦点框检查，共 544 项检查通过，系统主题实时变化正常。标准脚本生成独立本地未签名测试包 `bundle/local-test-20261007-021442/`，ZIP、解压内容与 helper 校验通过；保留原正式包、版本号和 Logo，未提交、上传或发布。原生实际库视觉验收由项目所有者进行。

本轮验证：49 项前端测试、230 项 Rust 测试（5 项既有外部网络测试忽略）、121 项项目检查、TypeScript、前端 build、rustfmt 和严格 Clippy 通过。虚构资源在四语言、深浅主题、1280×800 / 900×640 下完成 192 项页面/弹窗布局检查；另验证运行时跟随系统从浅到深切换，感谢标签/姓名分列间距及海报按钮框内定位。浏览器夹具不连接真实数据库或媒体，不能代替用户原生窗口视觉验收。通过标准 Windows 构建与 Portable 封装生成 `bundle/local-test-20261007-011131/` 本地未签名测试包（仍为 0.5.11），完成 ZIP 和解压文件校验，原正式包与校验文件逐字节恢复。未提交、推送、签名或发布；原生效果等待用户检查。

`logical_works.rs` 从批量读取的 SQLite Node/文件/绑定计算逻辑归属，扫描、恢复分类、升级迁移、作品库及普通自动匹配共用。作品候选仅限拥有视频的 WORK/AUTO_WORK，系列仅保留手动绑定。保守编号分卷在 FOLDER 模式归属父作品，保留人工/绑定/隐藏边界，不新增作品实体或改变源身份。

`works.rs` 查询所属内容并生成 WorkTarget（有序来源 ID 与快照摘要）。普通/聚合 NodeDetail 共用 nestedMediaFiles、expandedFolderIds、recognitionWarnings；前端 P2 平铺视频，保留附件/目录入口、相对目录和来源，来源区在底部。Bangumi 整组命令事务核验来源及快照，复用 Subject 与封面下载，保护手工封面；其他聚合菜单进入 SourceChoiceDialog。

migration 0014 增加 library_scan_health；逐库结算成功基线与错误，listRoots 返回健康。无变化后台完成仅刷新 Root 状态。数据库初始化区分新库 true / 旧库无设置 false，并保留既有选择。alias_sync.rs 维护进程级32 Subject 预算与 provider 熔断，settings 游标轮换，前端启动空闲触发一次。

`.github/workflows/windows-pr.yml` 使用既有固定 Action 版本及 Node22/Python3.12/Rust1.88，在 PR 中执行 npm ci/check、rustfmt、locked tests 和严格 Clippy，不签名或发布。迁移验证摘要从迁移文件清单生成。

Vite 的开发 watcher 排除原生源码、Portable 打包、临时测试、工具及 Playwright 产物，避免 Windows 在创建或删除 EXE 时的文件锁使开发预览退出。前端源码继续正常热更新。

本次验证：35 项前端测试、230 项 Rust 测试和120项项目检查通过；5项既有外部网络测试按原配置忽略。TypeScript、生产前端构建、rustfmt 和 all-targets 严格 Clippy 通过。虚构资源完成四语言、深浅主题及1280×800/900×640共16组详情和关于页面布局检查；扫描健康与来源选择界面另行核对。真实生成的 Unicode/特殊字符测试视频通过原生播放器启动及精确 Explorer 选择，后者补齐线程 COM 初始化，并用回归测试验证初始化引用平衡。

## 当前状态

- 版本：`0.5.11`
- 目标：Windows x64 桌面应用
- 前端：React 19、TypeScript 5.8、Vite 6
- 客户端：Tauri 2、Rust 2021
- 数据：SQLite（`rusqlite` bundled）
- 网络：`reqwest` + rustls native roots，使用系统代理
- 主要外部服务：Bangumi 官方 API / 封面主机，以及 M²Shelf GitHub Releases 更新清单与资产

仓库没有独立服务器。所有数据库访问在 Rust 中完成，前端通过类型化 Tauri 命令通信。

启动资源库扫描与作品聚合视图此前已完成 Windows x64 本地构建，尚未签名或发布新的分发版本。`scripts/build_windows_release.ps1 -Bundles none` 成功生成主程序和更新辅助程序，并通过其架构与构建路径检查；该次环境配置检查未执行 NSIS/Portable 打包。`works.rs` 在现有 Node 索引上生成只读分组，`AllResourcesResult.works` 与 `get_work_detail` 提供聚合卡片和来源详情；原目录查询与 Node 身份继续保留。`AppSettings.auto_scan_on_startup` 使用已有 settings 键值表持久化，新库缺省为 true、旧库无设置缺省为 false，明确值保留，该开关继续使用 settings；增量快照另以 migration 0011 保存。前端等待初始化及扫描监听就绪后仅尝试一次静默启动扫描，使用 `ScanProgress.background` 区分手动任务，仅在终态 `libraryChanged` 为 true 时重载索引；未变化时保留现有显示。绑定修改后重新计算作品分组，沿用请求代次保护。

前端回归测试入口为 `npm test`（Vitest、jsdom、Testing Library），测试使用虚构资源和 IPC mock；Rust 扫描测试补充了新增集数、季区分、深层目录归并、改绑拆分和元数据保留场景。Windows 原生环境已补齐 Rust/Cargo 1.98.1、rustfmt、Clippy 和 Visual Studio Build Tools 2022，Tauri 环境自检通过。首次原生验证修复了隐藏条目测试的分类准备，以及作品视图中显式 ` - 01` 集号和 `S02E01` 季集号的处理，保留裸数字续作标题。该次原生环境准备验证为199项 Rust 测试、15项前端测试及120项项目校验通过；本次 PR 修改的最新结果见上文。回归覆盖深层增量变更、文件夹/文件模式的未变化子树复用、BDMV、离线/取消基线保留及隐藏恢复。开发与构建命令见 [Windows 本地开发](WINDOWS_DEVELOPMENT.md)。本地构建不代表正式签名发布。

本轮增加 `modified-desc` / `modified-asc` 排序。`db.rs` 的 `hydrate_file_modified_times_conn` 用分批递归 SQL 查询视频与附件修改时间，排除隐藏后代，并随 Node DTO 返回 `latestFileModifiedAt`；`works.rs` 合并来源时取最大值。`format.ts` 使用真实时间戳比较、缺失置后，`FileModifiedTime` 统一显示；作品、目录及收藏夹可用，目录直属文件列表也支持。隐藏条目入口已从 Sidebar 移到 SettingsPage 的资源库区，对话框仍由 App 管理，恢复后的索引刷新和焦点返回继续保留。 本轮使用虚构 IPC/媒体数据完成四语言、深浅主题和 1280×800 / 900×640 窗口检查，并验证系统主题切换、列表时间显示及切换其他排序后隐藏。浏览器验证不访问真实媒体或应用数据库。

## 入口和目录

### 前端 `src/`

- `main.tsx`：React 入口和 i18n Provider；
- `App.tsx`：启动装载、页面切换、扫描事件、导航历史和跨页面操作；
- `types/media.ts`：前端 DTO、语言、主题、分类、排序和设置类型；
- `lib/api.ts`：唯一的 Tauri invoke 封装；
- `lib/i18n.tsx`：`zh-CN`、`en-US`、`ja-JP`、`ko-KR` 文案及标题选择；
- `components/UpdateBanner.tsx`、`UpdateDialog.tsx`：更新可用提示，以及紧凑的说明、下载进度和安装确认对话框；设置/About 页面只保留同层级的自动检查开关与手动检查按钮；
- `components/PosterImage.tsx`、`lib/poster.ts`、`hooks/useCoverDataUrl.ts`、`hooks/usePosterViewportLifecycle.ts`：直接显示 Rust 准备的 DPR 档位本地缩略图；稳定m2poster地址、浏览器原生lazy调度和原生有界编码/派生文件复用，滚动不删除src；无前台 Canvas、位图 LRU 或二次重绘；
- `pages/`：Onboarding、All Resources、Browse、Search、Recently Watched、Favorites、Work Detail、Settings；
- `components/`：海报网格、文件列表、标签筛选、上下文菜单、编辑模式和对话框；
- `styles.css`：语义主题变量、布局和响应式样式。

前端没有 React Router 或独立全局状态库。`App.tsx` 维护轻量页面状态，并结合 `window.history` 与目的地快照实现返回和滚动恢复。扫描事件监听在应用生命周期内只注册一次，通过最新回调引用避免页面状态变化导致重复监听；异步注册结束后会用原生扫描快照补偿注册窗口内的终态事件。

### Rust `src-tauri/src/`

- `main.rs` / `lib.rs`：Tauri 入口、状态初始化、迁移、命令注册和窗口生命周期；
- `models.rs`：Rust 领域模型和序列化 DTO；
- `commands.rs`：资源库、浏览、搜索、设置、匹配、缓存、标签、收藏夹和原生操作命令；
- `db.rs`：连接、migration、查询、事务、自然排序和持久化设置；
- `incremental.rs`：启动目录项快照、差异目标规划与成功后基线保存；
- `scanner.rs`：只读目录遍历、视频/附件索引、BDMV 处理、分类和旧行清理；
- `title_extractor.rs`：标题、季度、年份、字幕组和文件噪声提取；
- `auto_match.rs`：有界多查询、候选合并、评分和置信度门禁；
- `bangumi.rs`：官方搜索、Subject 获取和封面请求；
- `cache.rs`：应用封面缓存校验、同目录原子提交、读写/清理屏障与拥有文件清理；
- `player.rs`：播放器测试、字面参数启动及带线程 COM 生命周期保护的精确 Shell 文件定位；
- `window_state.rs`：窗口尺寸校验、恢复和保存；
- `update.rs`：固定 GitHub 清单、规范稳定 SemVer、下载状态、有界网络、SHA-256 与 Ed25519 验证；
- `portable_update.rs`：Portable 事务准备、helper-ready、受限解包、替换、健康回执、SQLite/文件回滚和恢复提示；
- `single_instance.rs`：Windows 单实例互斥锁及已有窗口唤醒；
- `bin/m2shelf_updater.rs`：随 Portable 分发的更新 helper，同时为受控线下签名/发布提供严格的 identity、sign 和公钥 verify 命令。
- `tools/offline-key-init/`：独立 Cargo crate，仅用于隔离 Windows 账号首次建立或轮换生产 Ed25519 信任根；不会进入主 crate、CI、NSIS 或 Portable，分发 updater 也不再包含 keygen。

### 配置与脚本

- `src-tauri/tauri.conf.json`：窗口、CSP、asset scope、包标识和图标；
- `src-tauri/capabilities/default.json`：最小 Tauri 权限；
- `src-tauri/icons/`：用户确认母版及派生的 PNG、ICO、SVG；
- `scripts/validate_project.py`：跨源码和构建契约验证；
- `scripts/run_validate.mjs`：先探测可用 Python 解释器并跳过无效的 Windows Store 别名，再运行验证器；
- `scripts/build_windows_release.ps1`：依次执行 Tauri 无封装构建、锁定构建 updater helper、NSIS 封装，确保封装采用最终原生载荷；验证稳定版本、x64 PE、产品元数据和隐私路径，并输出固定命名安装包及 SHA-256。安装包解出的 helper、MOBI worker、源码包与声明须与 Portable 对应文件逐字节一致，主程序仅允许单个 Tauri NSS/UNK 分发类型标记的三字节差异；
- `scripts/build_offline_key_init.ps1`：只编译独立密钥初始化工具；先执行该 crate 的 fmt/test/clippy，再做锁定依赖、路径重映射、x64 PE、隐私扫描和 SHA-256，并只写入全新的版本化交付目录；不会运行 `init`、覆盖旧交付或接触密钥材料；
- `tools/portable-key-tool/`：非分发的可移动密钥工具；提供一次性 `migrate-dpapi`、只读 `verify-key` 和长期 `sign-release`，直接复用 `m2shelf_lib::update` 的签名与验签实现；
- `scripts/build_portable_key_tool.ps1`：对可移动密钥工具执行锁定 fmt/test/clippy/release 构建和 x64/隐私/校验和验证，不执行迁移或签名；
- `scripts/build_portable.ps1`：Portable 目录和 ZIP；
- `scripts/generate_update_manifest.ps1`、`scripts/sign_update_offline.ps1`：保留的旧 DPAPI 签名兼容实现，不再作为普通发版入口；
- `scripts/sign_update_from_usb.ps1`：日常生产签名入口；只定位唯一 USB 加密密钥和当前候选，由 Rust 工具内部交互解密、签名、自验并生成固定八项返回包；
- `scripts/publish_signed_release.ps1`：在本地和远端条件全部匹配后创建、核对并发布不可变 Release；
- `.github/workflows/windows-release.yml`：固定 action commit 的质量门禁和无签名 Windows 候选构建，只上传资产、校验和与来源证明；
- `scripts/generate_icons.ps1`、`build_brand_assets.ps1`：从固定母版生成图标。

## 数据库

`db.rs` 在应用启动时按序执行 `src-tauri/migrations/`，并记录 schema 版本。迁移必须只增量升级。

当前 migrations：

1. `0001_initial.sql`：`library_roots`、`nodes`、`media_files`；
2. `0002_mvp.sql`：视频统计、`metadata_bindings`、`settings`、`scan_runs`；
3. `0003_resources_and_cover_status.sql`：`resource_files` 和封面错误；
4. `0004_multilingual_metadata.sql`：英、日、韩 Bangumi 标题；
5. `0005_user_tags.sql`：`tags`、`node_tags`；
6. `0006_watch_history.sql`：`watch_history`；
7. `0007_favorite_folders.sql`：`favorite_folders`、`node_favorite_folders`。
8. `0008_bangumi_subject_type.sql`：为绑定增加 `provider_subject_type`；旧记录兼容默认动画 type 2，新绑定只允许动画 type 2 或真人影视 type 6。
9. `0009_library_recognition_mode.sql`：为每个 Root 保存 `FOLDER` / `VIDEO_FILE` 识别方式；旧 Root 默认 `FOLDER`。
10. `0010_confirmed_title_aliases.sql`：保存用户手动确认产生的本地标题别名观察，以来源 Node 外键级联清理，并按规范化别名建立查询索引。
11. `0011_incremental_scan.sql`：每个 Root 的目录项快照 JSON，删除 Root 时级联清理；旧索引与绑定不变。
12. `0012_provider_aliases.sql`：向 metadata_bindings 增加 provider_aliases_json，旧绑定默认空数组。
13. `0013_alias_sync.sql`：保存按 Subject ID/type 去重的官方别称缓存与完成状态。
14. `0014_scan_health.sql`：逐库扫描健康及最后尝试/成功时间；应用迁移事务同时从已有索引重算自动分类，保留用户元数据。

关键关系：

- 一个 Library Root 有多棵 Node 树；
- Node 通过 `parent_node_id` 形成同 Root 层级；
- 视频和附件分别落入 `media_files` 与 `resource_files`；
- 每个 Node 最多一个 Bangumi 绑定；
- 人工确认别名按来源 Node 保存；同一规范化文本只有在全部观察一致指向同一 Subject 时才可复用；
- 标签、收藏夹通过关联表实现多对多；
- 视频观看历史每个 Node 一行，漫画阅读进度每册一行；最近打开按 Node 合并最新记录，删除 Node/册时外键级联；
- `settings` 同时保存 AppSettings（含 `auto_check_updates`）、窗口尺寸和分作用域排序键；更新器运行态和下载进度不写入 SQLite。

## 核心调用流程

### 启动

Rust 先取得 Windows 单实例锁，再以隐藏状态创建主窗口，创建应用数据目录、打开 SQLite、执行 migrations，并在首次显示前恢复经过 DPI/工作区校验的窗口尺寸。第二个普通启动会唤醒已有窗口后退出。前端先独立应用持久化语言和主题，在 React 首屏提交后通知原生窗口显示；其余 bootstrap、资源库、排序、扫描状态、全部资源和最近观看继续并行装载。若上一轮 Portable 更新已自动回滚或需要人工恢复，bootstrap 会持续返回尚未确认的恢复状态，且该结果独立于其他并行初始化请求落地；前端以本地化模态警告持续展示，只有用户明确确认且原生清理成功后才移除持久通知。

### 扫描

启动扫描先通过 `incremental.rs` 只读枚举元数据并比较 SQLite 快照，使用 SHA-256 摘要保存各目录直接子项，不读取视频内容或仅依赖根目录 mtime。Folder 模式规划最小已索引祖先目标，保留未变化子树并更新祖先计数；VideoFile 模式保留 Root 清理范围，但只遍历变化分支，并批量读取 SQLite 旧条目来保留未变化物理子目录中的 Node、附件及计数。扩展名、识别方式和隐藏路径纳入快照配置，手动扫描使相关 Root 基线失效。索引过程无新增错误且未取消才保存成功 Root 在扫描前采集的快照；读取失败的 Root 保留索引与基线，不阻碍其他可访问 Root 建立基线。快照差异决定终态 `libraryChanged`，后台进度事件不展示横幅或 toast，无差异不触发集合/详情重载。


前端添加 Root 时先在同一个四语言模态框选择资源类型及对应识别方式，再把选择随 Root 写入 SQLite。`scanner.rs` 的 `FOLDER` 分支原样保留目录树、分类和局部扫描；`VIDEO_FILE` 分支递归只读遍历，把普通视频以真实文件路径创建为隐藏 Root 下的扁平 `AUTO_WORK` Node，每个 Node 挂一个媒体文件并独立进入绑定，BDMV 则按一套结构聚合为一个 Work。非视频资源挂在隐藏 Root，不成为作品。文件 Node 的局部重扫请求由 Rust 升级为整 Root 扫描；只有完整无错误遍历才清理未见旧 Node。`db.rs` 更新 Node、文件、计数和分类。Rust 以扫描生命周期互斥锁和独立 worker 活跃标记串行化扫描、匹配现有资源、清缓存、删除 Root 与更新退出准备；活跃状态持续到后台线程完整退出，不能在终态事件与线程收尾之间启动第二个 worker。完成后，未绑定且合格的 Node 可进入自动匹配；人工分类和应用元数据不被普通扫描覆盖。自动匹配在每个 Node 开始时发布活动项，并在结果落定后立即发布累计的成功、未匹配和错误数；旧 `auto_match_pending` DTO 字段仅为前后端兼容保留且始终为零，当前界面不再展示待确认列。

### 自动匹配

`title_extractor.rs` 生成结构化证据，并仅对具有年份/技术段的多点发行名把点号视为分隔符。影视发行名中的全角方括号、嵌套 HDR/字幕等技术组使用平衡括号清洗；相邻 CJK 与拉丁标题会保留组合证据并拆成独立候选，电影、影视、Movies 等通用父目录不占查询名额。显示名与真实名不同的情况下，真实文件夹或文件标题仍紧随主标题进入三查询计划。`auto_match.rs` 公平合并最多三个官方搜索的候选，依据多语言标题、季度、年份、版本和类型评分。高置信结果只补全胜出项以自动保存官方别称，其余结果最多补全五项，详情以两路小批并发执行。单次匹配运行最多新发起 256 个 Subject 详情请求，同一 Subject 复用本轮缓存；预算允许时为每个后续 Node 预留一次未缓存详情机会，避免前部 Node 独占预算。详情服务出现提供方级故障后本轮停止新详情请求并继续以搜索元数据评分。

最终排序后的最高候选只要达到 `direct_threshold`（当前默认 60）、没有强季度/年份/版本/类型冲突，就直接写入绑定；不再要求与次高候选保持分差，也没有用户可见的 Pending 结果。主关键词的 Bangumi 第一项在本地证据足够具体时可提升到该直接门槛，但全部硬冲突仍在提升后执行；普通匹配候选仅为逻辑作品，系列可手动绑定。`automatic_threshold`（当前默认 82）继续用于识别可跳过更多详情补全的高置信快路径，不是唯一写入门槛。候选同分时以提供方排名稳定决胜。`bangumi.rs` 在 VIDEO Root 只接受动画 type 2 与真人影视 type 6，在 COMIC Root 只接受书籍 type 1，不属于当前 Root 的 Subject 类型保持强冲突；`provider_subject_type` 随绑定持久化，使真人影视可在重启后重新读取详情和重试封面。普通路径不替换绑定或手工封面，显式批量重匹配仍经过相同直接门槛和硬冲突保护。

`commands.rs` 在用户明确选择并绑定 Bangumi 条目时，从当前 Node 自身的显示名、真实文件夹或文件名和代表性视频标题生成有界清洗别名，与绑定一起事务写入 `confirmed_title_aliases`；父目录上下文、路径和自动绑定结果不会进入表，入库不会再次剥离已提取出的季数或年份。`auto_match.rs` 按证据顺序查询这些本地观察：采用第一个有记录且其全部来源一致指向一个受支持 Subject 的别名；若该高优先级别名自身有歧义就回退普通官方搜索。唯一 Subject 获得官方详情补全优先级，同时仍执行普通有界官方查询，因此别名过期、详情失败或硬冲突时可继续选择搜索候选。确认别名只提供标题精确信号，不能反向伪造官方季数、年份或版本证据；复用结果仍需通过当前 Node 的硬冲突和系列精确标题保护。清除或替换来源绑定及删除来源 Node 会移除对应观察。该机制不引入新的第三方标题 API，也不把用户本地标题上传到 Bangumi 之外的服务。

目录或显示名没有年份时，提取器会从视频文件名补取唯一占优年份，并区分标题数字、后出现的真实发行年以及 `1920x1080`、`2048×1080` 等分辨率；文件名提供后续真实年份时，会恢复 `Blade Runner 2049`、`2001 A Space Odyssey` 一类位于标题任意词位但被误作年份的四位数字。包含多个不同年份的发布名或仅由文件名推断的年份作为排序证据而不构成硬冲突；明确写在目录或显示标题中的单一年份仍可阻止错误绑定。纯四位数字片名只有在文件名还提供独立发行年时才受限放行，单个歧义数字文件保持不查询。普通纯标题查询之后，只有有效主标题且未占满三次查询预算时才补充“作品名 + 年份”，所以不会替换文件原名、真实文件夹名或多语言独立候选。

### 封面

Bangumi 封面下载到活动应用缓存，Node 保存实际缓存路径和失败原因。本地手工封面也复制到缓存。两类写入均使用目标目录内 UUID 临时文件并原子替换，并在提交前校验格式、字节数和像素尺寸；旧缓存读取也复验像素尺寸。失败时保留旧成品和有效绑定。同一匹配运行遇到封面 CDN 的提供方级故障后停止继续放大请求。清缓存或物理文件丢失后，扫描候选会沿用绑定中保存的 Subject 与图片 URL 只恢复封面，不重新搜索、改绑或覆盖手工封面。普通读取/写入共享缓存操作屏障，显式清理独占屏障并在扫描或自动匹配运行时被后端拒绝，因此文件变化和 SQLite 路径更新不会交错。切换缓存目录只影响新写入；旧路径继续可读，清理范围仍受应用拥有目录与文件名限制。

### 浏览与导航

Rust 返回已 hydrate 的 Node DTO；列表所需的 Bangumi 绑定与用户标签按最多 500 个 Node 分块批量查询，避免全部资源和目录浏览退化为每项两次附加 SQL。`Database::search` 也在同一个 deferred SQLite 读事务中完成 Node 命中、文件命中及其所属 Node 补齐、批量绑定/标签 hydrate、自然排序与最终截断，确保本地搜索结果来自同一快照且不出现逐项查询。前端按当前语言选择标题；主列表、详情与搜索结果共用单个PosterImage与稳定m2poster地址。实际帧宽/DPR确定后才设置图片src；浏览器原生lazy调度首屏及附近图片，滚动不撤销地址。WebView自定义协议的缓存缺口由原生32 MiB/4096条编码LRU和4096条已校验派生文件租约补足；四个冷读取通道复用SQLite连接与缓存作用域。显示不再经过Base64 IPC、JS解码队列或128图片淘汰，单项来源/修订变化仍拒绝旧结果。原图、四档、缺失重建、PDF、后台任务和容量边界保留。全部资源、搜索、最近观看、收藏夹和每个 Root 各有会话快照。集合与 Root 加载器分别维护请求代次，只有最新响应可提交数据或关闭 loading；收藏夹 folders/nodes 共享 epoch 与 pending 集合，避免一个旧请求提前结束另一个请求的 loading。历史返回恢复快照；资源库与收藏夹恢复会重新查询当前行，避免把旧业务数据写回 UI。

Bangumi 手动弹窗为每次预填、搜索和绑定维护 Node ID 与请求代次。关闭弹窗、切换 Node 或手动修改关键词会使旧异步结果失效，旧预填不会覆盖用户输入，旧搜索结果不会显示到新关键词或新作品，旧绑定回调也不会关闭或刷新新作品的弹窗；绑定提交期间输入保持锁定。

### 播放

`player.rs` 以程序路径启动，并只把媒体绝对路径作为一个独立字面参数传入，不经过 shell，也不附加 mpv 专属的 `--`。mpv/VLC 的显式测试可执行有界 `--version`；其他 GUI 播放器只校验已选择的 `.exe`，避免测试参数反而唤起空窗口。只有成功 spawn 后，`db.rs` 才 upsert 最近观看记录。

### 稳定更新

前端启动后仅在 `auto_check_updates` 开启时静默检查一次，也可从设置页同层级按钮手动检查；自动检查不下载、不安装。手动检查无更新或失败时只显示本地化 toast，只有发现有效新版本才打开紧凑更新对话框。`update.rs` 读取固定的 `https://github.com/Undermori/M2Shelf/releases/latest/download/latest.json`，严格解析四语言说明和 Portable/NSIS 两个平台，拒绝预发布、build metadata、相同/更低版本、未知字段、错误文件名或非固定版本 Release URL。若该地址 404，只有最终 URL 精确指向本仓库规范的 `v{version}/latest.json` 且版本不高于客户端时才返回无更新；更高版本缺清单仍失败，且此分支不提供任何下载候选。

下载使用应用更新缓存中的唯一 partial 文件并限制大小、主机、重定向和超时。更新缓存根、版本目录和 Portable 事务目录在写入、枚举或清理前都验证为应用目录中的普通非重解析目录，并再次与 Library Root 比较真实路径；旧缓存清理只删除严格命名且确认普通的更新文件，不递归穿过链接。完成下载后核对长度和 SHA-256，再用仓库编译进主程序的 Ed25519 公钥验证绑定 `appId + version + platform + size + digest` 的签名；执行前对打开的文件再锁定并复验。检查、下载和安装由后端互斥，前端也抑制重复操作。

NSIS 分发启动已验证的固定版本安装器。Portable 分发先确认当前目录标记、更新缓存及安装目录的 Library Root 隔离，复制已安装的可信 `M2ShelfUpdater.exe` 到应用数据事务目录，并在取得 SQLite 单写入屏障后通过 online backup 建立一致快照及长度/SHA-256 记录；该屏障保留到旧进程退出，避免快照后的写入在回滚时丢失。helper 全程持有 Windows 命名更新互斥锁，在旧程序退出前锁定、复验并密封 ZIP，原子写入 helper-ready；普通手动启动会先等待该锁。只有新版子进程携带的规范事务 ID 能同时认证精确活动事务、当前可执行文件、目标版本和 `Launched` 阶段时才允许绕过等待。helper 严格验证 ZIP 的扁平固定文件集、Portable 标记和 Windows 产品版本，在同卷暂存/备份后替换且最后处理 `M2Shelf.exe`，启动新进程并等待精确版本健康回执及完整三秒存活观察。成功后先原子写入仍保留事务材料的终态 `Completed`，完成受校验清理后再清除保留标记；下次启动会续作中断的 `Completed` 清理。失败时先确认新进程终止、逆序恢复文件，再以长度、SHA-256、SQLite `quick_check` 复验快照，预检并隔离 WAL/SHM 后原子恢复主库；无法安全恢复时保持当前数据库并保留材料。helper 异常终止留下的非终态事务会在下次启动严格识别并标为 `RECOVERY_REQUIRED`，不执行缺少可靠文件日志的猜测式回滚。回滚和人工恢复提示都持久显示到用户明确确认。

`v0.5.8` 仅保留为 CI 失败的不可变历史 tag，`v0.5.9` 仅保留为最终修复前创建且未公开的不可变历史 tag，`v0.5.10` 仅保留为最终匹配修复和生产密钥轮换前创建的不可变未发布 tag；三者都没有 Release、资产或 `latest.json`，不授权更新。`0.5.11` 是第一个携带该更新器、Portable helper 与新生产信任根的引导版本，其正式签名 Release 已存在并公开。`0.5.7` 及更早用户和任何旧公钥测试包用户都需要手动安装 `0.5.11` 一次，之后客户端才具备兼容的更新能力。

## 持久化设置

`AppSettings` 保存播放器、默认视图、视频扩展名、Bangumi 开关、封面缓存、语言、主题和 `auto_check_updates`。设置页采用序列化自动保存；该布尔值只决定启动检查，不授予自动下载或安装权限。

窗口尺寸使用独立 `settings` 键，由原生生命周期保存；原生窗口隐藏创建，恢复尺寸和前端主题首帧完成后再显示。全部资源、资源库浏览和收藏夹排序也使用独立键。完整 AppSettings 更新不得覆盖这些键。

## 安全边界

- Library Root 只读；应用写入仅限 SQLite、应用缓存和构建输出；
- Library Root 添加命令先 canonicalize 并检查重叠，数据库在 `BEGIN IMMEDIATE` 事务内再次拒绝等于、祖先或子孙 Root；扫描命令与 worker 入口还会复核登记路径和旧数据库中的重叠 Root，防止 Node 归属漂移；
- 扫描会对根、局部目标、递归目录和文件重新 canonicalize，并拒绝 Library Root 外的链接或重解析目标；BDMV/STREAM 探测同样先验证真实路径边界并跳过 symlink，不能通过局部扫描或人工重置分类读取 Root 外目录；
- Tauri capability 只开放所需能力，前端无直接 SQL；
- CSP 限制资源和连接来源；
- Bangumi 请求有官方主机白名单、TLS、连接/总超时、搜索/详情响应体上限和有界重试；HTTP 429 的数字 `Retry-After` 最多等待两秒，一次提供方级搜索失败会停止本轮剩余在线匹配；
- 更新请求有独立的 GitHub HTTPS 主机/重定向白名单、严格清单 schema、固定资产 URL、大小上限、SHA-256 和内置 Ed25519 公钥验证；404 兼容只可证明旧版/同版无更新，不能产生安装候选；
- 更新缓存与事务目录拒绝 symlink、junction 和 Windows reparse point，按真实路径保持在应用目录且位于所有 Library Root 之外；清理仅处理严格识别的普通文件与空目录；
- 文件和播放器路径不经过 shell；
- 自定义缓存不可位于 Library Root；
- 手工封面在原子写入缓存前校验 15 MiB 上限、格式签名和像素尺寸；播放器测试有 5 秒超时；持久化 IPC 文本有后端长度上限；
- 批量标签、收藏夹和分类操作先验证 Node 集并事务提交；
- Portable 安装目录不得与 Library Root 重叠；更新 ZIP 仅接受固定的五个扁平普通文件，拒绝目录、链接、未知项、路径穿越、大小写重名和越界尺寸；
- 生产 Ed25519 私钥不在源码或 GitHub；CI 仅产出无签名候选和仅供核对的 `candidate-provenance.json`。新增独立工具可在再次获得明确确认后，把现有 seed 一次性迁移为 Argon2id + XChaCha20-Poly1305 加密的可移动 `.m2key`，不绑定 Windows 用户或单机；旧 DPAPI 文件不会删除。密码和解密 seed 只在非分发 Rust 工具内存中存在，不通过参数、环境、日志或临时文件。Agent 只能使用合成 seed 测试，真实生产迁移或轮换必须重新取得所有者明确确认；公钥、updater、签名格式和八项 Release schema 保持不变；
- 仓库不得包含密钥、个人路径、真实索引数据库或私密截图。

## 自动别称和搜索顶栏修订

手动别称同步已移除。识别补全、首次启动的可续跑后台补全、完成缓存和已完成条目的新来源复用均已有回归覆盖。搜索页保留工作区顶栏，但独立表单已依 D47 调整为标题下一行与内容边界对齐、48px 高控件；当前布局验证见上文工作区视觉改版。

本次验证为 20 项前端测试、202 项 Rust 测试、120 项项目检查通过，5 项外部环境 Rust 测试按原配置跳过，rustfmt 和严格 Clippy 通过。本地构建使用独立的 `src-tauri/target/auto-alias-build` 输出目录，避免覆盖已运行的旧程序。

## 排序和搜索补充

本轮完整验证结果：20 项前端测试、200 项 Rust 测试通过，5 项依赖外部环境的 Rust 测试按既有配置跳过，120 项项目验证通过，rustfmt/严格 Clippy 通过。旧主程序运行时默认输出文件被 Windows 锁定，因此通过 `scripts/build_windows_release.ps1 -Bundles none -TargetDirectory src-tauri/target/local-build` 生成独立主程序与辅助程序，并通过同一 x64/构建路径检查；未终止或替换正在运行的程序。构建脚本新增可选 TargetDirectory，也支持已有 CARGO_TARGET_DIR，检查实际输出并在退出时恢复环境。

`CollectionSortControl` 将四种字段和方向分开，继续使用兼容的 `field-direction` settings 值，增加 `watched-asc/desc`。Node 批量时间聚合查询同时读取 watch_history，并返回 `lastWatchedAt`；聚合作品取所有来源最大时间。`FileModifiedTime` 使用 Intl.RelativeTimeFormat 和一个共享分钟计时器，title 保留完整时间。

侧栏 navigate/search 清除隐式 root 限制，保留关键词；目录内 openSearch 仍明确传 root，SearchPage 提供始终可见的范围选择。后台查询保留请求代次保护。`MetadataBinding.providerAliases` 通过 migration 0012 持久化，写入限制 32 条、每条 256 字符并清理空白/控制字符。搜索 SQL 使用 json_each 和已有 LIKE 字面转义；顶栏使用 nodeMatchesQuery 匹配各语言标题、别称和标签，聚合视图同时检查所有来源。`sync_pending_bangumi_aliases` 和 `alias_sync.rs` 在启动扫描空闲后静默补全未完成 Subject（每进程最多32个不同条目）；不提供手动入口。migration 0013 的 provider_alias_sync 同时保存完成状态和别称缓存，成功空数组也完成，新绑定复用缓存。每次应用进程最多尝试32个唯一 Subject，使用持久游标轮换读取官方详情；单项 404 继续其他项，提供方整体故障中止本轮，已成功记录保留。只在别称变化时重载索引显示，并通过最新刷新回调保护导航。

新增回归覆盖跨 Root 查询、侧栏重入范围、LIKE 通配符字面值、别称持久化/同步并发保护、观看时间聚合和双向缺失置后。四语言、深浅主题及 1280×800 / 900×640 使用虚构 IPC 数据检查控件等高和相对时间。仅生成本地未签名的 exe，不代表正式发布或真实媒体环境中的原生 UI 验证。

## 修改路由

- UI / 页面：先看对应 `pages/`、`components/`，再看 `App.tsx`；
- 前后端接口：同步改 `types/media.ts`、`lib/api.ts`、`models.rs`、`commands.rs`；
- 数据结构：新增 migration，并补 `db.rs` 兼容测试；
- 扫描：检查完整/局部扫描、清理、取消、分类和只读边界；
- 匹配：同步检查 extractor、scorer、Bangumi client 和现有测试；
- i18n：四种语言一起更新；主题：检查 light、dark、system；
- 更新协议：同步检查 `update.rs`、`portable_update.rs`、helper、四语言 UI、验证器和发布脚本；签名消息或 `latest.json` schema 属于兼容协议，不能单边更改；
- 发布：严格按 `docs/UPDATE_RELEASE_PROCESS.md` 使用构建、线下签名和 fail-closed 发布脚本，不要手工拼装或替换已发布资产。

## 验证

```text
npm run typecheck
npm run build
npm run validate
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
```

发布还需验证 NSIS、Portable、helper 的版本/身份、架构、多帧图标、隐私扫描、校验和、签名、清单/来源证明和启动。生成目录、依赖目录、数据库副本、本机缓存和线下密钥文件不属于源码，不能提交。

## 当前发布状态

- 2026-10-11 后续本地打包：`0.5.14` 安装包与 Portable 已含最新设置修改，播放器仅 CUSTOM/SYSTEM、缺省 SYSTEM、无自动检测。正式脚本改为先完成原生载荷再封装；解出 NSIS 与 Portable 核对，helper/worker/源码/声明完全一致，主程序仅有单个 Tauri NSS/UNK 标记的三字节差异。版本、七帧图标、DPI、摘要及隐私扫描通过；最终包未覆盖安装、签名或发布，未用生产 ID 启动。源码原生检查采用隔离 ID 和合成数据。当前本地文件及准确边界见 `PACKAGING_0.5.14_20261011_REPORT.md`、`delivery-summary.json`；以下旧版本条目保留为历史记录。

- M²Shelf 新增 `list_hidden_nodes` Rust/IPC 查询及 `HiddenNodesDialog`；设置页打开跨库隐藏列表，复用 `reset_node_type` 恢复自动分类，并刷新当前页面、全部资源、最近观看和 Root 统计。加载使用请求序号防止旧响应覆盖恢复结果，包含键盘焦点管理及四语言文案。本功能源码尚未发布；前端回归覆盖路径筛选、恢复、错误重试、过期响应，Rust 数据层的嵌套隐藏、无视频条目、离线读取和元数据保留用例已通过本机原生验证。

- `v0.5.11` 已完成正式签名并作为公开稳定 Release 发布；正式集合仍严格为 Portable/NSIS 各自资产、SHA-256、Ed25519 签名边车，加 `latest.json` 和 `candidate-provenance.json` 共八项。README 已指向该公开版本；
- `0.5.11` 是首个携带当前 updater 信任根和 Portable helper 的引导版本。`0.5.7` 及更早用户和任何旧公钥测试包必须手动安装它一次；后续版本才能沿用内置更新链；
- `v0.5.8`、`v0.5.9`、`v0.5.10` 继续作为不可变但未发布的历史标记，不得移动、复用或视为更新授权；
- 当前 production seed 与 `src-tauri/update-public-key.txt` 自 `v0.5.11` 起长期使用。新增 USB 流程只改变私钥静态存储和人工发版入口，不改变已发布客户端的信任链。真实 DPAPI 到 `.m2key` 的迁移尚未由本轮执行，必须等待项目所有者再次明确确认；
- `.github/workflows/windows-release.yml` 继续只生成无签名候选和 attestation；后续发版用 `scripts/sign_update_from_usb.ps1` 生成签名返回包，再由既有 `scripts/publish_signed_release.ps1` 完成最终 helper 验签和公开发布；
- 任何后续 Agent 应以仓库和公开 Release 的实际状态更新本节，不得把未运行的迁移、签名、测试或发布写成已完成。


### 2026-10-28 — Recently opened readiness (local 0.5.15)

Recently opened keeps its existing latest-30 mixed Node/book identities, ordering, removals, and native progress summaries. Its native snapshot hydrates distinct Nodes/books in batches and reuses existing per-Root progress identities. After first window display, idle preparation may populate the same in-session presentation snapshot; it is never a launch prerequisite. Navigation uses a fresh snapshot without another request, or retains the current real page until preparation completes. Playback/reading, metadata, scans, removals and clear fence older reads; no persistent cache, new progress store or visible loading step is introduced. This supersedes the earlier navigation-only scheduling rule while preserving hidden-window startup readiness.
