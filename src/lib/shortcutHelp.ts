import type { AppLanguage } from '../types/media';

const zh = {
  title: '键盘快捷键', close: '关闭',
  general: '通用与导航', notes: '工作台 · 笔记', studioMedia: '工作台 · 画廊与项目文件', reader: '漫画与电子书阅读器',
  hint: '快捷键随当前页面生效。输入文字时不会触发单字母或方向导航。',
  quickJump: '快速跳转 / 命令面板', globalSearch: '打开全局搜索', find: '聚焦当前页搜索 / 文内查找',
  settings: '打开设置', back: '返回上一页', reload: '重新加载界面', help: '显示键盘快捷键', dismiss: '关闭弹窗或退出当前模式',
  tabs: '切换 笔记 / 截图画廊 / 项目文件', newNote: '新建笔记', openExternal: '打开外部 Markdown 文件',
  save: '保存当前笔记', focusReading: '切换专注阅读模式',
  quickLook: '快速预览所选文件', openFile: '打开所选项或进入文件夹', parentFolder: '返回上一级目录', images: '灯箱切换上一张 / 下一张',
  pages: '上一页 / 下一页', firstLast: '跳至首页 / 末页', fullscreen: '切换阅读器全屏', bookmark: '添加 / 移除书签',
};
type Copy = Record<keyof typeof zh, string>;
export const shortcutCopy: Record<AppLanguage, Copy> = {
  'zh-CN': zh,
  'en-US': {
    title: 'Keyboard shortcuts', close: 'Close',
    general: 'General & navigation', notes: 'Workbench · Notes', studioMedia: 'Workbench · Gallery & Files', reader: 'Comic & Ebook reader',
    hint: 'Shortcuts apply to the current view. Typing does not trigger single-letter or arrow navigation.',
    quickJump: 'Quick Jump / Command Palette', globalSearch: 'Open global search', find: 'Focus page search / Find in note',
    settings: 'Open settings', back: 'Go back', reload: 'Reload window', help: 'Show keyboard shortcuts', dismiss: 'Close dialog or exit focus mode',
    tabs: 'Switch Notes / Gallery / Project Files', newNote: 'New note', openExternal: 'Open external Markdown file',
    save: 'Save current note', focusReading: 'Toggle focus reading mode',
    quickLook: 'Quick Look selected file', openFile: 'Open item or enter folder', parentFolder: 'Go to parent folder', images: 'Previous / next lightbox image',
    pages: 'Previous / next page', firstLast: 'First / last page', fullscreen: 'Toggle reader fullscreen', bookmark: 'Add / remove bookmark',
  },
  'ja-JP': {
    title: 'キーボードショートカット', close: '閉じる',
    general: '全般とナビゲーション', notes: 'ワークスペース · ノート', studioMedia: 'ワークスペース · 画像とファイル', reader: 'コミック・電子書籍リーダー',
    hint: 'ショートカットは現在の画面に応じて有効です。文字入力中は単一キーや矢印ナビゲーションを行いません。',
    quickJump: 'クイックジャンプ / コマンドパレット', globalSearch: '全体検索を開く', find: 'ページ内検索 / ノート内検索',
    settings: '設定を開く', back: '前の画面に戻る', reload: '再読み込み', help: 'キーボードショートカットを表示', dismiss: 'ダイアログまたは集中モードを閉じる',
    tabs: 'ノート / 画像 / ファイルを切り替え', newNote: '新規ノート', openExternal: '外部 Markdown を開く',
    save: '現在のノートを保存', focusReading: '集中読書モードを切り替え',
    quickLook: '選択ファイルをクイック表示', openFile: '選択項目またはフォルダーを開く', parentFolder: '上のフォルダーへ戻る', images: 'ライトボックスの前 / 次の画像',
    pages: '前 / 次のページ', firstLast: '先頭 / 末尾ページへ', fullscreen: 'リーダー全画面を切り替え', bookmark: 'しおりを追加 / 解除',
  },
  'ko-KR': {
    title: '키보드 단축키', close: '닫기',
    general: '일반 및 탐색', notes: '작업 공간 · 노트', studioMedia: '작업 공간 · 갤러리 및 파일', reader: '만화 및 전자책 리더',
    hint: '단축키는 현재 화면에 맞게 동작합니다. 입력 중에는 단일 문자나 방향키 탐색을 실행하지 않습니다.',
    quickJump: '빠른 이동 / 명령 팔레트', globalSearch: '전체 검색 열기', find: '현재 페이지 / 노트 내 검색',
    settings: '설정 열기', back: '이전 화면으로', reload: '창 새로 고침', help: '키보드 단축키 표시', dismiss: '대화상자 닫기 또는 집중 모드 종료',
    tabs: '노트 / 갤러리 / 프로젝트 파일 전환', newNote: '새 노트 만들기', openExternal: '외부 Markdown 파일 열기',
    save: '현재 노트 저장', focusReading: '집중 읽기 모드 전환',
    quickLook: '선택한 파일 빠른 미리 보기', openFile: '항목 열기 또는 폴더 이동', parentFolder: '상위 폴더로 이동', images: '라이트박스 이전 / 다음 이미지',
    pages: '이전 / 다음 페이지', firstLast: '첫 / 마지막 페이지', fullscreen: '리더 전체 화면 전환', bookmark: '책갈피 추가 / 제거',
  },
};

export function isShortcutHelpKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing || event.metaKey || event.altKey) return false;
  if (!event.ctrlKey && !event.shiftKey && event.key === 'F1') return true;
  const inEditable = event.target instanceof HTMLElement
    && Boolean(event.target.closest('input,textarea,select,[contenteditable],[role=combobox]'));
  if (inEditable) return false;
  if (event.ctrlKey && !event.shiftKey) return event.key === '/' || event.code === 'Slash';
  return !event.ctrlKey && (event.key === '?' || (event.shiftKey && event.code === 'Slash'));
}
export function openShortcutHelp() { window.dispatchEvent(new Event('m2shelf-shortcuts')); }
