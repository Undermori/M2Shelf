import {describe, expect, it} from 'vitest';
import {matchesMultiTermCjk} from './cjkMatch';

describe('matchesMultiTermCjk', () => {
  it('supports traditional/simplified normalization, pinyin initials and multi-term intersection', () => {
    expect(matchesMultiTermCjk(['進擊的巨人 劇場版'], '进击')).toBe(true);
    expect(matchesMultiTermCjk(['进击的巨人 剧场版'], '進擊 劇場')).toBe(true);
    expect(matchesMultiTermCjk(['进击的巨人'], 'jjdjr')).toBe(true);
    expect(matchesMultiTermCjk(['進擊的巨人'], 'jjdjr')).toBe(true);
    expect(matchesMultiTermCjk(['京都动画', '紫罗兰永恒花园'], 'jddh zll')).toBe(true);
    expect(matchesMultiTermCjk(['京都动画', '紫罗兰永恒花园'], 'jddh 海贼')).toBe(false);
  });

  it('normalizes corrected traditional/simplified pairs without wrong mappings and handles empty queries', () => {
    const cases: [string, string, string][] = [
      ['橫濱購物紀行', '横滨购物纪行', '浜'],
      ['帥氣登場', '帅气登场', '师气'],
      ['繽紛世界', '缤纷世界', '粉世界'],
      ['勤勞節儉', '勤劳节俭', '节检'],
      ['精彩演繹', '精彩演绎', '演经'],
      ['非常尷尬', '非常尴尬', '尬尬'],
      ['無私犧牲', '无私牺牲', '牲牲'],
      ['嘵嘵不休', '哓哓不休', '晓晓'],
    ];
    for (const [trad, simp, wrong] of cases) {
      expect(matchesMultiTermCjk([trad], simp)).toBe(true);
      expect(matchesMultiTermCjk([simp], trad)).toBe(true);
      expect(matchesMultiTermCjk([trad], wrong)).toBe(false);
    }
    expect(matchesMultiTermCjk(['任意标题'], '')).toBe(true);
    expect(matchesMultiTermCjk(['任意标题'], '   ')).toBe(true);
    expect(matchesMultiTermCjk([], 'abc')).toBe(false);
  });
});
