import {useEffect, useState} from 'react';
import {api} from '../lib/api';
import {errorMessage} from '../lib/format';
import {useI18n} from '../lib/i18n';
import {openStudio} from '../lib/openStudio';
import {notifyToast} from '../lib/toast';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';
import type {CollectionTarget} from '../types/collection';
import type {TargetWorkbenchLinks} from '../types/workspace';
import {FeatureModal} from './FeatureModal';
import {Icon} from './Icon';
import {WorkPicker} from './ScreenshotStudio';
import '../styles/workbench-v2.css';

export function DetailWorkbenchLinks({
  target,
  nodeId,
}: {
  target: CollectionTarget | null | undefined;
  nodeId?: number;
}) {
  const {language} = useI18n();
  const v2 = workbenchV2Copy[language];
  const [links, setLinks] = useState<TargetWorkbenchLinks | null>(null);

  useEffect(() => {
    if (!target || typeof api.targetWorkbenchLinks !== 'function') {
      setLinks(null);
      return;
    }
    let live = true;
    void api
      .targetWorkbenchLinks(target)
      .then(result => {
        if (live) setLinks(result);
      })
      .catch(() => {
        if (live) setLinks(null);
      });
    return () => {
      live = false;
    };
  }, [target?.kind, target?.id]);

  if (!target || !links || (links.screenshotCount === 0 && links.workspaceFolders.length === 0)) {
    return null;
  }

  return (
    <div className="detail-workbench-links">
      {links.screenshotCount > 0 && (
        <button
          type="button"
          className="button secondary detail-workbench-chip"
          onClick={() => openStudio({view: 'gallery', target, nodeId})}
        >
          <Icon name="image" />
          <span>{v2.detailWorkbenchShots} ({links.screenshotCount})</span>
        </button>
      )}
      {links.workspaceFolders.map(folder => (
        <button
          key={folder.id}
          type="button"
          className="button secondary detail-workbench-chip"
          title={folder.path}
          onClick={() => openStudio({view: 'files', folderId: folder.id})}
        >
          <Icon name="folder" />
          <span>{v2.detailWorkbenchProjects}: {folder.alias}</span>
        </button>
      ))}
    </div>
  );
}

export function WorkCoverPickerModal({
  defaultTarget,
  source,
  onClose,
  onError,
}: {
  defaultTarget: CollectionTarget | null;
  source:
    | {kind: 'SCREENSHOT'; screenshotId: number; revision: string; fileName: string}
    | {kind: 'WORKSPACE'; folderId: number; relativePath: string; revision: string; fileName: string};
  onClose: () => void;
  onError: (msg: string) => void;
}) {
  const {t, language} = useI18n();
  const v2 = workbenchV2Copy[language];
  const [target, setTarget] = useState<CollectionTarget | null>(defaultTarget);
  const [busy, setBusy] = useState(false);

  const apply = async () => {
    if (!target || busy) return;
    setBusy(true);
    try {
      await api.applyWorkbenchCover({
        target,
        sourceKind: source.kind,
        screenshotId: source.kind === 'SCREENSHOT' ? source.screenshotId : undefined,
        folderId: source.kind === 'WORKSPACE' ? source.folderId : undefined,
        relativePath: source.kind === 'WORKSPACE' ? source.relativePath : undefined,
        revision: source.revision,
      });
      notifyToast('success', v2.coverApplied);
      onClose();
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FeatureModal title={v2.chooseCoverWork} onClose={() => { if (!busy) onClose(); }} className="wb-cover-picker-modal">
      <p className="studio-folder-path">{source.fileName}</p>
      <div className="studio-link-field">
        <span>{t('studio.linkWork')}</span>
        <WorkPicker value={target} disabled={busy} onChange={setTarget} />
      </div>
      <div className="dialog-actions">
        <button type="button" className="button ghost" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="button primary" disabled={busy || !target} onClick={() => void apply()}>
          <Icon name="image" />{v2.setAsCover}
        </button>
      </div>
    </FeatureModal>
  );
}
