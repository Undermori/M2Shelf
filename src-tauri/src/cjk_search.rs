//! CJK search matching: multi-term intersection, Traditional/Simplified normalization,
//! and Chinese pinyin full/initial matching (with heteronym awareness).

use pinyin::ToPinyinMulti;
use rusqlite::{functions::FunctionFlags, Connection};
use std::{collections::HashMap, sync::OnceLock};
use unicode_normalization::UnicodeNormalization;

const TRAD_TO_SIMP_PAIRS: &str = "萬万與与醜丑專专業业叢丛東东絲丝丟丢兩两嚴严喪丧個个豐丰臨临為为麗丽舉举麼么義义烏乌樂乐喬乔習习鄉乡書书買买亂乱爭争於于虧亏雲云亞亚產产畝亩親亲褻亵億亿僅仅從从侖仑倉仓儀仪們们價价眾众優优夥伙會会傘伞偉伟傳传傷伤倫伦偽伪佇伫體体餘余偵侦側侧僑侨傑杰備备傢家傭佣債债傾倾僂偻僕仆僥侥儉俭兒儿兌兑黨党蘭兰關关興兴茲兹養养獸兽內内岡冈冊册寫写軍军農农沖冲決决況况凍冻凈净淒凄涼凉淩凌減减湊凑凜凛幾几鳳凤憑凭凱凯擊击鑿凿劃划劉刘則则剛刚創创刪删別别剄刭剎刹劑剂剝剥劇剧勸劝辦办務务動动勵励勁劲勞劳勢势勳勋勻匀匯汇匱匮區区醫医華华協协單单賣卖衛卫卻却廠厂廳厅歷历厲厉壓压厭厌廁厕廚厨廈厦廄厩參参雙双發发變变敘叙疊叠隻只葉叶號号嘆叹嘰叽籲吁後后嚇吓呂吕嗎吗噸吨聽听啟启吳吴吶呐嘔呕員员嗆呛嗚呜詠咏響响啞哑噠哒嘵哓嗶哔噦哕嘩哗噲哙噥哝嚕噜噴喷嚀咛嚌哜嚐尝嚥咽嚶嘤囁嗫囂嚣囅冁囈呓囉啰囑嘱國国圖图團团園园圍围圓圆聖圣場场壞坏塊块堅坚壇坛壩坝塢坞墳坟墜坠墮堕壘垒墾垦壯壮聲声壺壶處处復复夠够夢梦夾夹奪夺奮奋獎奖奧奥妝妆婦妇媽妈婁娄嬌娇嬰婴學学孫孙實实寧宁審审寬宽寵宠寶宝對对導导將将尋寻爾尔塵尘屆届屍尸屜屉屢屡層层屬属島岛峽峡嶄崭嶽岳巔巅幣币帥帅師师帳帐帶带幀帧幫帮廣广莊庄慶庆廬庐庫库應应廟庙龐庞廢废開开異异棄弃張张強强彈弹彎弯歸归當当錄录彥彦徹彻徑径徵征憶忆憂忧懷怀態态慫怂慼戚總总懇恳惡恶惱恼慍愠愛爱憤愤憲宪懸悬戀恋戲戏戰战戶户拋抛擁拥擇择擋挡擔担據据擠挤擬拟擴扩擺摆擾扰攝摄敗败敵敌數数斂敛斃毙斷断無无舊旧時时晉晋晝昼暈晕暉晖暢畅暫暂曆历曉晓曖暧曠旷曬晒朧胧條条來来楊杨極极構构槍枪楓枫標标樞枢樹树樺桦檢检權权歡欢歐欧歲岁殘残殺杀毀毁畢毕氣气漢汉湯汤溝沟溫温滄沧滅灭滌涤滯滞滲渗漸渐漁渔漲涨潔洁潛潜潤润澤泽濃浓濕湿濟济濤涛濫滥濱滨瀉泻瀋沈瀏浏濾滤瀕濒灘滩灣湾災灾煙烟煩烦熱热燈灯燒烧營营爛烂牆墙牘牍牽牵猶犹獨独獄狱獅狮獻献獵猎現现瑪玛環环瓊琼畫画疇畴療疗癡痴監监蓋盖盤盘盧卢睜睁瞞瞒矚瞩矯矫礦矿碼码磚砖礎础確确礙碍禮礼禱祷禦御種种稱称穀谷積积穩稳穫获窮穷窯窑竄窜竊窃競竞筆笔筍笋築筑籌筹簽签簡简範范籃篮類类糧粮緊紧糾纠紅红約约級级紀纪純纯綱纲納纳縱纵紛纷紙纸紋纹紡纺紐纽線线練练組组紳绅細细終终絆绊紹绍繹绎經经綜综綠绿維维綿绵緒绪緝缉緞缎締缔緣缘編编緩缓緬缅緯纬縛缚縣县縫缝縮缩績绩繃绷繆缪織织繞绕繪绘繳缴繼继續续纏缠纖纤纜缆罰罚罵骂罷罢羅罗翹翘聯联聰聪聳耸職职肅肃腸肠膚肤脹胀脅胁脈脉脫脱腦脑腫肿腳脚臉脸臘腊臟脏艙舱艦舰艱艰豔艳藝艺節节榮荣藥药蓮莲蔭荫藍蓝蘇苏蘿萝虛虚蟲虫蝕蚀蠻蛮補补裝装裡里製制襲袭見见規规視视覽览覺觉觀观觸触訂订計计訊讯討讨訓训記记講讲設设許许訴诉診诊註注評评詞词詢询試试詩诗話话該该詳详誇夸誌志認认誕诞誘诱語语誠诚誤误說说誰谁課课調调談谈請请諒谅論论諸诸諺谚諾诺謀谋謂谓謎谜謝谢謠谣謙谦謹谨證证識识譜谱譯译議议護护譽誉讀读讓让讚赞貝贝貞贞負负財财貢贡貧贫貨货販贩貪贪貫贯責责貯贮貴贵貸贷費费貼贴貿贸賀贺資资賈贾賦赋質质賬账賭赌賴赖賺赚賽赛贊赞贈赠贏赢贖赎趙赵趕赶趨趋躍跃車车軌轨軒轩軟软較较載载輔辅輕轻輛辆輝辉輩辈輪轮輯辑輸输轉转轟轰辭辞辯辩還还這这進进遠远違违連连遲迟遊游運运過过達达遙遥遜逊遞递適适遷迁選选遺遗邁迈邊边邏逻郵邮鄰邻鄭郑醬酱釋释針针釣钓鈣钙鈍钝鈔钞鐘钟鋼钢鑰钥欽钦鈞钧鈕钮錢钱錦锦錫锡錯错鍋锅鍵键鍾钟鎮镇鏡镜長长門门閃闪閉闭問问閒闲間间悶闷閘闸鬧闹聞闻閩闽閣阁閥阀閨闺閱阅閹阉閻阎闊阔闡阐闢辟隊队陽阳陰阴陣阵階阶際际陸陆陳陈險险隨随隱隐隸隶雖虽雜杂雞鸡離离難难電电霧雾靈灵靜静韋韦韓韩韻韵頁页頂顶頃顷項项順顺須须頑顽頓顿預预領领頗颇頻频顆颗題题額额顏颜願愿顛颠顧顾顯显風风飄飘飛飞飯饭飲饮飾饰飽饱飼饲餅饼餓饿館馆馬马駐驻駕驾駛驶駝驼驕骄驗验驚惊驛驿驟骤髮发鬆松鬥斗鬱郁魚鱼魯鲁鮮鲜鯉鲤鯨鲸鳥鸟鳴鸣鴉鸦鴨鸭鴻鸿鵝鹅鶴鹤鷹鹰麥麦麵面黃黄點点齊齐齋斋齒齿齡龄龍龙龜龟劊刽劍剑尷尴犧牺複复橫横購购繽缤";

fn trad_to_simp_map() -> &'static HashMap<char, char> {
    static MAP: OnceLock<HashMap<char, char>> = OnceLock::new();
    MAP.get_or_init(|| {
        let mut map = HashMap::with_capacity(1200);
        let mut chars = TRAD_TO_SIMP_PAIRS.chars();
        while let (Some(trad), Some(simp)) = (chars.next(), chars.next()) {
            if trad != simp {
                map.entry(trad).or_insert(simp);
            }
        }
        map
    })
}

pub fn normalize(input: &str) -> String {
    let map = trad_to_simp_map();
    let mut out = String::with_capacity(input.len());
    for ch in input.nfkc() {
        let mapped = map.get(&ch).copied().unwrap_or(ch);
        for lower in mapped.to_lowercase() {
            out.push(lower);
        }
    }
    out
}

fn is_ascii_word(token: &str) -> bool {
    !token.is_empty() && token.bytes().all(|b| b.is_ascii_alphanumeric())
}

const MAX_PINYIN_SEGMENT_UNITS: usize = 512;
const MAX_PINYIN_TOKEN_BYTES: usize = 64;

/// Match an ASCII query token against the pinyin full readings and initials of one segment,
/// including heteronyms, without exponential blowup or cross-field bleed.
fn matches_pinyin_segment(segment: &str, token: &str) -> bool {
    let mut units: Vec<Vec<String>> = Vec::new();
    for ch in segment.chars() {
        if units.len() >= MAX_PINYIN_SEGMENT_UNITS {
            break;
        }
        if ch.is_ascii_alphanumeric() {
            units.push(vec![ch.to_ascii_lowercase().to_string()]);
        } else if let Some(multi) = ch.to_pinyin_multi() {
            let mut opts: Vec<String> = Vec::new();
            for py in multi {
                let raw = py.plain().to_ascii_lowercase();
                if raw.is_empty() {
                    continue;
                }
                if raw.contains('ü') {
                    for variant in [raw.replace('ü', "v"), raw.replace('ü', "u")] {
                        if !opts.contains(&variant) && opts.len() < 4 {
                            opts.push(variant);
                        }
                    }
                } else if !opts.contains(&raw) {
                    opts.push(raw);
                }
                if opts.len() >= 4 {
                    break;
                }
            }
            if !opts.is_empty() {
                units.push(opts);
            }
        }
    }
    if units.is_empty() {
        return false;
    }

    // Check initials subsequence match (contiguous in unit sequence, respecting heteronyms).
    let token_bytes = token.as_bytes();
    if units.len() >= token_bytes.len() {
        for start in 0..=(units.len() - token_bytes.len()) {
            let mut matched = true;
            for (offset, &want) in token_bytes.iter().enumerate() {
                if !units[start + offset]
                    .iter()
                    .any(|opt| opt.as_bytes().first() == Some(&want))
                {
                    matched = false;
                    break;
                }
            }
            if matched {
                return true;
            }
        }
    }

    // Check full/mixed syllable contiguous match: each unit can contribute its full syllable or initial.
    // Bounded DP over token index reachable at current unit position.
    let n = token.len();
    let mut reachable = vec![false; n + 1];
    let mut next_reachable = vec![false; n + 1];
    for opts in &units {
        next_reachable.fill(false);
        // Any unit can start a fresh match at token offset 0.
        reachable[0] = true;
        for pos in 0..n {
            if !reachable[pos] {
                continue;
            }
            let rest = &token[pos..];
            for opt in opts {
                if rest.starts_with(opt.as_str()) {
                    let target = pos + opt.len();
                    if target == n {
                        return true;
                    }
                    next_reachable[target] = true;
                } else if opt.starts_with(rest) && pos + rest.len() == n {
                    // Partial prefix match at the end of query (e.g. "jinj" matching "jinji")
                    return true;
                }
                // Also allow single initial transition when continuing a mixed pinyin search
                if let Some(first) = opt.as_bytes().first() {
                    if rest.as_bytes().first() == Some(first) {
                        let target = pos + 1;
                        if target == n {
                            return true;
                        }
                        next_reachable[target] = true;
                    }
                }
            }
        }
        std::mem::swap(&mut reachable, &mut next_reachable);
    }
    false
}

/// Match an ASCII query token against the pinyin full readings and initials of a text,
/// splitting on line/field breaks so unrelated fields do not bleed together.
fn matches_pinyin(text: &str, token: &str) -> bool {
    if token.len() > MAX_PINYIN_TOKEN_BYTES {
        return false;
    }
    text.split(['\n', '\r', '\x1f'])
        .filter(|seg| !seg.trim().is_empty())
        .take(256)
        .any(|seg| matches_pinyin_segment(seg, token))
}

/// Multi-term matching: every whitespace-separated token must match normalized text
/// (Traditional/Simplified + NFKC + case-insensitive) or pinyin full/initials.
pub fn matches_query(haystack: &str, raw_query: &str) -> bool {
    let query = normalize(raw_query.trim());
    if query.is_empty() {
        return true;
    }
    let tokens: Vec<&str> = query.split_whitespace().collect();
    if tokens.is_empty() {
        return true;
    }
    let normalized = normalize(haystack);
    if normalized.is_empty() {
        return false;
    }
    for token in tokens {
        if normalized.contains(token) {
            continue;
        }
        if is_ascii_word(token) && matches_pinyin(&normalized, token) {
            continue;
        }
        return false;
    }
    true
}

pub fn register_sqlite_match(connection: &Connection) -> rusqlite::Result<()> {
    connection.create_scalar_function(
        "m2_match",
        2,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let haystack = ctx.get::<Option<String>>(0)?.unwrap_or_default();
            let query = ctx.get::<Option<String>>(1)?.unwrap_or_default();
            Ok(i64::from(matches_query(&haystack, &query)))
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_traditional_simplified_multi_term_and_pinyin() {
        assert!(matches_query("進擊的巨人 劇場版", "进击"));
        assert!(matches_query("进击的巨人 剧场版", "進擊 劇場"));
        assert!(matches_query("进击的巨人", "jjdjr"));
        assert!(matches_query("進擊的巨人", "jjdjr"));
        assert!(matches_query("进击的巨人", "jinjidejuren"));
        assert!(matches_query("进击的巨人", "jinj"));
        assert!(matches_query("京都动画 紫罗兰永恒花园 剧场版", "jcb zll"));
        assert!(matches_query("重来吧魔王大人", "clb"));
        assert!(matches_query("重要通知", "zytz"));
        assert!(!matches_query("进击的巨人", "海贼王"));
        assert!(!matches_query("进击的巨人", "进击 海贼"));
    }

    #[test]
    fn trad_to_simp_corrections_segment_isolation_and_edge_cases() {
        // 核对修复后的高频简繁配对，确保不再误映射到错字
        for (trad, simp, wrong) in [
            ("橫濱購物紀行", "横滨购物纪行", "浜"),
            ("帥氣登場", "帅气登场", "师气"),
            ("繽紛世界", "缤纷世界", "粉世界"),
            ("勤勞節儉", "勤劳节俭", "节检"),
            ("精彩演繹", "精彩演绎", "演经"),
            ("非常尷尬", "非常尴尬", "尬尬"),
            ("無私犧牲", "无私牺牲", "牲牲"),
            ("嘵嘵不休", "哓哓不休", "晓晓"),
        ] {
            assert!(matches_query(trad, simp), "expected {trad} to match {simp}");
            assert!(matches_query(simp, trad), "expected {simp} to match {trad}");
            assert!(
                !matches_query(trad, wrong),
                "expected {trad} NOT to mismatch {wrong}"
            );
        }

        // 换行/字段分隔符不得把相邻字段首尾汉字拼成假拼音
        assert!(!matches_query("海贼\n王座", "zw"));
        assert!(matches_query("海贼\n王座", "hz wz"));

        // 拼音 u/v 兼容与边界输入
        assert!(matches_query("绿色森林", "ls"));
        assert!(matches_query("女仆咖啡厅", "npkft"));
        assert!(matches_query("任意内容", ""));
        assert!(matches_query("任意内容", "   "));
        assert!(!matches_query("", "abc"));
        let long_ascii = "a".repeat(80);
        assert!(!matches_query("进击的巨人", &long_ascii));
    }
}
