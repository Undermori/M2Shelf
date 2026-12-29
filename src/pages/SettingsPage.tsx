import {LibraryRelocation} from '../components/LibraryRelocation';
import {TmdbCredentialSettings} from '../components/TmdbCredentialSettings';
import {CollectionBackupSettings} from '../components/CollectionBackupSettings';
import {TmdbDiagnostics} from "../components/TmdbDiagnostics";
import {PlayerSettings} from '../components/PlayerSettings';
import {Select} from '../components/Select';
import { useEffect, useId, useRef, useState } from "react";
import type { AppBootstrap, AppLanguage, AppSettings, AppTheme, CacheStats, LibraryRoot, SeriesCoverMode, UpdateDownloadStatus } from "../types/media";
import type { FreeNotesListing } from "../types/workspace";
import {PosterCacheProgress} from "../components/PosterCacheProgress";
import { LibraryScanHealth } from "../components/LibraryScanHealth";
import { EmptyState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { LoadingState } from "../components/LoadingState";
import { api, chooseCoverCacheDirectory, chooseFreeNotesDirectory, desktopAvailable } from "../lib/api";
import { compactPath, errorMessage, formatBytes, formatDate } from "../lib/format";
import { useI18n, type MessageKey } from "../lib/i18n";
import { ReadingSkinPicker } from "../components/ReadingSkinPicker";
import { FREE_NOTE_PREFERENCES_EVENT, loadFreeNotePreferences, saveFreeNotePreferences } from "../lib/freeNotePreferences";
import { isPresetReadingSkinId, PRESET_READING_SKIN_ORDER, READING_SKIN_CHANGE_EVENT, savePdfReaderSkin, type PresetReadingSkinId } from "../lib/readingSkins";
import { defaultTextReaderSettings } from "../types/textReader";
import { freeNoteError, workbenchV2Copy } from "../lib/workbenchV2Copy";
import {flushFreeNotes} from "../lib/freeNoteSessions";
import {defaultComicReaderSettings,type ComicReaderSettings} from '../types/comic';
import { useAppSettings } from '../lib/settingsStore';
import { DEFAULT_VIDEO_EXTENSIONS, hasDefaultVideoExtensions } from '../lib/videoExtensions';

interface SettingsPageProps {
  active?:boolean;
  onScanAdded?:(rootId:number)=>void;
  aboutRequest?:number;
  onRootPolicy?:(root:LibraryRoot,enabled:boolean)=>Promise<void>;
  roots: LibraryRoot[];
  bootstrap: AppBootstrap | null;
  onAddRoot: () => void;
  onHiddenNodes: () => void;
  onRemoveRoot: (root: LibraryRoot) => void;
  onScanRoot: (root: LibraryRoot) => void;
  onIgnoreScanWarnings?: (root: LibraryRoot) => void;
  updateDownloadStatus: UpdateDownloadStatus;
  onCheckForUpdate: () => void;
  onError: (message: string) => void;
  onSuccess: (message: string) => void;
}

export function SettingsPage({active=true,onScanAdded, aboutRequest=0, onRootPolicy, roots, bootstrap, onAddRoot, onHiddenNodes, onRemoveRoot, onScanRoot, onIgnoreScanWarnings, updateDownloadStatus, onCheckForUpdate, onError, onSuccess }: SettingsPageProps) {
  const { t, language } = useI18n();
  const v2 = workbenchV2Copy[language];
  const { settings, saving, savedSequence, load, change: changeSettings } = useAppSettings();
  const [loading, setLoading] = useState(!settings);
  const [policyBusy,setPolicyBusy]=useState<number|null>(null);
  const [freeNoteFolders, setFreeNoteFolders] = useState<FreeNotesListing[]>([]);
  const [freeNotesBusy, setFreeNotesBusy] = useState(false);
  useEffect(()=>{if(!loading&&aboutRequest)document.getElementById("settings-about")?.scrollIntoView({block:"start"});},[aboutRequest,loading]);
  const [cache, setCache] = useState<CacheStats | null>(null);
  const [posterEpoch, setPosterEpoch] = useState(0);
  const [readingSkin, setReadingSkin] = useState<PresetReadingSkinId>(() => loadFreeNotePreferences().typography.skin);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "fading">("idle");
  const [extensionDraft, setExtensionDraft] = useState("");
  const [extensionError, setExtensionError] = useState<"settings.extensionInvalid" | "settings.extensionDuplicate" | null>(null);
  const extensionId = useId();
  const extensionInput = useRef<HTMLInputElement>(null);
  const reader=settings?.comicReader??defaultComicReaderSettings;
  const latestSettings = useRef<AppSettings | null>(null);
  latestSettings.current = settings;
  const observedSave = useRef(savedSequence);
  const mounted = useRef(true);
  const cacheRequest = useRef(0);
  const cacheDirectory = useRef(settings?.coverCacheDirectory);

  const refreshCacheStats = (expectedDirectory?: string) => {
    const request = ++cacheRequest.current;
    const isCurrent = () => mounted.current && request === cacheRequest.current
      && (!expectedDirectory || expectedDirectory === latestSettings.current?.coverCacheDirectory);
    void api.cacheStats().then((next) => {
      if (isCurrent()) setCache(next);
    }).catch((error) => {
      if (isCurrent()) onError(errorMessage(error));
    });
  };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (saving) setSaveState("saving");
    else if (savedSequence !== observedSave.current) setSaveState("saved");
    else setSaveState("idle");
    observedSave.current = savedSequence;
  }, [saving, savedSequence]);

  useEffect(() => {
    if (cacheDirectory.current === settings?.coverCacheDirectory) return;
    cacheDirectory.current = settings?.coverCacheDirectory;
    cacheRequest.current += 1;
    setCache(null);
    if (settings) refreshCacheStats(settings.coverCacheDirectory);
  // Cache reads follow the shared, revision-safe settings value, including rollback.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.coverCacheDirectory]);

  // A receipt is shown only for an actual save, never for the initial settings read.
  useEffect(() => {
    if (saveState !== "saved" && saveState !== "fading") return;
    const timer = window.setTimeout(() => setSaveState(saveState === "saved" ? "fading" : "idle"), saveState === "saved" ? 3200 : 180);
    return () => window.clearTimeout(timer);
  }, [saveState]);

  const refreshFreeNoteFolders = () => {
    if (!desktopAvailable) return;
    if (typeof api.listFreeNoteFolders === "function") {
      void api.listFreeNoteFolders("", "recent").then(rows => { if (mounted.current) setFreeNoteFolders(rows); }).catch(() => undefined);
    } else if (typeof api.getFreeNotesDirectory === "function") {
      void api.getFreeNotesDirectory().then(dir => {
        if (!mounted.current) return;
        setFreeNoteFolders(dir ? [{rootKey: "legacy", directory: dir, name: dir.split(/[/\\]/).filter(Boolean).pop() ?? dir, subfolders: [], items: [], total: 0, truncated: false}] : []);
      }).catch(() => undefined);
    }
  };

  useEffect(() => {
    let active = true;
    if (!desktopAvailable) { setLoading(false); return; }
    void load().catch((error) => {
      if (active) onError(errorMessage(error));
    }).finally(() => active && setLoading(false));
    refreshCacheStats();
    refreshFreeNoteFolders();
    if (typeof api.getTextReaderSettings === "function") {
      void api.getTextReaderSettings().then(saved => {
        if (active && saved && isPresetReadingSkinId(saved.theme)) setReadingSkin(saved.theme);
      }).catch(() => undefined);
    }
    const syncReadingSkin = () => setReadingSkin(loadFreeNotePreferences().typography.skin);
    const onFoldersChanged = () => refreshFreeNoteFolders();
    window.addEventListener("m2shelf-freenotes-dir-changed", onFoldersChanged);
    window.addEventListener(FREE_NOTE_PREFERENCES_EVENT, syncReadingSkin);
    window.addEventListener(READING_SKIN_CHANGE_EVENT, syncReadingSkin);
    return () => {
      active = false;
      cacheRequest.current += 1;
      window.removeEventListener("m2shelf-freenotes-dir-changed", onFoldersChanged);
      window.removeEventListener(FREE_NOTE_PREFERENCES_EVENT, syncReadingSkin);
      window.removeEventListener(READING_SKIN_CHANGE_EVENT, syncReadingSkin);
    };
  // Settings are loaded when this page is mounted; parent notification callbacks do not affect the request.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const validateExtension = () => {
    const value = extensionDraft.toLowerCase().replace(/^\.?/, ".");
    const current = latestSettings.current;
    const error = !/^\.[a-z0-9]{1,10}$/.test(value) ? "settings.extensionInvalid"
      : current?.videoExtensions.some(item => item.toLowerCase().replace(/^\.?/, ".") === value) ? "settings.extensionDuplicate" : null;
    setExtensionError(error);
    return error ? null : value;
  };
  const addExtension = () => {
    const value = validateExtension();
    if (!value) { extensionInput.current?.focus(); return; }
    if (!latestSettings.current) return;
    changeSettings((draft) => ({ ...draft, videoExtensions: [...draft.videoExtensions, value] }));
    setExtensionDraft("");
    setExtensionError(null);
  };
  const restoreVideoExtensions = () => {
    changeSettings(current => ({ ...current, videoExtensions: [...DEFAULT_VIDEO_EXTENSIONS] }));
    setExtensionDraft("");
    setExtensionError(null);
  };
  const clearCache = async () => {
    const request = ++cacheRequest.current;
    try {
      const next = await api.clearCoverCache();
      if (mounted.current && request === cacheRequest.current) {setCache(next);setPosterEpoch((epoch)=>epoch+1);}
      onSuccess(t("settings.cacheCleared"));
    }
    catch (error) { onError(errorMessage(error)); }
  };
  const chooseCacheDirectory = async () => {
    try {
      const path = await chooseCoverCacheDirectory();
      if (!path || path === latestSettings.current?.coverCacheDirectory) return;
      changeSettings((current) => ({ ...current, coverCacheDirectory: path }));
    } catch (error) { onError(errorMessage(error)); }
  };
  const openCache = async () => {
    try { await api.openCoverCacheDirectory(); }
    catch (error) { onError(errorMessage(error)); }
  };
  const addFreeNotesDir = async () => {
    if (freeNotesBusy) return;
    setFreeNotesBusy(true);
    try {
      const path = await chooseFreeNotesDirectory();
      if (!path) return;
      if (!await flushFreeNotes()) { onError(v2.draftUnsaved); return; }
      if (typeof api.addFreeNoteFolder === "function") {
        await api.addFreeNoteFolder(path);
      } else {
        await api.setFreeNotesDirectory(path);
      }
      refreshFreeNoteFolders();
      window.dispatchEvent(new Event("m2shelf-freenotes-dir-changed"));
      onSuccess(v2.localFolderAdded);
    } catch (error) {
      onError(freeNoteError(error, language));
    } finally {
      if (mounted.current) setFreeNotesBusy(false);
    }
  };
  const removeFreeNotesDir = async (rootKey: string) => {
    if (freeNotesBusy) return;
    setFreeNotesBusy(true);
    try {
      if (!await flushFreeNotes()) { onError(v2.draftUnsaved); return; }
      if (typeof api.removeFreeNoteFolder === "function") {
        await api.removeFreeNoteFolder(rootKey);
      } else {
        await api.setFreeNotesDirectory(null);
      }
      refreshFreeNoteFolders();
      window.dispatchEvent(new Event("m2shelf-freenotes-dir-changed"));
      onSuccess(v2.localFolderRemoved);
    } catch (error) {
      onError(freeNoteError(error, language));
    } finally {
      if (mounted.current) setFreeNotesBusy(false);
    }
  };
  const openFreeNotesDir = async (rootKey: string) => {
    try {
      if (typeof api.openFreeNoteFolder === "function") {
        await api.openFreeNoteFolder(rootKey, null);
      } else {
        await api.openFreeNotesDirectory();
      }
    } catch (error) { onError(freeNoteError(error, language)); }
  };
  const openAuthorLink = async (url?: string) => {
    if (!url) return;
    try { await api.openExternalUrl(url); }
    catch (error) { onError(errorMessage(error)); }
  };
  const rebuild = async () => {
    try { await api.rebuildIndex(); onSuccess(t("settings.rebuildStarted")); }
    catch (error) { onError(errorMessage(error)); }
  };

  const applyGlobalReadingSkin = (next: PresetReadingSkinId) => {
    setReadingSkin(next);
    const currentPrefs = loadFreeNotePreferences();
    saveFreeNotePreferences({ ...currentPrefs, typography: { ...currentPrefs.typography, skin: next } });
    savePdfReaderSkin(next === "APP" ? "ORIGINAL" : next);
    if (desktopAvailable && typeof api.updateTextReaderSettings === "function") {
      const readCurrent = typeof api.getTextReaderSettings === "function"
        ? api.getTextReaderSettings().catch(() => defaultTextReaderSettings)
        : Promise.resolve(defaultTextReaderSettings);
      void readCurrent.then(current =>
        api.updateTextReaderSettings({ ...(current ?? defaultTextReaderSettings), theme: next })
      ).catch(() => undefined);
    }
  };
  const presetSkinOptions = PRESET_READING_SKIN_ORDER.map(id => ({ id, label: t(`text.theme${id}` as MessageKey) }));

  const scrollToSection = (id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView?.({ behavior: reduced ? "auto" : "smooth", block: "start" });
  };
  const settingAnchors = [
    { id: "settings-roots", label: t("settings.rootsTitle") },
    { id: "settings-player", label: t("settings.playerTitle") },
    { id: "settings-browse", label: t("settings.browseScanTitle") },
    { id: "settings-reader", label: t("comic.defaults") },
    { id: "settings-appearance", label: t("settings.appearanceTitle") },
    { id: "settings-cache", label: t("settings.cacheTitle") },
    { id: "settings-about", label: t("settings.aboutTitle") },
  ];

  if (loading) return <LoadingState label={t("settings.loading")} />;
  return (
    <section className="settings-page">
      <header className="settings-header">
        <div className="settings-title-row"><h1>{t("settings.title")}</h1><span className={`settings-save-status${saveState === "saved" || saveState === "saving" ? " is-visible" : ""}`} role="status" aria-live="polite" aria-atomic="true">{saveState !== "idle" && <><Icon name={saving || saveState === "saving" ? "refresh" : "check"} />{saving || saveState === "saving" ? t("settings.autoSaving") : t("settings.autoSaved")}</>}</span></div>
        <nav className="settings-quick-nav" aria-label={t("settings.title")}>
          {settingAnchors.map(item => (
            <a key={item.id} href={`#${item.id}`} onClick={event => { event.preventDefault(); scrollToSection(item.id); }}>{item.label}</a>
          ))}
        </nav>
      </header>
      {!desktopAvailable && <div className="preview-banner"><Icon name="info" /><span><strong>{t("settings.previewTitle")}</strong><small>{t("settings.previewDescription")}</small></span></div>}

      <div className="settings-layout">
        <section id="settings-roots" className="settings-section">
          <div className="settings-section-heading"><span className="settings-symbol coral"><Icon name="folder" /></span><div><h2>{t("settings.rootsTitle")}</h2></div><button className="button secondary" disabled={!desktopAvailable} onClick={onAddRoot} type="button"><Icon name="plus" />{t("settings.addDirectory")}</button></div>
          <div className="settings-section-body">
          {roots.length === 0 ? <EmptyState compact icon="folder" title={t("settings.noDirectory")} description={t("settings.noDirectoryDescription")} /> : <div className="settings-root-list">{roots.map((root) => (
            <article className="settings-root" key={root.id}><span><Icon name="folder-open" /></span><div><div className="settings-root-title-row"><strong>{root.displayName}</strong><p title={root.path}>{compactPath(root.path, 74)}</p></div><div className="settings-root-meta-row"><small>{t(root.mediaKind==='ARTBOOK'?'artbook.name':root.mediaKind==='DOUJIN'?'doujin.name':root.mediaKind==='ANIMATION'?'comic.animation':root.mediaKind==='LIVE_ACTION'?'library.liveAction':root.mediaKind==='EBOOK'?'ebook.name':root.mediaKind==='COMIC'?'comic.name':'comic.unboundVideo')} · {t(root.bookOrganizationStrategy==='SMART_MIXED'?'smart.title':root.recognitionMode==='VIDEO_FILE'?(root.mediaKind==='COMIC'||root.mediaKind==='EBOOK'||(root.mediaKind==='DOUJIN' || root.mediaKind === 'ARTBOOK')?'bookMode.fileTitle':'rootMode.videoFileTitle'):'rootMode.folderTitle')} · {t("settings.lastScan", { date: formatDate(root.lastScanAt ?? root.scanHealth?.lastSuccessAt ?? null) })}</small>{['COMIC','EBOOK','DOUJIN','ARTBOOK'].includes(root.mediaKind??'') && <label className="root-policy-inline"><input type="checkbox" disabled={!onRootPolicy||policyBusy!==null} checked={root.autoBangumi===false || root.autoBangumi===undefined&&root.mediaKind==='DOUJIN'} onChange={event=>{setPolicyBusy(root.id);void onRootPolicy?.(root,!event.target.checked).finally(()=>setPolicyBusy(null));}} />{t('library.noAutoBangumi')}</label>}</div><LibraryScanHealth health={root.scanHealth} onAdded={()=>onScanAdded?.(root.id)} /></div><div className="settings-root-actions"><LibraryRelocation root={root} onDone={()=>onSuccess(t("relocate.done"))}/>{root.scanHealth && root.scanHealth.outcome !== 'SUCCESS' && <button className="icon-button" aria-pressed={!!root.scanHealth.warningsIgnored} aria-label={t(root.scanHealth.warningsIgnored?'comic.restoreWarnings':'comic.ignoreWarnings')} title={t(root.scanHealth.warningsIgnored?'comic.restoreWarnings':'comic.ignoreWarnings')} disabled={!onIgnoreScanWarnings} onClick={()=>onIgnoreScanWarnings?.(root)} type="button"><Icon name={root.scanHealth.warningsIgnored?'warning':'close'}/></button>}<button aria-label={t("settings.scanNamed", { name: root.displayName })} onClick={() => onScanRoot(root)} title={t("settings.scanLibrary")} type="button"><Icon name="refresh" /></button><button className="danger-icon" aria-label={t("settings.removeNamed", { name: root.displayName })} onClick={() => onRemoveRoot(root)} title={t("settings.removeIndexOnly")} type="button"><Icon name="trash" /></button></div></article>
          ))}</div>}
          <div className="settings-hidden-entry"><div><strong>{t("hidden.title")}</strong><p>{t("settings.hiddenDescription")}</p></div><button aria-label={t("hidden.title")} className="button secondary" disabled={!desktopAvailable} onClick={onHiddenNodes} type="button"><Icon name="eye-off" />{t("common.open")}</button></div>
          </div>
        </section>

        <section id="settings-player" className="settings-section">
          <div className="settings-section-heading"><span className="settings-symbol navy"><Icon name="play" /></span><div><h2>{t("settings.playerTitle")}</h2></div></div>
          <div className="settings-section-body">
          <PlayerSettings/>
          </div>
        </section>

        <section id="settings-browse" className="settings-section">
          <div className="settings-section-heading"><span className="settings-symbol gold"><Icon name="settings" /></span><div><h2>{t("settings.browseScanTitle")}</h2></div></div>
          <div className="settings-section-body">
          <div className="settings-preference-list"><label className="field-label"><span>{t("settings.defaultView")}</span><Select disabled={!settings} onChange={(event) => changeSettings((current) => ({ ...current, defaultViewMode: event.target.value as "GRID" | "LIST" }))} value={settings?.defaultViewMode ?? "GRID"}><option value="GRID">{t("settings.posterGrid")}</option><option value="LIST">{t("settings.compactList")}</option></Select></label><label className="field-label"><span>{t("settings.seriesCoverMode")}</span><Select disabled={!settings} onChange={(event) => changeSettings((current) => ({ ...current, seriesCoverMode: event.target.value as SeriesCoverMode }))} value={settings?.seriesCoverMode ?? "COLLAGE"}><option value="COLLAGE">{t("settings.seriesCoverCollage")}</option><option value="FIRST">{t("settings.seriesCoverFirst")}</option></Select><small className="field-hint">{t("settings.seriesCoverModeDescription")}</small></label><label className="switch-field settings-switch-row"><span><strong>{t("settings.enableBangumi")}</strong><small>{t("settings.bangumiNetwork")}</small></span><input aria-label={t("settings.enableBangumi")} checked={settings?.bangumiSearchEnabled ?? false} disabled={!settings} onChange={(event) => changeSettings((current) => ({ ...current, bangumiSearchEnabled: event.target.checked }))} type="checkbox" /><i /></label>
          <TmdbCredentialSettings/>
          <TmdbDiagnostics/>
          <label className="switch-field settings-switch-row"><span><strong>{t("settings.autoScanOnStartup")}</strong><small>{t("settings.autoScanOnStartupDescription")}</small></span><input aria-label={t("settings.autoScanOnStartup")} checked={settings?.autoScanOnStartup ?? true} disabled={!settings} onChange={(event) => changeSettings((current) => ({ ...current, autoScanOnStartup: event.target.checked }))} type="checkbox" /><i /></label>
          <label className="switch-field settings-switch-row"><span><strong>{t("settings.allResourcesFlattened")}</strong><small>{t("settings.allResourcesFlattenedDescription")}</small></span><input aria-label={t("settings.allResourcesFlattened")} checked={settings?.allResourcesFlattened ?? false} disabled={!settings} onChange={(event) => changeSettings((current) => ({ ...current, allResourcesFlattened: event.target.checked }))} type="checkbox" /><i /></label>
          </div>
          <div className="extension-editor"><div className="extension-heading"><label htmlFor={extensionId}>{t("settings.videoExtensions")}</label></div><div className="extension-chips">{settings?.videoExtensions.map((extension) => <button disabled={settings.videoExtensions.length <= 1} key={extension} onClick={() => changeSettings((current) => ({ ...current, videoExtensions: current.videoExtensions.filter((item) => item !== extension) }))} title={t("settings.removeExtension")} type="button">{extension.startsWith(".") ? extension : `.${extension}`}<Icon name="close" /></button>)}</div><div className="extension-add"><input ref={extensionInput} id={extensionId} autoCorrect="off" autoCapitalize="none" spellCheck={false}
            pattern="\.?[a-zA-Z0-9]{1,10}" aria-invalid={!!extensionError} aria-describedby={extensionError ? `${extensionId}-error` : undefined}
            onChange={(event) => { setExtensionDraft(event.target.value); setExtensionError(null); }}
            onBlur={() => { if (extensionDraft !== "") validateExtension(); }}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); addExtension(); } }}
            placeholder={t("settings.extensionPlaceholder")} value={extensionDraft} /><button disabled={!settings} onClick={addExtension} type="button">{t("common.add")}</button><button className="button secondary extension-restore" disabled={!settings || hasDefaultVideoExtensions(settings.videoExtensions)} onClick={restoreVideoExtensions} type="button"><Icon name="refresh" />{t("settings.restoreVideoExtensions")}</button></div>{extensionError && <p id={`${extensionId}-error`} className="extension-error" role="alert">{t(extensionError)}</p>}<p className="field-hint extension-rescan-hint">{t("settings.extensionsRescanHint")}</p></div>
          </div>
        </section>

        <section id="settings-reader" className="settings-section comic-settings">
          <div className="settings-section-heading"><span className="settings-symbol navy"><Icon name="work"/></span><div><h2>{t('comic.defaults')}</h2></div></div>
          <div className="settings-section-body">
          <div className="settings-columns">
            <label className="field-label"><span>{t('comic.direction')}</span><Select disabled={!settings} value={reader.direction} onChange={e=>changeSettings(s=>({...s,comicReader:{...(s.comicReader??defaultComicReaderSettings),direction:e.target.value as ComicReaderSettings['direction']}}))}><option value="RTL">{t('comic.rtl')}</option><option value="LTR">{t('comic.ltr')}</option></Select></label>
            <label className="field-label"><span>{t('comic.layout')}</span><Select disabled={!settings} value={reader.layout} onChange={e=>changeSettings(s=>({...s,comicReader:{...(s.comicReader??defaultComicReaderSettings),layout:e.target.value as ComicReaderSettings['layout']}}))}><option value="DOUBLE">{t('comic.double')}</option><option value="SINGLE">{t('comic.single')}</option></Select></label>
            <label className="field-label"><span>{t('comic.mode')}</span><Select disabled={!settings} value={reader.mode} onChange={e=>changeSettings(s=>({...s,comicReader:{...(s.comicReader??defaultComicReaderSettings),mode:e.target.value as ComicReaderSettings['mode']}}))}><option value="PAGED">{t('comic.paged')}</option><option value="SCROLL">{t('comic.scroll')}</option><option value="WEBTOON">{t('comic.webtoon')}</option></Select></label>
          </div><label className="switch-field settings-switch-row"><span><strong>{t('comic.wideAlone')}</strong></span><input disabled={!settings} type="checkbox" checked={reader.widePageAlone} onChange={e=>changeSettings(s=>({...s,comicReader:{...(s.comicReader??defaultComicReaderSettings),widePageAlone:e.target.checked}}))}/><i/></label>
          <label className="switch-field settings-switch-row"><span><strong>{t('comic.coverPageAlone')}</strong></span><input disabled={!settings} type="checkbox" checked={Boolean(reader.coverPageAlone)} onChange={e=>changeSettings(s=>({...s,comicReader:{...(s.comicReader??defaultComicReaderSettings),coverPageAlone:e.target.checked}}))}/><i/></label>
          </div>
        </section>
        <section id="settings-appearance" className="settings-section">
          <div className="settings-section-heading"><span className="settings-symbol coral"><Icon name="globe" /></span><div><h2>{t("settings.appearanceTitle")}</h2></div></div>
          <div className="settings-section-body">
          <div className="settings-columns">
            <label className="field-label"><span>{t("settings.language")}</span><Select disabled={!settings} onChange={(event) => changeSettings((current) => ({ ...current, language: event.target.value as AppLanguage }))} value={settings?.language ?? "zh-CN"}><option value="zh-CN">{t("settings.languageZh")}</option><option value="en-US">{t("settings.languageEn")}</option><option value="ja-JP">{t("settings.languageJa")}</option><option value="ko-KR">{t("settings.languageKo")}</option></Select></label>
            <label className="field-label"><span>{t("settings.theme")}</span><Select disabled={!settings} onChange={(event) => changeSettings((current) => ({ ...current, theme: event.target.value as AppTheme }))} value={settings?.theme ?? "system"}><option value="system">{t("settings.themeSystem")}</option><option value="light">{t("settings.themeLight")}</option><option value="dark">{t("settings.themeDark")}</option></Select></label>
          </div>
          <div className="field-label settings-reading-skin-field">
            <span>{t("text.pdfSkin")}</span>
            <ReadingSkinPicker showLabels ariaLabel={t("text.pdfSkin")} options={presetSkinOptions} value={readingSkin} onChange={applyGlobalReadingSkin} />
            <small className="field-hint">{v2.readingSkinGlobalHint}</small>
          </div>
          </div>
        </section>

        <section id="settings-cache" className="settings-section">
          <div className="settings-section-heading"><span className="settings-symbol green"><Icon name="database" /></span><div><h2>{t("settings.cacheTitle")}</h2></div></div>
          <div className="settings-section-body">
          <label className="field-label cache-directory-field"><span>{t("settings.cacheDirectory")}</span><div className="path-input"><input disabled={!settings} readOnly title={settings?.coverCacheDirectory} value={settings?.coverCacheDirectory ?? ""} /><button disabled={!desktopAvailable || !settings} onClick={() => void chooseCacheDirectory()} type="button">{t("settings.change")}</button><button disabled={!desktopAvailable} onClick={() => void openCache()} type="button">{t("common.open")}</button></div></label>
          <div className="field-label cache-directory-field">
            <div className="wb-settings-note-folders-head">
              <span>{v2.freeNotesTitle}</span>
              <button className="button secondary" disabled={!desktopAvailable || freeNotesBusy} onClick={() => void addFreeNotesDir()} type="button"><Icon name="plus" />{v2.addLocalFolder}</button>
            </div>
            {freeNoteFolders.length === 0 ? (
              <p className="field-hint">{v2.freeNotesNotConfigured}</p>
            ) : (
              <div className="settings-root-list wb-settings-note-folder-list">
                {freeNoteFolders.map(folder => {
                  const dir = folder.directory ?? "";
                  const label = folder.name || dir.split(/[/\\]/).filter(Boolean).pop() || dir;
                  return (
                    <article className="settings-root" key={folder.rootKey}>
                      <span><Icon name={folder.unavailable ? "warning" : "folder-open"} /></span>
                      <div>
                        <div className="settings-root-title-row">
                          <strong>{label}</strong>
                          <p title={dir}>{compactPath(dir, 74)}</p>
                        </div>
                        {folder.unavailable && <small className="field-hint">{v2.localFolderUnavailable}</small>}
                      </div>
                      <div className="settings-root-actions">
                        <button disabled={!desktopAvailable || freeNotesBusy || folder.unavailable} aria-label={`${v2.openFolderInExplorer}: ${label}`} title={v2.openFolderInExplorer} onClick={() => void openFreeNotesDir(folder.rootKey)} type="button"><Icon name="folder-open" /></button>
                        <button className="danger-icon" disabled={!desktopAvailable || freeNotesBusy} aria-label={`${v2.removeLocalFolder}: ${label}`} title={v2.removeLocalFolder} onClick={() => void removeFreeNotesDir(folder.rootKey)} type="button"><Icon name="trash" /></button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            <small className="field-hint">{v2.freeNotesSettingHint}</small>
          </div>
          <PosterCacheProgress active={active} key={posterEpoch} cacheDirectory={settings?.coverCacheDirectory} onCompleted={()=>refreshCacheStats()} />
          <div className="maintenance-grid"><article><Icon name="image" /><div><strong>{t("settings.coverCache")}</strong><p>{cache ? t("settings.cacheFileSummary", { count: cache.fileCount, size: formatBytes(cache.totalBytes) }) : t("common.unknown")}</p></div><span className="maintenance-actions"><button disabled={!desktopAvailable} onClick={() => void clearCache()} type="button">{t("common.clean")}</button></span></article><article><Icon name="refresh" /><div><strong>{t("settings.rebuildIndex")}</strong><p>{t("settings.rebuildDescription")}</p></div><button disabled={!desktopAvailable || roots.length === 0} onClick={() => void rebuild()} type="button">{t("common.rebuild")}</button></article></div>
          <CollectionBackupSettings/>
          </div>
        </section>

        <section id="settings-about" className="settings-section about-section">
          <div className="settings-section-heading"><span className="settings-symbol coral"><Icon name="info" /></span><div><h2>{t("settings.aboutTitle")}</h2></div></div>
          <div className="settings-section-body">
          <div className="about-brand"><strong>{t("brand.name")}</strong><span>{t("brand.subtitle")}</span></div>
          <div className="update-preferences">
            <label className="switch-field settings-switch-row"><span><strong>{t("settings.autoCheckUpdates")}</strong></span><input aria-label={t("settings.autoCheckUpdates")} checked={settings?.autoCheckUpdates ?? false} disabled={!settings || !desktopAvailable} onChange={(event) => changeSettings((current) => ({ ...current, autoCheckUpdates: event.target.checked }))} type="checkbox" /><i /></label>
            <div className="switch-field update-manual-check"><span><strong>{t("settings.manualCheckUpdates")}</strong></span><button aria-label={t("update.checkAria")} className={`button secondary${updateDownloadStatus.phase === "CHECKING" ? " is-busy" : ""}`} disabled={!desktopAvailable || updateDownloadStatus.phase === "CHECKING" || updateDownloadStatus.phase === "DOWNLOADING" || updateDownloadStatus.phase === "APPLYING"} onClick={onCheckForUpdate} title={t("update.checkAria")} type="button"><Icon name="refresh" />{updateDownloadStatus.phase === "CHECKING" ? t("update.checking") : t("update.check")}</button></div>
          </div>
          <dl className="about-grid">
            <div><dt>{t("settings.currentVersion")}</dt><dd>{bootstrap?.version ?? t("common.notAvailable")}</dd></div>
            <div><dt>{t("settings.updateDate")}</dt><dd>{bootstrap?.buildDate && bootstrap.buildDate !== "unknown" ? bootstrap.buildDate : t("common.notAvailable")}</dd></div>
            <div><dt>{t("settings.architecture")}</dt><dd>{bootstrap?.architecture ?? t("common.notAvailable")}</dd></div>
            <div><dt>{t("settings.website")}</dt><dd className="about-author-links"><button disabled={!bootstrap?.websiteUrl || !desktopAvailable} onClick={() => void openAuthorLink(bootstrap?.websiteUrl)} type="button">{t("settings.websiteLabel")} <Icon name="external" /></button></dd></div>
            <div className="about-credit"><dt>{t("settings.specialThanks")}</dt><dd>Juvenile_A</dd></div>
          </dl>
          </div>
        </section>
      </div>
    </section>
  );
}
