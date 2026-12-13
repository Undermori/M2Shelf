import { describe, expect, it } from "vitest";
import { appendSeriesSuffix, canBindTmdb, bindingDisplayTitle, compareFileModifiedTimes, compareMediaNodes, formatRelativeTime, mediaBadge, nodeDisplayTitle, nodeMatchesQuery } from "./format";
import type { MediaNode } from "../types/media";

describe('manual display names', () => {
  const bound = {displayName: 'Source', folderName: 'Source', nodeType: 'CONTAINER', userTags: [], binding: {providerTitle: 'Official', providerTitleCn: '官方', providerTitleEn: 'Official EN', providerTitleJa: '公式', providerTitleKo: '공식'}} as unknown as MediaNode;
  it('uses an explicit name in every locale without appending a series suffix or changing provider titles', () => {
    for (const language of ['zh-CN', 'en-US', 'ja-JP', 'ko-KR'] as const) {
      const renamed = {...bound, displayName: 'My title [1080p]', manualDisplayName: true};
      expect(nodeDisplayTitle(renamed, language)).toBe('My title [1080p]');
      expect(bindingDisplayTitle(renamed, language)).toBe(bindingDisplayTitle(bound, language));
      expect(nodeMatchesQuery(renamed, 'Official', language)).toBe(true);
    }
  });
  it('overrides active TMDb titles, including when the chosen name equals the source name', () => {
    const movie = {...bound, manualDisplayName: true, tmdbBinding: {active: true, movie: {title: 'Movie title'}}} as MediaNode;
    expect(nodeDisplayTitle(movie)).toBe('Source');
    expect(nodeDisplayTitle({...movie, manualDisplayName: false})).toContain('Movie title');
    expect(nodeDisplayTitle({...bound, manualDisplayName: false}, 'en-US')).toContain('Official EN');
  });
  it('appends the localized series suffix to unbound containers without duplicating existing suffixes', () => {
    const unbound = {displayName: 'BanG Dream!', folderName: 'BanG Dream!', nodeType: 'CONTAINER', userTags: [], binding: null} as unknown as MediaNode;
    expect(nodeDisplayTitle(unbound, 'zh-CN')).toBe('BanG Dream!系列');
    expect(nodeDisplayTitle(unbound, 'en-US')).toBe('BanG Dream! Series');
    expect(nodeDisplayTitle(unbound, 'ja-JP')).toBe('BanG Dream!シリーズ');
    expect(nodeDisplayTitle(unbound, 'ko-KR')).toBe('BanG Dream! 시리즈');
    expect(nodeDisplayTitle({...unbound, displayName: '物语系列'}, 'zh-CN')).toBe('物语系列');
    expect(appendSeriesSuffix('Monogatari Series', 'en-US')).toBe('Monogatari Series');
  });
});

describe("source file update ordering", () => {
  it("compares instants across timezone offsets and puts unavailable dates last in both directions", () => {
    const dates = ["2026-01-01T12:00:00+08:00", "2026-01-01T05:00:00Z", null, "invalid"];
    expect([...dates].sort((a,b) => compareFileModifiedTimes(a,b,"modified-desc"))).toEqual([dates[1], dates[0], null, "invalid"]);
    expect([...dates].sort((a,b) => compareFileModifiedTimes(a,b,"modified-asc"))).toEqual([dates[0], dates[1], null, "invalid"]);
  });
});

it("formats elapsed time in each locale while tolerating future and invalid timestamps", () => {
  const now = Date.parse("2026-09-12T12:00:00Z");
  expect(formatRelativeTime("2026-09-09T12:00:00Z", now, "zh-CN")).toBe("3天前");
  expect(formatRelativeTime("2026-09-12T11:55:00Z", now, "en-US")).toBe("5 minutes ago");
  expect(formatRelativeTime("2026-09-12T10:00:00Z", now, "ja-JP")).toBe("2 時間前");
  expect(formatRelativeTime("2026-09-09T12:00:00Z", now, "ko-KR")).toBe("3일 전");
  expect(formatRelativeTime("2026-09-15T12:00:00Z", now, "en-US")).toBe("in 3 days");
  expect(formatRelativeTime("2026-09-12T11:59:59Z", now, "zh-CN")).toBe("现在");
  expect(formatRelativeTime("invalid", now)).toBe("invalid");
});

it("orders by actual watched timestamps and keeps unwatched works last in either direction", () => {
  const nodes = [
    { id: 1, displayName: "A", lastWatchedAt: null },
    { id: 2, displayName: "B", lastWatchedAt: "2026-01-01T12:00:00+08:00" },
    { id: 3, displayName: "C", lastWatchedAt: "2026-01-01T05:00:00Z" },
  ] as MediaNode[];
  expect([...nodes].sort((a,b) => compareMediaNodes(a,b,"watched-desc","zh-CN")).map(n => n.id)).toEqual([3,2,1]);
  expect([...nodes].sort((a,b) => compareMediaNodes(a,b,"watched-asc","zh-CN")).map(n => n.id)).toEqual([2,3,1]);
});

it("orders by release date from Bangumi, active TMDb, or derived series date and keeps undated works last", () => {
  const nodes = [
    { id: 1, displayName: "NoDate", folderName: "NoDate", binding: null },
    { id: 2, displayName: "S2", folderName: "02", binding: { providerDate: "2015-10-10" } },
    { id: 3, displayName: "S1", folderName: "01", binding: { providerDate: "2014-04-10" } },
    { id: 4, displayName: "Movie", folderName: "03", tmdbBinding: { active: true, movie: { title: "Movie", releaseDate: "2017-11-11" } } },
    { id: 5, displayName: "BanG Dream!", folderName: "BanG Dream!", nodeType: "CONTAINER", binding: null, seriesReleaseDate: "2013-07-01" },
  ] as unknown as MediaNode[];
  expect([...nodes].sort((a,b) => compareMediaNodes(a,b,"release-asc","zh-CN")).map(n => n.id)).toEqual([5,3,2,4,1]);
  expect([...nodes].sort((a,b) => compareMediaNodes(a,b,"release-desc","zh-CN")).map(n => n.id)).toEqual([4,2,3,5,1]);
  expect(nodeDisplayTitle(nodes[4], "zh-CN")).toBe("BanG Dream!系列");
  expect(mediaBadge({ ...nodes[4], mediaKind: "VIDEO", seriesSubjectType: 2 })).toBe("动画 · 系列");
  expect(mediaBadge({ ...nodes[4], mediaKind: "VIDEO", seriesSubjectType: 6 })).toBe("影视 · 系列");
});

it("matches official aliases and multilingual titles independently of the displayed language", () => {
  const node = { displayName: "Folder", folderName: "Folder", userTags: [], binding: { providerTitle: "フリップフラッパーズ", providerTitleCn: "轻拍翻转小魔女", providerAliases: ["Flip Flappers", "フリフラ"] } } as unknown as MediaNode;
  for (const query of ["轻拍", "flip", "ＦＬＩＰ", "フリフラ"]) expect(nodeMatchesQuery(node, query, "en-US")).toBe(true);
  expect(nodeMatchesQuery(node, "missing", "zh-CN")).toBe(false);
});

it('offers manual TMDb on real live-action/legacy series and preserves unsupported and aggregate boundaries',()=>{
 const node={id:1,parentNodeId:2,nodeType:'CONTAINER',mediaKind:'LIVE_ACTION',totalVideoCount:63,binding:null} as unknown as MediaNode;
 expect(canBindTmdb(node)).toBe(true);expect(canBindTmdb({...node,mediaKind:'VIDEO'})).toBe(true);
 for(const patch of [{parentNodeId:null},{totalVideoCount:0},{nodeType:'MIXED' as const},{mediaKind:'ANIMATION' as const},{mediaKind:'COMIC' as const},{workTarget:{sourceNodeIds:[1,2],snapshot:'two-sources'}}]) expect(canBindTmdb({...node,...patch})).toBe(false);
});
