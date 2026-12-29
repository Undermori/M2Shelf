import {useEffect, useState} from 'react';
import {api} from '../lib/api';
import {useI18n} from '../lib/i18n';
import {notifyToast} from '../lib/toast';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';
import {formatScreenshotForTypora} from '../lib/typoraSnippets';
import type {CollectionTarget} from '../types/collection';
import type {TargetWorkbenchLinks} from '../types/workspace';
import {Icon} from './Icon';
import {ScreenshotRaster} from './ScreenshotStudio';

export function NoteReferenceDrawer({
  target,
  onOpenScreenshot,
  onOpenProjectFolder,
  onInsertReference,
}: {
  target: CollectionTarget;
  onOpenScreenshot: (screenshotId: number) => void;
  onOpenProjectFolder: (folderId: number) => void;
  onInsertReference: (snippet: string) => void;
}) {
  const {language} = useI18n();
  const v2 = workbenchV2Copy[language];
  const [links, setLinks] = useState<TargetWorkbenchLinks | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (typeof api.targetWorkbenchLinks !== 'function') {
      setLinks(null);
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    void api
      .targetWorkbenchLinks(target)
      .then(result => {
        if (live) setLinks(result);
      })
      .catch(() => {
        if (live) setLinks(null);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [target.kind, target.id]);

  return (
    <aside className="wb-ref-drawer" aria-label={v2.refDrawerTitle}>
      <header className="wb-ref-drawer-head">
        <h3>{v2.refDrawerTitle}</h3>
      </header>
      {loading ? (
        <p className="wb-ref-empty" role="status">…</p>
      ) : !links || (links.screenshots.length === 0 && links.workspaceFolders.length === 0) ? (
        <p className="wb-ref-empty">{v2.refEmpty}</p>
      ) : (
        <div className="wb-ref-body">
          {links.workspaceFolders.length > 0 && (
            <section className="wb-ref-section">
              <h4>{v2.refProjects} ({links.workspaceFolders.length})</h4>
              <div className="wb-ref-projects">
                {links.workspaceFolders.map(folder => (
                  <button
                    key={folder.id}
                    type="button"
                    className="wb-ref-project-row"
                    title={folder.path}
                    onClick={() => onOpenProjectFolder(folder.id)}
                  >
                    <Icon name="folder" />
                    <span>
                      <strong>{folder.alias}</strong>
                      {folder.note && <small>{folder.note}</small>}
                    </span>
                    <Icon name="chevron" />
                  </button>
                ))}
              </div>
            </section>
          )}
          {links.screenshots.length > 0 && (
            <section className="wb-ref-section">
              <h4>{v2.refScreenshots} ({links.screenshotCount})</h4>
              <div className="wb-ref-shots">
                {links.screenshots.map(shot => (
                  <div key={shot.id} className="wb-ref-shot-card">
                    <button
                      type="button"
                      className="wb-ref-shot-open"
                      title={shot.fileName}
                      onClick={() => onOpenScreenshot(shot.id)}
                    >
                      <ScreenshotRaster image={shot} />
                      <span>{shot.fileName}</span>
                    </button>
                    <div className="wb-ref-shot-actions">
                      <button
                        type="button"
                        className="button ghost wb-ref-insert"
                        onClick={() => {
                          const details = [shot.note, ...shot.tags].filter(Boolean).join(' · ');
                          const line = details
                            ? `\n> 截图：\`${shot.fileName}\` — ${details}\n`
                            : `\n> 截图：\`${shot.fileName}\`\n`;
                          onInsertReference(line);
                          notifyToast('success', v2.insertedRef);
                        }}
                      >
                        <Icon name="plus" />{v2.insertRef}
                      </button>
                      <button
                        type="button"
                        className="button ghost wb-ref-insert"
                        title={v2.copyTyporaSnippet}
                        onClick={() => {
                          const snippet = formatScreenshotForTypora({
                            fileName: shot.fileName,
                            note: shot.note,
                            tags: shot.tags,
                          });
                          void navigator.clipboard
                            ?.writeText(snippet)
                            .then(() => notifyToast('success', v2.copiedTyporaSnippet))
                            .catch(() => notifyToast('error', v2.mdCopyFailed));
                        }}
                      >
                        <Icon name="file" />{v2.copyTyporaSnippet}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </aside>
  );
}
