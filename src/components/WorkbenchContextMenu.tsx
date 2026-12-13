import {Fragment, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Icon, type IconName} from './Icon';

export interface WorkbenchMenuAction {
  id: string;
  label: string;
  icon?: IconName;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

export function WorkbenchContextMenu({
  x,
  y,
  label,
  items,
  onClose,
}: {
  x: number;
  y: number;
  label: string;
  items: WorkbenchMenuAction[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const [pos, setPos] = useState({left: x, top: y});

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!restoreFocusRef.current && document.activeElement instanceof HTMLElement && document.activeElement.isConnected && !el.contains(document.activeElement)) {
      restoreFocusRef.current = document.activeElement;
    }
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const left = Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad));
    const top = Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad));
    setPos({left, top});
    el.focus({preventScroll: true});
  }, [x, y, items.length]);

  useEffect(() => {
    const menuEl = ref.current;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (!ref.current) return;
      const buttons = Array.from(ref.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      if (!buttons.length) return;
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        buttons[index < 0 ? 0 : (index + 1) % buttons.length]?.focus({preventScroll: true});
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        buttons[index < 0 ? buttons.length - 1 : (index - 1 + buttons.length) % buttons.length]?.focus({
          preventScroll: true,
        });
      } else if (event.key === 'Home') {
        event.preventDefault();
        buttons[0]?.focus({preventScroll: true});
      } else if (event.key === 'End') {
        event.preventDefault();
        buttons[buttons.length - 1]?.focus({preventScroll: true});
      }
    };
    const onScroll = () => onClose();
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onScroll);
      const prev = restoreFocusRef.current;
      const active = document.activeElement;
      if (prev && prev.isConnected && (!active || active === document.body || menuEl?.contains(active))) {
        prev.focus({preventScroll: true});
      }
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      tabIndex={-1}
      className="context-menu workbench-context-menu"
      role="menu"
      aria-label={label}
      style={{left: pos.left, top: pos.top}}
      onPointerDown={e => e.stopPropagation()}
      onContextMenu={e => e.preventDefault()}
    >
      <p title={label}>{label}</p>
      {items.map(item => (
        <Fragment key={item.id}>
          {item.dividerBefore && <span className="menu-divider" role="separator" />}
          <button
            type="button"
            role="menuitem"
            className={item.danger ? 'is-danger' : undefined}
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.icon && <Icon name={item.icon} />}
            <span className="wb-menu-label">{item.label}</span>
            {item.shortcut && (
              <span className="wb-menu-shortcut" aria-hidden="true">
                {item.shortcut}
              </span>
            )}
          </button>
        </Fragment>
      ))}
    </div>,
    document.body,
  );
}
