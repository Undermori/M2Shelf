/**
 * Lightweight CJK search matcher for frontend local filtering:
 * - Splits whitespace-separated terms (AND intersection).
 * - Normalizes common Traditional <-> Simplified Chinese characters.
 * - Matches GB2312 Chinese pinyin initials via native Intl.Collator('zh-CN') without shipping dictionary assets.
 */

const TRAD_TO_SIMP_PAIRS =
  '萬万與与醜丑專专業业叢丛東东絲丝丟丢兩两嚴严喪丧個个豐丰臨临為为麗丽舉举麼么義义烏乌樂乐喬乔習习鄉乡書书買买亂乱爭争於于虧亏雲云亞亚產产畝亩親亲褻亵億亿僅仅從从侖仑倉仓儀仪們们價价眾众優优夥伙會会傘伞偉伟傳传傷伤倫伦偽伪佇伫體体餘余偵侦側侧僑侨傑杰備备傢家傭佣債债傾倾僂偻僕仆僥侥儉俭兒儿兌兑黨党蘭兰關关興兴茲兹養养獸兽內内岡冈冊册寫写軍军農农沖冲決决況况凍冻凈净淒凄涼凉淩凌減减湊凑凜凛幾几鳳凤憑凭凱凯擊击鑿凿劃划劉刘則则剛刚創创刪删別别剄刭剎刹劑剂剝剥劇剧勸劝辦办務务動动勵励勁劲勞劳勢势勳勋勻匀匯汇匱匮區区醫医華华協协單单賣卖衛卫卻却廠厂廳厅歷历厲厉壓压厭厌廁厕廚厨廈厦廄厩參参雙双發发變变敘叙疊叠隻只葉叶號号嘆叹嘰叽籲吁後后嚇吓呂吕嗎吗噸吨聽听啟启吳吴吶呐嘔呕員员嗆呛嗚呜詠咏響响啞哑噠哒嘵哓嗶哔噦哕嘩哗噲哙噥哝嚕噜噴喷嚀咛嚌哜嚐尝嚥咽嚶嘤囁嗫囂嚣囅冁囈呓囉啰囑嘱國国圖图團团園园圍围圓圆聖圣場场壞坏塊块堅坚壇坛壩坝塢坞墳坟墜坠墮堕壘垒墾垦壯壮聲声壺壶處处復复夠够夢梦夾夹奪夺奮奋獎奖奧奥妝妆婦妇媽妈婁娄嬌娇嬰婴學学孫孙實实寧宁審审寬宽寵宠寶宝對对導导將将尋寻爾尔塵尘屆届屍尸屜屉屢屡層层屬属島岛峽峡嶄崭嶽岳巔巅幣币帥帅師师帳帐帶带幀帧幫帮廣广莊庄慶庆廬庐庫库應应廟庙龐庞廢废開开異异棄弃張张強强彈弹彎弯歸归當当錄录彥彦徹彻徑径徵征憶忆憂忧懷怀態态慫怂慼戚總总懇恳惡恶惱恼慍愠愛爱憤愤憲宪懸悬戀恋戲戏戰战戶户拋抛擁拥擇择擋挡擔担據据擠挤擬拟擴扩擺摆擾扰攝摄敗败敵敌數数斂敛斃毙斷断無无舊旧時时晉晋晝昼暈晕暉晖暢畅暫暂曆历曉晓曖暧曠旷曬晒朧胧條条來来楊杨極极構构槍枪楓枫標标樞枢樹树樺桦檢检權权歡欢歐欧歲岁殘残殺杀毀毁畢毕氣气漢汉湯汤溝沟溫温滄沧滅灭滌涤滯滞滲渗漸渐漁渔漲涨潔洁潛潜潤润澤泽濃浓濕湿濟济濤涛濫滥濱滨瀉泻瀋沈瀏浏濾滤瀕濒灘滩灣湾災灾煙烟煩烦熱热燈灯燒烧營营爛烂牆墙牘牍牽牵猶犹獨独獄狱獅狮獻献獵猎現现瑪玛環环瓊琼畫画疇畴療疗癡痴監监蓋盖盤盘盧卢睜睁瞞瞒矚瞩矯矫礦矿碼码磚砖礎础確确礙碍禮礼禱祷禦御種种稱称穀谷積积穩稳穫获窮穷窯窑竄窜竊窃競竞筆笔筍笋築筑籌筹簽签簡简範范籃篮類类糧粮緊紧糾纠紅红約约級级紀纪純纯綱纲納纳縱纵紛纷紙纸紋纹紡纺紐纽線线練练組组紳绅細细終终絆绊紹绍繹绎經经綜综綠绿維维綿绵緒绪緝缉緞缎締缔緣缘編编緩缓緬缅緯纬縛缚縣县縫缝縮缩績绩繃绷繆缪織织繞绕繪绘繳缴繼继續续纏缠纖纤纜缆罰罚罵骂罷罢羅罗翹翘聯联聰聪聳耸職职肅肃腸肠膚肤脹胀脅胁脈脉脫脱腦脑腫肿腳脚臉脸臘腊臟脏艙舱艦舰艱艰豔艳藝艺節节榮荣藥药蓮莲蔭荫藍蓝蘇苏蘿萝虛虚蟲虫蝕蚀蠻蛮補补裝装裡里製制襲袭見见規规視视覽览覺觉觀观觸触訂订計计訊讯討讨訓训記记講讲設设許许訴诉診诊註注評评詞词詢询試试詩诗話话該该詳详誇夸誌志認认誕诞誘诱語语誠诚誤误說说誰谁課课調调談谈請请諒谅論论諸诸諺谚諾诺謀谋謂谓謎谜謝谢謠谣謙谦謹谨證证識识譜谱譯译議议護护譽誉讀读讓让讚赞貝贝貞贞負负財财貢贡貧贫貨货販贩貪贪貫贯責责貯贮貴贵貸贷費费貼贴貿贸賀贺資资賈贾賦赋質质賬账賭赌賴赖賺赚賽赛贊赞贈赠贏赢贖赎趙赵趕赶趨趋躍跃車车軌轨軒轩軟软較较載载輔辅輕轻輛辆輝辉輩辈輪轮輯辑輸输轉转轟轰辭辞辯辩還还這这進进遠远違违連连遲迟遊游運运過过達达遙遥遜逊遞递適适遷迁選选遺遗邁迈邊边邏逻郵邮鄰邻鄭郑醬酱釋释針针釣钓鈣钙鈍钝鈔钞鐘钟鋼钢鑰钥欽钦鈞钧鈕钮錢钱錦锦錫锡錯错鍋锅鍵键鍾钟鎮镇鏡镜長长門门閃闪閉闭問问閒闲間间悶闷閘闸鬧闹聞闻閩闽閣阁閥阀閨闺閱阅閹阉閻阎闊阔闡阐闢辟隊队陽阳陰阴陣阵階阶際际陸陆陳陈險险隨随隱隐隸隶雖虽雜杂雞鸡離离難难電电霧雾靈灵靜静韋韦韓韩韻韵頁页頂顶頃顷項项順顺須须頑顽頓顿預预領领頗颇頻频顆颗題题額额顏颜願愿顛颠顧顾顯显風风飄飘飛飞飯饭飲饮飾饰飽饱飼饲餅饼餓饿館馆馬马駐驻駕驾駛驶駝驼驕骄驗验驚惊驛驿驟骤髮发鬆松鬥斗鬱郁魚鱼魯鲁鮮鲜鯉鲤鯨鲸鳥鸟鳴鸣鴉鸦鴨鸭鴻鸿鵝鹅鶴鹤鷹鹰麥麦麵面黃黄點点齊齐齋斋齒齿齡龄龍龙龜龟劊刽劍剑尷尴犧牺複复橫横購购繽缤';

const TRAD_TO_SIMP = new Map<string, string>();
for (let i = 0; i + 1 < TRAD_TO_SIMP_PAIRS.length; i += 2) {
  const trad = TRAD_TO_SIMP_PAIRS[i];
  const simp = TRAD_TO_SIMP_PAIRS[i + 1];
  if (trad !== simp) TRAD_TO_SIMP.set(trad, simp);
}

export function normalizeCjkText(input: string, locale = 'zh-CN'): string {
  const nfkc = input.normalize('NFKC').toLocaleLowerCase(locale);
  let out = '';
  for (const ch of nfkc) {
    out += TRAD_TO_SIMP.get(ch) ?? ch;
  }
  return out;
}

// Standard GB2312 Level-1 pinyin initial anchors sorted under zh-CN collator.
const PINYIN_ANCHORS: readonly [string, string][] = [
  ['a', '阿'],
  ['b', '八'],
  ['c', '嚓'],
  ['d', '咑'],
  ['e', '妸'],
  ['f', '发'],
  ['g', '旮'],
  ['h', '哈'],
  ['j', '讥'],
  ['k', '咔'],
  ['l', '垃'],
  ['m', '妈'],
  ['n', '拿'],
  ['o', '噢'],
  ['p', '啪'],
  ['q', '期'],
  ['r', '然'],
  ['s', '撒'],
  ['t', '塌'],
  ['w', '挖'],
  ['x', '昔'],
  ['y', '压'],
  ['z', '匝'],
];

const zhCollator = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
  ? new Intl.Collator('zh-CN')
  : null;

const initialCache = new Map<string, string>();

function chineseInitial(ch: string): string {
  const simp = TRAD_TO_SIMP.get(ch) ?? ch;
  const cached = initialCache.get(simp);
  if (cached !== undefined) return cached;
  if (!zhCollator || !/[\u4e00-\u9fff]/.test(simp)) {
    initialCache.set(simp, '');
    return '';
  }
  if (zhCollator.compare(simp, PINYIN_ANCHORS[0][1]) < 0) {
    initialCache.set(simp, '');
    return '';
  }
  let lo = 0;
  let hi = PINYIN_ANCHORS.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (zhCollator.compare(simp, PINYIN_ANCHORS[mid][1]) >= 0) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const letter = PINYIN_ANCHORS[best][0];
  if (initialCache.size > 8192) initialCache.clear();
  initialCache.set(simp, letter);
  return letter;
}

export function extractPinyinInitials(text: string): string {
  let out = '';
  for (const ch of text) {
    if (/[a-z0-9]/i.test(ch)) {
      out += ch.toLowerCase();
    } else if (/[\u4e00-\u9fff]/.test(ch)) {
      out += chineseInitial(ch);
    }
  }
  return out;
}

/**
 * Multi-term search matching across one or more candidate text fields:
 * every whitespace-separated token must match either normalized text (case/NFKC/Traditional-Simplified)
 * or, for ASCII alphanumeric tokens, Chinese pinyin initials.
 */
export function matchesMultiTermCjk(
  fields: readonly (string | null | undefined)[],
  rawQuery: string,
  locale = 'zh-CN',
): boolean {
  const normalizedQuery = normalizeCjkText(rawQuery.trim(), locale);
  if (!normalizedQuery) return true;
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  const normalizedFields: string[] = [];
  for (const value of fields) {
    if (value) normalizedFields.push(normalizeCjkText(value, locale));
  }
  if (normalizedFields.length === 0) return false;

  let initialsFields: string[] | null = null;
  for (const token of tokens) {
    if (normalizedFields.some(field => field.includes(token))) continue;
    if (/^[a-z0-9]+$/.test(token)) {
      if (!initialsFields) {
        initialsFields = normalizedFields.map(extractPinyinInitials);
      }
      if (initialsFields.some(initials => initials.includes(token))) continue;
    }
    return false;
  }
  return true;
}
