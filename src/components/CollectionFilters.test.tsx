// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {I18nProvider} from '../lib/i18n';
import {CollectionStateProvider,useCollection} from '../lib/collectionState';
import {CollectionFilters} from './CollectionFilters';
import {PosterDensityControl} from './PosterDensityControl';
import {PosterGrid} from './PosterGrid';
import {POSTER_WIDTH_DEFAULT,savePosterGridWidth} from '../lib/posterDensity';
import type {MediaNode} from '../types/media';
vi.mock('../lib/api',()=>({desktopAvailable:true,api:{collectionStatuses:async()=>({entries:[],bookMemberships:[],nodeMemberships:[]})}}));
afterEach(()=>{cleanup();savePosterGridWidth(POSTER_WIDTH_DEFAULT);});
it('groups tag/status controls behind one disclosure and keeps active conditions across closing',async()=>{
 const change=vi.fn();const node={userTags:[{id:1,name:'收藏标签'}]} as MediaNode;
 const view=render(<I18nProvider><CollectionStateProvider><CollectionFilters nodes={[node]} value={null} onChange={change} scope="all"/></CollectionStateProvider></I18nProvider>);
 expect(screen.queryByRole('combobox')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'筛选'}));await waitFor(()=>expect(screen.getByRole('combobox',{name:'按观看 / 阅读状态筛选'}).hasAttribute('disabled')).toBe(false));
 fireEvent.keyDown(screen.getByRole('combobox',{name:'按观看 / 阅读状态筛选'}),{key:'Escape',isComposing:true});expect(screen.getByRole('group',{name:'筛选条件'})).toBeTruthy();
 fireEvent.click(screen.getByRole('combobox',{name:'按观看 / 阅读状态筛选'}));fireEvent.click(screen.getByRole('option',{name:'进行中'}));expect(screen.getByRole('button',{name:'筛选 1'})).toBeTruthy();
 fireEvent.keyDown(screen.getByRole('combobox',{name:'按观看 / 阅读状态筛选'}),{key:'Escape'});expect(screen.queryByRole('combobox')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'筛选 1'}));expect(screen.getByRole('combobox',{name:'按观看 / 阅读状态筛选'}).textContent).toContain('进行中');
 fireEvent.click(screen.getByRole('combobox',{name:'按观看 / 阅读状态筛选'}));fireEvent.keyDown(screen.getByRole('combobox',{name:'按观看 / 阅读状态筛选'}),{key:'Escape'});expect(screen.getByRole('group',{name:'筛选条件'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'清除筛选'}));expect(change).toHaveBeenCalledWith(null);expect(screen.getByRole('button',{name:'筛选'})).toBeTruthy();view.unmount();
});

it('supports multi-tag include/exclude with AND/OR switching and poster density zoom',async()=>{
 const a={id:1,userTags:[{id:10,name:'科幻'},{id:20,name:'剧场版'}]} as MediaNode;
 const b={id:2,userTags:[{id:10,name:'科幻'}]} as MediaNode;
 const c={id:3,userTags:[{id:20,name:'剧场版'},{id:30,name:'补番'}]} as MediaNode;
 const all=[a,b,c];
 function Harness(){
  const col=useCollection()!;
  const matched=all.filter(n=>col.matchesTags(n,null,'all')).map(n=>n.id).join(',');
  return <><CollectionFilters nodes={all} value={null} onChange={vi.fn()} scope="all"/><output data-testid="matched">{matched}</output></>;
 }
 render(<I18nProvider><CollectionStateProvider><Harness/></CollectionStateProvider></I18nProvider>);
 expect(screen.getByTestId('matched').textContent).toBe('1,2,3');
 fireEvent.click(screen.getByRole('button',{name:'筛选'}));
 fireEvent.click(screen.getByRole('button',{name:'科幻'}));
 fireEvent.click(screen.getByRole('button',{name:'剧场版'}));
 // Default AND mode matches only node 1
 expect(screen.getByTestId('matched').textContent).toBe('1');
 // Switch to OR mode matches all 3
 fireEvent.click(screen.getByRole('button',{name:'任一匹配'}));
 expect(screen.getByTestId('matched').textContent).toBe('1,2,3');
 // Right click '补番' to exclude node 3
 fireEvent.contextMenu(screen.getByRole('button',{name:'补番'}));
 expect(screen.getByTestId('matched').textContent).toBe('1,2');

 // Poster density control & Ctrl+Wheel update CSS custom property
 render(<I18nProvider><PosterDensityControl/><PosterGrid nodes={[]} viewMode="grid" onOpen={vi.fn()} onMenu={vi.fn()} onBangumi={vi.fn()} onRetryCover={vi.fn()} coverRevision={0}/></I18nProvider>);
 const grid=document.querySelector('.poster-grid-grid') as HTMLElement;
 expect(grid.style.getPropertyValue('--poster-card-min-width')).toBe('164px');
 fireEvent.click(screen.getByRole('button',{name:'放大海报'}));
 expect(grid.style.getPropertyValue('--poster-card-min-width')).toBe('180px');
 fireEvent.wheel(grid,{ctrlKey:true,deltaY:120});
 expect(grid.style.getPropertyValue('--poster-card-min-width')).toBe('164px');
});
