// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '../lib/i18n';
import { WindowTitlebar, type WindowMenuActions } from './WindowTitlebar';

vi.mock('../lib/api', () => ({ desktopAvailable: false }));
vi.mock('../lib/settingsStore', () => ({ useAppSettings: () => ({ settings: null, change: vi.fn() }) }));
afterEach(() => { cleanup(); document.body.innerHTML=''; });

function caption(canReload=true, extra:Partial<WindowMenuActions>={}) {
 const reload=vi.fn();
 const actions:WindowMenuActions={reload,canReload,addRoot:vi.fn(),revealRoot:vi.fn(),navigate:vi.fn(),about:vi.fn(),checkUpdate:vi.fn(),official:vi.fn(),setView:vi.fn(),canBrowse:true,canAdd:true,canReveal:true,canView:true,canCheck:true,viewMode:'grid'};
 render(<I18nProvider><WindowTitlebar actions={{...actions,...extra}}/></I18nProvider>);
 return reload;
}

it('uses standard four-column menus without Debug and disables contextual actions outside a reader or library', () => {
 const reload=caption();
 expect(screen.getAllByRole('menuitem').map(el=>el.textContent)).toEqual(['文件','查看','转至','帮助']);
 expect(screen.queryByRole('menuitem',{name:'调试'})).toBeNull();

 fireEvent.click(screen.getByRole('menuitem',{name:'查看'}));
 const reloadItem=screen.getByRole('menuitem',{name:'重新加载'});
 expect(screen.queryByRole('note')).toBeNull();
 expect(screen.getByRole('menuitemcheckbox',{name:'专注阅读模式'}).hasAttribute('disabled')).toBe(true);
 expect(screen.getByRole('menuitem',{name:'阅读器全屏'}).hasAttribute('disabled')).toBe(true);
 expect(screen.queryByText(/F11/)).toBeNull();
 fireEvent.click(reloadItem);expect(reload).toHaveBeenCalledOnce();

 fireEvent.click(screen.getByRole('menuitem',{name:'转至'}));
 expect(screen.getByRole('menuitem',{name:'工作台'})).toBeTruthy();
 expect(screen.getByRole('menuitem',{name:'快速跳转…'})).toBeTruthy();
 for(const key of ['Alt + ←','PgUp','PgDn','B'])expect(screen.getByText(key).closest('button')?.disabled).toBe(true);

 fireEvent.click(screen.getByRole('menuitem',{name:'文件'}));
 expect(screen.getByRole('menuitem',{name:'添加资源库目录…'})).toBeTruthy();
 expect(screen.getByRole('menuitem',{name:'扫描全部资源库'})).toBeTruthy();
 expect(screen.getByRole('menuitem',{name:'在资源管理器中打开资源库'})).toBeTruthy();
 expect(screen.getByRole('menuitem',{name:'添加工作台笔记文件夹…'})).toBeTruthy();
 expect(screen.getByRole('menuitem',{name:'在工作台中打开 .md 笔记…'})).toBeTruthy();
 expect(screen.getByRole('menuitem',{name:'设置'})).toBeTruthy();
 expect(screen.queryByRole('menuitem',{name:'添加目录'})).toBeNull();
 expect(screen.queryByRole('menuitem',{name:'添加本地文件夹'})).toBeNull();

 cleanup();
 caption(true,{hasDetail:true,hasSelectedRoot:true});
 fireEvent.click(screen.getByRole('menuitem',{name:'文件'}));
 expect(screen.getByRole('menuitem',{name:'在资源管理器中打开当前条目'})).toBeTruthy();
 expect(screen.getByRole('menuitem',{name:'扫描当前资源库'})).toBeTruthy();
});

it('invokes contextual reader, back, quick-jump, scan and focus callbacks across View/Go/File, closes and restores focus',()=>{
 const back=vi.fn(),previous=vi.fn(),next=vi.fn(),fullscreen=vi.fn(),bookmark=vi.fn(),openPalette=vi.fn(),toggleNoteFocus=vi.fn(),scanLibrary=vi.fn();
 caption(true,{
  canBack:true,back,openPalette,toggleNoteFocus,canNoteFocus:true,noteFocused:true,scanLibrary,canScan:true,
  reader:{previous,next,fullscreen,bookmark,canPrevious:true,canNext:true,canBookmark:true},
 });
 fireEvent.click(screen.getByRole('menuitem',{name:'查看'}));
 expect(screen.getByRole('menuitemcheckbox',{name:'专注阅读模式'}).getAttribute('aria-checked')).toBe('true');
 fireEvent.click(screen.getByRole('menuitemcheckbox',{name:'专注阅读模式'}));
 expect(toggleNoteFocus).toHaveBeenCalledOnce();

 fireEvent.click(screen.getByRole('menuitem',{name:'查看'}));
 fireEvent.click(screen.getByRole('menuitem',{name:'阅读器全屏'}));
 expect(fullscreen).toHaveBeenCalledOnce();

 fireEvent.click(screen.getByRole('menuitem',{name:'文件'}));
 fireEvent.click(screen.getByRole('menuitem',{name:'扫描全部资源库'}));
 expect(scanLibrary).toHaveBeenCalledOnce();

 for(const [label,callback] of [['返回',back],['快速跳转…',openPalette],['上一页',previous],['下一页',next],['添加 / 移除书签',bookmark]] as const) {
  fireEvent.click(screen.getByRole('menuitem',{name:'转至'}));
  fireEvent.click(screen.getByRole('menuitem',{name:label}));
  expect(callback).toHaveBeenCalledOnce();expect(screen.queryByRole('menu')).toBeNull();expect(document.activeElement).toBe(screen.getByRole('menuitem',{name:'转至'}));
 }
});

it('never executes a disabled boundary action and dismisses through Escape or outside click',()=>{
 const previous=vi.fn();caption(true,{reader:{previous,next:vi.fn(),fullscreen:vi.fn(),bookmark:vi.fn(),canPrevious:false,canNext:true,canBookmark:false}});
 fireEvent.click(screen.getByRole('menuitem',{name:'转至'}));fireEvent.click(screen.getByText('PgUp').closest('button')!);expect(previous).not.toHaveBeenCalled();
 fireEvent.keyDown(screen.getByText('PgDn'),{key:'Escape'});expect(screen.queryByRole('menu')).toBeNull();
 fireEvent.click(screen.getByRole('menuitem',{name:'转至'}));fireEvent.pointerDown(document.body);expect(screen.queryByRole('menu')).toBeNull();
});

it('leaves native F5 and its modifier combinations untouched, as requested', () => {
 const reload=caption();
 for(const ctrlKey of [false,true])for(const shiftKey of [false,true]) {
  const event=new KeyboardEvent('keydown',{key:'F5',ctrlKey,shiftKey,cancelable:true});
  window.dispatchEvent(event);expect(event.defaultPrevented).toBe(false);
 }
 expect(reload).not.toHaveBeenCalled();
});

it('keeps menu disabled during guarded operations and preserves the existing Ctrl+R compatibility', () => {
 let reload=caption(false);fireEvent.click(screen.getByRole('menuitem',{name:'查看'}));
 expect(screen.getByRole('menuitem',{name:'重新加载'}).hasAttribute('disabled')).toBe(true);
 fireEvent.keyDown(document.body,{key:'r',ctrlKey:true});expect(reload).not.toHaveBeenCalled();
 cleanup();reload=caption();
 fireEvent.keyDown(document.body,{key:'r',ctrlKey:true});expect(reload).toHaveBeenCalledOnce();
 const modal=document.createElement('div');modal.setAttribute('aria-modal','true');document.body.append(modal);
 fireEvent.keyDown(document.body,{key:'r',ctrlKey:true});expect(reload).toHaveBeenCalledOnce();
});
