import React, { createContext, useContext, useEffect, useState } from "react";

export type Locale = "zh-CN" | "zh-TW" | "en";

const LOCALE_STORAGE_KEY = "steam_arbitrage_helper_locale_v1";

/** Exact phrase overrides for Traditional Chinese (Taiwan / HK terminology) */
const ZH_TW_PHRASES: [string, string][] = [
  ["Steam 挂刀助手", "Steam 掛刀助手"],
  ["扩展直达版", "擴充直達版"],
  ["行情大厅", "行情大廳"],
  ["选品与试算", "選品與試算"],
  ["记录与复盘", "記錄與複盤"],
  ["工具", "工具"],
  ["挂刀计算器", "掛刀計算器"],
  ["持仓与监控", "持倉與監控"], ["资产管理", "資產管理"], ["已出售与复盘", "已出售與復盤"],
  ["今日解冻", "今日解凍"], ["待补行情", "待補行情"], ["数据备份", "資料備份"],
  ["当前币种", "目前幣種"], ["行情来源", "行情來源"], ["监控与通知", "監控與通知"], ["简体中文", "简体中文"],
  ["仅关注", "僅關注"], ["未关联行情的持仓", "未關聯行情的持倉"],
  ["刷新周期", "重新整理週期"], ["排行与提醒规则", "排行與提醒規則"], ["详情", "詳情"],
  ["自选行情与排行", "自選行情與排行"],
  ["7 天台账", "7 天帳本"],
  ["Steam 扩展管理", "Steam 擴充管理"],
  ["Steam 原生 Chrome 扩展管理", "Steam 原生 Chrome 擴充管理"],
  ["分币种台账", "分幣種帳本"],
  ["各币种独立统计，不换汇", "各幣種獨立統計，不換匯"],
  ["界面语言", "介面語言"],
  ["监控中", "監控中"],
  ["缓存", "快取"],
  ["链接", "連結"],
  ["默认", "預設"],
  ["刷新", "重新整理"],
  ["扩展", "擴充功能"],
  ["台账", "帳本"],
  ["余额", "餘額"],
  ["信息", "資訊"],
  ["软件", "軟體"],
  ["程序", "程式"],
  ["屏幕", "螢幕"],
  ["窗口", "視窗"],
  ["文件", "檔案"],
  ["文件夹", "資料夾"],
  ["目录", "目錄"],
  ["粘贴", "貼上"],
  ["剪贴板", "剪貼簿"],
  ["设置", "設定"],
  ["支持", "支援"],
  ["启用", "啟用"],
  ["禁用", "停用"],
  ["登录", "登入"],
  ["账号", "帳號"],
  ["网络", "網路"],
  ["代理", "代理"],
  ["加载", "載入"],
  ["运行", "執行"],
  ["后台", "背景"],
  ["重启", "重啟"],
  ["导出", "匯出"],
  ["导入", "匯入"],
  ["解冻", "解凍"],
  ["锁定", "鎖定"],
  ["预计", "預計"],
  ["统计", "統計"],
  ["累计", "累計"],
  ["勾选", "勾選"],
  ["备份", "備份"],
  ["提醒", "提醒"],
];

/** Common Simplified -> Traditional character map covering UI vocabulary */
const S2T_FROM =
  "万与专业丛东丝丢两严丧个临为丽举么义乌乐乔习乡书买乱争于亏云亚产亲亵亿仅从仑仓仪们价众优伙会伟传伤伦伪伯伴伸似但位体何余佛作你佣佩佳使例供依侠侦侧侨侮侯侵便促俄俊俗保信俩修俯俱仓个倍倒倔候借倦伦值假伟偏做停健偶偷偿傀傅储催傲傻像僚僧僵价仪亿俭儒尽层届属屡履岁岂岗岛岩岭岳岸峡峰崇川州巡帅师席帐带常帽幅幕帮干平年并幸广庄庆庇床序库应底店庙府庞废度座庭康庸廉廊廓延建开异弃张弥弦弯弱弹强归当录形彩彻径待很律后徐徒得徘御复微德心必忆忌忍志忘忙忠忧快念忽怀态怂怒怕怖思怠急怨总恐恒恋恤恨恩恬恭息恳恶恼悄悦悉悔悟悠患悬悯悲悴情惑惜惠惧惨惩惯想惹愁愈愉意愚感愿慈慌慎慑慕慢慧慰慷憋憎怜凭憩宪忆应怀态怼戏成我戒战截户房所扁扇手才扎扑打扔托扛扣执扩扫扬扭扮扯扰扳扶批找承技抄把抑抓投抗折抚抛抠抡抢护报披抬抱抵抹押抽担拆拉拌拍拐拒拓拔拖拘招拜拟拢拣拥拦拧拨择括拭拯拱拳拷拼拾拿持挂指按挑挖挨挪挫振挺挽捂捆捉捍捎捏捐捕捞损捡换捣捧据捶捷掀掂授掉掌掏排掖掘掠探接控推掩措掬掰掷掸掺揉描提插揖扬换握揣援搀搁搂搅搏搓搜搞搬搭携摄摆摇摊摔摘摧摩摸摹撑撒撕撞撤拨撩撬播撮撰扑撵撼擂操擎擒擦攀攒攘摄支收改攻放政故效敌敏救教敛敝敞敢散敦敬数敲整敷文斋斑斗料斜斤斥断斯新方施旁旅旋族旗无既日旦旧旨早旬旭时旺昂昆昌明昏易昔星映春昧昨昭是显晃晋晒晓晕晚晨普景晰晴晶智暂暑暖暗畅暂暮暴历旷曲更书曹曼曾替最月有朋服朗望朝期木未末本术朱朴机朽杀杂权杆杉李材村杖杜束条来杨杭杯杰松板极构析枕林果枝枢枪枫枯架枷柄柏某染柔柜查柬柯柱柳柴标栈栋栏树栓栖栗校株样核根格栽桂桃框案桌桐桑档桥桦桩桶梁梅梗梢梦梧梨梭梯械梳检棉棋棍棒棕棚森棱棵棺椅植椎椒椰椭椿楔楚楞楠业极楷楼概榄榆榈榨榜荣榴槐枪槽乐樊楼标枢样树桥机椭横樱橱欢欣欧欲欺款歉歌止正此步武歧岁历归歹死歼殁残殒殓殡段杀壳毁毅母每毒比毕毛毫毡氏民气氢氧氨氮氯水永求汇汉汗汝江池污汤汪汰汲汹汽沃沈沉沙沟没沣沧沫沮河沸油治沼沾沿泄泉泊法泛泡波泣泥注泪泰泳泽洁洋洒洗洛洞津洪洲活洼洽派流浅浆浇浊测济浏浑浓浙浚浜浮浴海浸涂消涉涌涎涛涝涟涡涣涤润涧涨涩渊渐渔渗渠渡渣渤温港游渺湃湍湖湘湛湾湿溃溅溉源溜溢溪溯溶溺满滤滥滨滩滴滚滞满漆漏演漠漩漫漱涨渐洁潜润潮澎澄澈澜澡泽澳激浊浓湿济涛滥滨滩濒溅滤瀑灌火灭灯灰灵灶灸灾灿炉炊炎炒炕炔炖炙炭炮炯炳炸点炼炽烁烂烃烈烘烙烛烟烤烦烧热烯烷烹烽焉焊焕焖焙焚焦焰然炼煌煎煞煤照煮煽熊熏熔熙熟熨熬热燃灯燕爆爪爬爱爵父爷爸爽片版牌牙牛牡牢牧物牲牵特牺犀犁犬犯状犹狂狄狐狗狙狠独狭狮狱狸狼猎猛猜猪猫献猴犹猾猿狱狮奖独获兽獭献玄率玉王玖玛玩环现玲玻珊珍珠班现球理琉琐琢琴琵琶琼瑛瑞瑟瑰瑶璃壁环瓜瓢瓣瓦瓶瓷甘甚甜生甥用甩田由甲申电男甸画畅界畏畔留畜略番画异当畸疆疏疑疗疚疫疤疥疮疯疱疲疼疾痂病症痊痒痕痘痛痞痢痪痰痴痹瘟瘤瘦瘩瘪瘫瘾癌癸登白百皂的皆皇皮皱盈益盏盐监盒盔盖盗盘盛盟目盲直相盾省眉看真眠眼着睁睡督睦睫睛睬瞄瞎瞒瞧瞪瞬瞳瞻矛矣知矫短矮石矿码砂砌砍研砖砚泵砸砾破硅硕硝硫硬确硼碎碗碟碧碰碱碳碾磁磅磊磋磨磷礁示礼社祈祖祝神祟祠祥票祭祯祷祸禁禄禅福禹离禽禾秃秀私秋种科秒秘租秤秦秧秩积称移稀程稍税稚稳稻稼稽稿谷穗穆穴究穷空穿突窃窄窍窑窗窝窟窥窦立竖站竞竟章童竭端竹竿笋笑笔笛符笨第笼等筋筑筒答策筛筝筹签简算管箭箱篇篓篮篱篷簇籍米类粉粒粗粘粟粥粮粹精糊糕糖糟糠系紊素索紧紫累繁纠红纤约级纪纬纯纱纲纳纵纷纸纹纺纽线练组绅细织终绊绍绎经绑绒结绕绘给绚络绝绞统绢绣继绩绪续绫绮绯绰绳维绵绷绸综绽绿缀缄缆缓缔缕编缘缚缝缠缩缴网罗罚罢罩罪置署羊美羔群羟羧羡义羽翁翅翔翘翠翻翼耀老考者而耍耐耗耕耙耳耶聊职联聘聚聪肉肌肋肖肚肛肝肠股肢肤肥肩肯育肺肾肿胀胁胃胆背胎胖胜胞胡脉脊脏脐脑脓脚脱脸脾腊腐腔腕腥腮腰腾腿臂臆臣自臭至致臼舅与兴举旧舌舍舒舞舟航般舰舱船良色艳艺艾节芋芒芜芝芦芬芭芯花芳芹芽苇苍苏苑苔苗苛若苦英范茄茅茎茧荐荒荣药荷获莹莺莽菇菊菌菜菠菩菱菲萃萌萍萎萝萤营萧萨落著葛葡董葫芦葬葱葵蒂蒋蒙蒜蒸蓄蓉蓝蓟蓬蔑蔓蔗蔚蔡蔬蔷蔼蔽蕉蕊蕴蕾薄薪薯藏艺药苏苑苹范茎茧荐荒荣荫药荷获莹莺莽菇菊菌菜菠菩菱菲萃萌萍萎萝萤营萧萨落著葛葡董葫芦葬葱葵蒂蒋蒙蒜蒸蓄蓉蓝蓟蓬蔑蔓蔗蔚蔡蔬蔷蔼蔽蕉蕊蕴蕾薄薪薯藏虎虏虐虑虚虫虹虽虾蚀蚁蚂蚊蚕蚜蚝蛋蛙蛛蛟蛤蛮蛰蛾蜂蜗蝉蜡蝇蝶融螺蟹蠢血行衍街衡衣补表衫衬衰衷袋袍袖袜袭装裤裹褐褒褶西要覆见观规觅视览觉誉角解触言订讣计认讥讨让讫训议讯记讲讳讴讶许讹论讼讽设访诀证评诅识诈诉诊词译试诗诚话诞诡询该详建语误说诵请诸诺读诽课谁调谅谈谊谋谍谎谐谓谚谜谢谣谤谦谨谩谬谭谱谴谷豆豌象豪豹貌贝贞负财贡贫货贩贪贯责贮贰贵贬买贷费贴贻贸贺赂赁贿资贾贼赈赊宾赐赏赔赖赘赚赛赞赠赡赢赤赫走赴赵赶起趁超越趋趣足跃跋跌跑距跟跨跪路跳踏踢踩踪蹄蹈身躬躯躲车轧轨轩转轮软轰轴轻载轿较辅辆辈辉辑输辐辖辕辞辩辨农迅迎近返还这进远违连迟追退送逃逆选逊透逐递途逗通逛逝速造逢连逮进逸逻逼遇遍遏道遗遥遭遮遵避邀迈还邦邪邮邻郁郊郎郑部郭都鄂乡鄙配酒酝酚酿酸醇醉醋醒采释里重野量金鉴针钉钓钙钝钞钟钠钢钥钦钧钩钮钱钳钻钾铁铂铃铅铆铜铝铡铣铭铬铮铰铲银铸铺链销锁锄锅锈锋锌锐错锚锡锣锤锦键锯锰错钱锦锡镜镣长门闭问闯闰闲间闷闸闹闺闻闽阀阁阅阉阎阐阔队防阳阴阵阶阻阿附际陆陈陋陌降限院除险陪陵陶陷隆随隐隔障隶难雀雁雄雅集雇雌雕虽双杂雏雪零雷雾需震霉霍霓霜霞露霸青静非靠面革鞋鞍鞘鞠韦韧韩音韵页顶项顺须顽顾顿颁颂预颅领颇颈颊频颗题额颜愿颠类顾颤显风飘飞食饥饭饮饰饱饲饶饺饼饿馁馅馆馈馏馋首香马驭驯驰驱驳驴驶驷驸驹驻驼驾驿骂骄骆骇验骏骑骗骚骤骨高鬓斗闹郁鬼魂魄魅魔鱼鲁鲜鲤鲸鳄鸟鸡鸣鸥鸦鸭鸯鸳鸵鸽鸿鹅鹊鹏鹤鹰鹿麦麻黄黎黑默点党鼓鼠鼻齐齿龄龙龟";
const S2T_TO =
  "萬與專業叢東絲丟兩嚴喪個臨為麗舉麼義烏樂喬習鄉書買亂爭於虧雲亞產親褻億僅從侖倉儀們價眾優夥會偉傳傷倫偽伯伴伸似但位體何餘佛作你傭佩佳使例供依俠偵側僑侮侯侵便促俄俊俗保信倆修俯俱倉個倍倒倔候借倦倫值假偉偏做停健偶偷償傀傅儲催傲傻像僚僧僵價儀億儉儒盡層屆屬屢履歲豈崗島岩嶺岳岸峽峰崇川州巡帥師席帳帶常帽幅幕幫幹平年並幸廣莊慶庇床序庫應底店廟府龐廢度座庭康庸廉廊廓延建開異棄張彌弦彎弱彈強歸當錄形彩徹徑待很律後徐徒得徘禦復微德心必憶忌忍志忘忙忠憂快念忽懷態慫怒怕怖思怠急怨總恐恆戀恤恨恩恬恭息懇惡惱悄悅悉悔悟悠患懸憫悲悴情惑惜惠懼慘懲慣想惹愁愈愉意愚感願慈慌慎懾慕慢慧慰慷憋憎憐憑憩憲憶應懷態懟戲成我戒戰截戶房所扁扇手才扎撲打扔托扛扣執擴掃揚扭扮扯擾扳扶批找承技抄把抑抓投抗折撫拋摳掄搶護報披抬抱抵抹押抽擔拆拉拌拍拐拒拓拔拖拘招拜擬攏揀擁攔擰撥擇括拭拯拱拳拷拼拾拿持掛指按挑挖挨挪挫振挺挽捂捆捉捍捎捏捐捕撈損撿換搗捧據捶捷掀掂授掉掌掏排掖掘掠探接控推掩措掬掰擲撣摻揉描提插揖揚換握揣援攙擱摟攪搏搓搜搞搬搭攜攝擺搖攤摔摘摧摩摸摹撐撒撕撞撤撥撩撬播撮撰撲攆撼擂操擎擒擦攀攢攘攝支收改攻放政故效敵敏救教斂敝敞敢散敦敬數敲整敷文齋斑斗料斜斤斥斷斯新方施旁旅旋族旗無既日旦舊旨早旬旭時旺昂昆昌明昏易昔星映春昧昨昭是顯晃晉曬曉暈晚晨普景晰晴晶智暫暑暖暗暢暫暮暴曆曠曲更書曹曼曾替最月有朋服朗望朝期木未末本術朱朴機朽殺雜權杆杉李材村杖杜束條來楊杭杯傑松板極構析枕林果枝樞槍楓枯架枷柄柏某染柔櫃查柬柯柱柳柴標棧棟欄樹栓棲栗校株樣核根格栽桂桃框案桌桐桑檔橋樺樁桶梁梅梗梢夢梧梨梭梯械梳檢棉棋棍棒棕棚森棱棵棺椅植椎椒椰橢椿楔楚楞楠業極楷樓概欖榆櫚榨榜榮榴槐槍槽樂樊樓標樞樣樹橋機橢橫櫻櫥歡欣歐欲欺款歉歌止正此步武歧歲曆歸歹死殲歿殘殞殮殯段殺殼毀毅母每毒比畢毛毫氈氏民氣氫氧氨氮氯水永求匯漢汗汝江池污湯汪汰汲洶汽沃沈沉沙溝沒灃滄沫沮河沸油治沼沾沿泄泉泊法泛泡波泣泥注淚泰泳澤潔洋灑洗洛洞津洪洲活窪洽派流淺漿澆濁測濟瀏渾濃浙浚浜浮浴海浸塗消涉湧涎濤澇漣渦渙滌潤澗漲澀淵漸漁滲渠渡渣渤溫港遊渺湃湍湖湘湛灣濕潰濺溉源溜溢溪溯溶溺滿濾濫濱灘滴滾滯滿漆漏演漠漩漫漱漲漸潔潛潤潮澎澄澈瀾澡澤澳激濁濃濕濟濤濫濱灘瀕濺濾瀑灌火滅燈灰靈灶灸災燦爐炊炎炒炕炔燉炙炭炮炯炳炸點煉熾爍爛烴烈烘烙燭煙烤煩燒熱烯烷烹烽焉焊煥燜焙焚焦焰然煉煌煎煞煤照煮煽熊熏熔熙熟熨熬熱燃燈燕爆爪爬愛爵父爺爸爽片版牌牙牛牡牢牧物牲牽特犧犀犁犬犯狀猶狂狄狐狗狙狠獨狹獅獄狸狼獵猛猜豬貓獻猴猶猾猿獄獅獎獨獲獸獺獻玄率玉王玖瑪玩環現玲玻珊珍珠班現球理琉瑣琢琴琵琶瓊瑛瑞瑟瑰瑤璃壁環瓜瓢瓣瓦瓶瓷甘甚甜生甥用甩田由甲申電男甸畫暢界畏畔留畜略番畫異當畸疆疏疑療疚疫疤疥瘡瘋皰疲疼疾痂病症痊癢痕痘痛痞痢瘓痰癡痹瘟瘤瘦瘩癟癱癮癌癸登白百皂的皆皇皮皺盈益盞鹽監盒盔蓋盜盤盛盟目盲直相盾省眉看真眠眼著睜睡督睦睫睛睬瞄瞎瞞瞧瞪瞬瞳瞻矛矣知矯短矮石礦碼砂砌砍研磚硯泵砸礫破矽碩硝硫硬確硼碎碗碟碧碰鹼碳碾磁磅磊磋磨磷礁示禮社祈祖祝神祟祠祥票祭禎禱禍禁祿禪福禹離禽禾禿秀私秋種科秒秘租秤秦秧秩積稱移稀程稍稅稚穩稻稼稽稿穀穗穆穴究窮空穿突竊窄竅窯窗窩窟窺竇立豎站競竟章童竭端竹竿筍笑筆笛符笨第籠等筋築筒答策篩箏籌簽簡算管箭箱篇簍籃籬篷簇籍米類粉粒粗粘粟粥糧粹精糊糕糖糟糠系紊素索緊紫累繁糾紅纖約級紀緯純紗綱納縱紛紙紋紡紐線練組紳細織終絆紹繹經綁絨結繞繪給絢絡絕絞統絹繡繼績緒續綾綺緋綽繩維綿繃綢綜綻綠綴緘纜緩締縷編緣縛縫纏縮繳網羅罰罷罩罪置署羊美羔群羥羧羨義羽翁翅翔翹翠翻翼耀老考者而耍耐耗耕耙耳耶聊職聯聘聚聰肉肌肋肖肚肛肝腸股肢膚肥肩肯育肺腎腫脹脅胃膽背胎胖勝胞胡脈脊臟臍腦膿腳脫臉脾臘腐腔腕腥腮腰騰腿臂臆臣自臭至致臼舅與興舉舊舌舍舒舞舟航般艦艙船良色豔藝艾節芋芒蕪芝蘆芬芭芯花芳芹芽葦蒼蘇苑苔苗苛若苦英范茄茅莖繭薦荒榮藥荷獲瑩鶯莽菇菊菌菜菠菩菱菲萃萌萍萎蘿螢營蕭薩落著葛葡董葫蘆葬蔥葵蒂蔣蒙蒜蒸蓄蓉藍薊蓬蔑蔓蔗蔚蔡蔬薔藹蔽蕉蕊蘊蕾薄薪薯藏藝藥蘇苑蘋范莖繭薦荒榮蔭藥荷獲瑩鶯莽菇菊菌菜菠菩菱菲萃萌萍萎蘿螢營蕭薩落著葛葡董葫蘆葬蔥葵蒂蔣蒙蒜蒸蓄蓉藍薊蓬蔑蔓蔗蔚蔡蔬薔藹蔽蕉蕊蘊蕾薄薪薯藏虎虜虐慮虛蟲虹雖蝦蝕蟻螞蚊蠶蚜蠔蛋蛙蛛蛟蛤蠻蟄蛾蜂蝸蟬蠟蠅蝶融螺蟹蠢血行衍街衡衣補表衫襯衰衷袋袍袖襪襲裝褲裹褐褒褶西要覆見觀規覓視覽覺譽角解觸言訂訃計認譏討讓訖訓議訊記講諱謳訝許訛論訟諷設訪訣證評詛識詐訴診詞譯試詩誠話誕詭詢該詳建語誤說誦請諸諾讀誹課誰調諒談誼謀諜謊諧謂諺謎謝謠謗謙謹謾謬譚譜譴谷豆豌象豪豹貌貝貞負財貢貧貨販貪貫責貯貳貴貶買貸費貼貽貿賀賂賃賄資賈賊賑賒賓賜賞賠賴贅賺賽贊贈贍贏赤赫走赴趙趕起趁超越趨趣足躍跋跌跑距跟跨跪路跳踏踢踩蹤蹄蹈身躬軀躲車軋軌軒轉輪軟轟軸輕載轎較輔輛輩輝輯輸輻轄轅辭辯辨農迅迎近返還這進遠違連遲追退送逃逆選遜透逐遞途逗通逛逝速造逢連逮進逸邏逼遇遍遏道遺遙遭遮遵避邀邁還邦邪郵鄰鬱郊郎鄭部郭都鄂鄉鄙配酒醞酚釀酸醇醉醋醒采釋裡重野量金鑒針釘釣鈣鈍鈔鐘鈉鋼鑰欽鈞鉤鈕錢鉗鑽鉀鐵鉑鈴鉛鉚銅鋁鍘銑銘鉻錚鉸鏟銀鑄鋪鏈銷鎖鋤鍋鏽鋒鋅銳錯錨錫鑼錘錦鍵鋸錳錯錢錦錫鏡鐐長門閉問闖閏閒間悶閘鬧閨聞閩閥閣閱閹閻闡闊隊防陽陰陣階阻阿附際陸陳陋陌降限院除險陪陵陶陷隆隨隱隔障隸難雀雁雄雅集雇雌雕雖雙雜雛雪零雷霧需震黴霍霓霜霞露霸青靜非靠面革鞋鞍鞘鞠韋韌韓音韻頁頂項順須頑顧頓頒頌預顱領頗頸頰頻顆題額顏願顛類顧顫顯風飄飛食飢飯飲飾飽飼饒餃餅餓餒餡館饋餾饞首香馬馭馴馳驅駁驢駛駟駙駒駐駝駕驛罵驕駱駭驗駿騎騙騷驟骨高鬢鬥鬧鬱鬼魂魄魅魔魚魯鮮鯉鯨鱷鳥雞鳴鷗鴉鴨鴦鴛鴕鴿鴻鵝鵲鵬鶴鷹鹿麥麻黃黎黑默點黨鼓鼠鼻齊齒齡龍龜";

const S2T_CHAR_MAP = new Map<string, string>();
for (let i = 0; i < Math.min(S2T_FROM.length, S2T_TO.length); i++) {
  if (S2T_FROM[i] !== S2T_TO[i]) {
    S2T_CHAR_MAP.set(S2T_FROM[i], S2T_TO[i]);
  }
}

/** English translations for exact UI labels, headings, buttons, and placeholders */
const MARKET_LABELS: Record<string, string> = {
  "· 买入成本 ÷ Steam 扣费后到账，比例越低越好": "· Cost ÷ Steam net proceeds, lower is better",
  "当前达标": "Qualified",
  "可比价": "Ready",
  "今天将解冻": "Unlock today",
  "买入来源": "Source",
  "国内最低": "Best CN price",
  "悠悠有品": "YouPin",
  "未启用": "Off",
  "最高求购折扣低优先": "Bid ratio ↑",
  "挂牌折扣低优先": "Listing ratio ↑",
  "日成交量高优先": "Daily sales ↓",
  "本页日成交量高优先": "Page sales ↓",
  "买入单价低优先": "Buy price ↑",
  "更多筛选": "Filters",
  "收起筛选": "Hide filters",
  "仅看双平台有效报价": "Both quotes valid",
  "显示": "Showing",
  "清空筛选": "Reset filters",
  "饰品": "Item",
  "未录价": "No price",
  "折）": " / 10)",
  "持仓": "Held", "折扣": "Ratio", "买入": "Cost", "解冻": " to unlock",
  "解冻时间：": "Unlock time ", "总价": "Total", "收起": "Close", "添加": "Add",
  "已上架": "Listed", "待核对": "Verify", "已确认": "Confirmed", "暂无买单": "No bids",
  "购入日:": "Bought", "预期卖价:": "Target", "参考价": "Reference",
  "挂刀比例:": "Ratio", "(原预期": "(target", "(净到账": "(net",
  "成交价": "Sale price", "求购总量": "Bids", "· 在售": "· Listings", "价差": "Spread",
  "公开行情": "Public", "求购": "Bids", "最低": "Low", "最高": "High",
  "本地采样": "Local samples", "次": "times", "首尾变化": "Change",
};

const EN_EXACT: Record<string, string> = {
  "今日待解冻": "Unlocking today",
  "台账同步": "Ledger sync",
  "前往自选刷新": "Refresh in watchlist",
  "管理台账": "Manage ledger",
  "持仓成本": "Cost basis", "挂牌预计到账": "Est. listing net", "综合折扣": "Overall ratio",
  "可出售 / 持仓": "Ready / Held", "最近解冻": "Next unlock", "返回监控": "Back to watchlist",
  "7 日": "7d", "近 7 日挂牌": "Listing · 7d", "总到账": "Net total", "卖出总价": "Gross sale", "累计卖出总价": "Gross sales",
  "挂牌到手": "List net", "求购到手": "Bid net",
  "按此报价排序和筛选达标饰品": "Rank and filter matches by this price",
  "隐藏低成交量": "Hide low volume", "成交量门槛用于达标和提醒": "Minimum volume applies to matches and alerts",
  "当前批次的已知现金成本": "Known cash cost of selected lots",
  "累计到账": "Net proceeds", "买单不足": "Low depth", "深度未知": "Depth unknown",
  "预计到手": "Unit net", "上次": "Last", "手填": "Manual",
  "自动监控": "Auto-refresh", "刷新周期": "Interval", "下次查询": "Next check",
  "从我的库存导入自选": "Import from inventory", "收起录入": "Close editor",
  "已按": "Based on", "预填，请核对实际成交。": "· Check against the actual sale.",
  "买单数量未知，默认填 1 件。": "Unknown depth. Default quantity is one.",
  "请输入 0 到 10 之间的有效折扣和非负整数成交量。": "Enter a target above 0 up to 10 and a nonnegative whole volume.",
  "全局目标折扣": "Default target", "应用": "Apply", "恢复默认": "Reset to", "目标": "Goal",
  "用于排行、计算器和持仓监控，两个币种共用。": "Used for rankings, calculations and monitoring in both currencies.",
  "可售预计到账": "Ready · est. net", "可售": "Ready", "还差": "Short by", "已达到目标价": "Target reached",
  "达到目标折扣所需的最低挂牌价": "Minimum listing to meet target",
  "按有效挂牌价估算可出售批次的扣费后到账，含成本未知的饰品": "Estimated net for ready units with valid listings, including units with unknown costs",
  "登记出售": "Log sale", "购入批次": "Purchase lot",
  "请填写实际成交价格。": "Enter actual sale prices.", "仅登记，不会在 Steam 下单。": "Record only. No Steam order is placed.",
  "记录成交": "Record sale", "已记录成交": "Sale recorded", "确认成交": "Confirm sale", "成交数量": "Quantity sold",
  "单件实际到账": "Actual unit net", "本地成交时间": "Local sale time",
  "搜索饰品": "Find item", "目标折扣": "Target", "Steam 挂牌": "Steam list",
  "最高求购": "Top bid", "暂无人民币求购": "No CNY bid", "暂无美元求购": "No USD bid", "最低日成交量": "Min. daily sales",
  "CSQAQ 暂无报价": "No CSQAQ bid", "求购已过期": "Bid expired", "Steam 直查": "Steam direct",
  "Steam 直查 ·": "Steam direct ·", "登录会话": "Signed in", "匿名": "Public",
  "CSQAQ 求购已过期或数据无效": "CSQAQ bid expired or invalid",
  "Steam 返回外币。请核对钱包币种，或在设置中启用 CSQAQ 只读报价。": "Steam returned another currency. Check your wallet currency or enable CSQAQ in Settings.",
  "最高求购优先用 Steam 同币种报价。CS2 人民币求购缺失、过期或币种不符时，自动使用已启用的 CSQAQ 只读报价，不换汇。可在「设置」的「行情来源」中配置令牌。": "Steam bids in the selected currency take priority. For CS2 in CNY, missing, stale or foreign bids fall back to CSQAQ if enabled in Settings → Price sources. No currency conversion is applied.",
  "Steam 直查报价有效期为 10 分钟。CSQAQ 报价须在 10 分钟内获取、15 分钟内更新。最低日成交量用于挂牌和求购的折扣提醒。目标价和止损提醒按有效的 Steam 挂牌价判断。": "Steam quotes expire after 10 minutes. CSQAQ quotes must be fetched within 10 minutes and updated within 15 minutes. Minimum volume applies to both ratio alerts. Target and stop-loss alerts use current listings.",
  "更多 ▾": "More ▾", "市场 ↗": "Market ↗",
  "种达标": "qualified", "行情已过期 ·": "Expired ·", "种待刷新": "need refresh",
  "种刷新失败": "failed", "种待核买价": "need cost", "种无有效求购": "without valid bids",
  "折": "/ 10", "件": "units", "仅": "Only",
  "全部库存": "All items",
  "已勾选": "Selected",
  "选中当前可估价项": "Select visible eligible items",
  "全部取消": "Deselect all",
  "挂牌折扣": "Listing",
  "求购折扣": "Bid",
  "日成交": "Daily sales",
  "导入报价": "Import quotes",
  "搜索中文或英文名    /": "Search by name    /",
  "预测价在区间内的位置": "Estimate within range",
  "留出期误差高于持平基线": "Holdout error exceeds the flat baseline",
  "切换至免令牌 Skinport 比价": "Use Skinport without a token",
  "未启用 CSQAQ，当前展示常用饰品。": "CSQAQ is off. Showing common items. ",
  "Steam 挂刀助手": "Steam Arbitrage Helper",
  "扩展直达版 v0.5.2": "Direct Ext v0.5.2",
  "买入报价待刷新，不参与排行": "Buy quote unavailable or expired; excluded from ranking",
  "扩展直达版 v0.6.0": "Direct Ext v0.6.0",
  "行情大厅": "Market Hall",
  "选品与试算": "Find & Calculate",
  "记录与复盘": "Ledger & Review",
  "工具": "Tools",
  "挂刀计算器": "Fee Calculator",
  "持仓与监控": "Holdings & Watchlist", "资产管理": "Portfolio", "已出售与复盘": "Sales & Review",
  "今日解冻": "Due today", "待补行情": "No quotes", "数据备份": "Backups",
  "通用": "General", "当前币种": "Currency", "行情来源": "Price sources", "监控与通知": "Monitoring & alerts",
  "每轮刷新结束后开始计时": "Count from the end of each refresh",
  "每轮刷新结束后开始计时。在持仓页开启自动监控后生效。": "The interval starts after each refresh. Enable auto-refresh in Holdings to start.",
  "最近直查 ·": "Last check ·", "登录 / 切换 Steam": "Sign in / Switch Steam account",
  "令牌异常 · 去设置": "Token error · Settings", "求购查询失败": "Bid request failed",
  "核对狂热武器箱最高求购…": "Checking the top bid for Fever Case…",
  "可用狂热武器箱验证求购币种。": "Use Fever Case to verify the bid currency.",
  "用狂热武器箱验证求购币种": "Check bid currency using Fever Case",
  "Steam 暂无报价": "No Steam quote", "暂无同币种求购，请核对 Steam 钱包币种": "No matching bid. Check your Steam wallet currency.",
  "达标与到价提醒": "Target alerts", "提示音": "Sound", "桌面通知": "Desktop notifications",
  "本次运行有效。开启桌面通知时会发送一条测试提醒。": "Applies for this session. Enabling desktop notifications sends a test alert.",
  "各币种独立统计，不换汇。切换币种会停止监控。": "Currencies are tracked separately. Switching currency stops monitoring.",
  "备份台账 (.json)": "Export ledger (.json)", "导入备份 (.json)": "Import ledger (.json)",
  "自动备份与恢复": "Automatic backups and restore", "历史走势": "Price history", "多平台": "Platforms",
  "Steam 官方": "Steam", "Steam 官方成交": "Steam sales", "近期挂牌风险": "Recent listing risk",
  "已售成本": "Cost of sales", "累计投入": "Cash spent", "实际到账": "Net received", "成交折扣": "Realized ratio",
  "数量": "Qty", "· 已确认": "· Confirmed", "已核实": "Verified", "成交时间范围": "Sale date", "全部时间": "All time", "本月": "This month", "近 30 天": "Last 30 days",
  "平均持仓": "Avg. hold", "天": "days", "可比成交": "Comparable sales", "预期折扣": "Expected ratio",
  "实际折扣": "Actual ratio", "低于预期": "Below estimate", "高于预期": "Above estimate", "符合预期": "As expected",
  "按平台": "By platform", "按饰品": "By item", "购入平台": "Purchase platform",
  "当前范围内暂无符合统计条件的成交。": "No eligible sales in this selection.",
  "按本地成交日期统计，近 30 天含今天。排除钱包买入，持仓时间按件数加权。成交折扣按已知成本合计除以对应到账计算。预期对比仅含有成本和预期卖价的同一批成交，折扣越低越好。": "Local sale dates, including today. Wallet purchases are excluded. Holding time is weighted by units. Ratios use known costs and matching net proceeds. Comparisons require both cost and expected price. Lower is better.",
  "买入单价": "Unit cost", "已购数量": "Units bought", "整批成本": "Total cost", "卖出试算": "Sale estimate",
  "单件到手": "Unit net", "预计总到账": "Est. net total", "达标最低挂牌价": "Min. listing for target",
  "手续费与保本价": "Fees and break-even", "目标余额预算反推": "Wallet budget", "预期折扣（折）": "Target (out of 10)",
  "挂牌预计多到账": "Extra net by listing", "求购预计多到账": "Extra net by selling to bids", "两种方式到账相同": "Same net either way",
  "手填求购按整批成交估算，未核验买单数量。": "Manual bid assumes the full quantity sells. Depth is unverified.",
  "买单不足 ·": "Insufficient bids ·", "· 不估算整批求购到账": "· No full-batch estimate", "请输入有效的正整数数量": "Enter a valid positive whole number",
  "CSQAQ 最高求购价": "CSQAQ bid", "手填最高求购价": "Manual top bid", "记入台账并查看": "Save and view ledger",
  "目标 Steam 余额 (": "Target wallet (", "比直充省下": "Savings",
  "成交单价": "Unit sale",
  "统计说明": "About totals",
  "钱包买入": "Wallet",
  "请按实际成交记录核对，原成交数量保持不变。": "Verify the actual sale. The original quantity is fixed.",
  "旧估价未计入实际到账。请核对成交时间、单价和单件实际到账。": "Estimates are excluded. Check the time, unit price and net per item.",
  "今天没有即将解冻的持仓。": "No more holdings unlock today.",
  "暂无需要补充行情的持仓。": "No holdings need quotes.",
  "全部游戏": "All games", "待核实": "Unverified", "核对成交": "Verify sale",
  "累计投入含未售持仓。成交统计仅计已核实的现金买入记录，成本未知的成交不计入折扣。": "Cash spent includes unsold holdings. Sales totals exclude unverified and wallet purchases. Ratios require a known cost.",
  "暂无成交记录。在持仓详情中选择「已售出到账」即可记录成交。": "No sales yet. Choose Sold in the holding details to record a sale.",
  "全部持仓": "Holdings", "保护期中": "Locked", "可出售": "Ready", "仅关注": "Watch only",
  "已出售": "Sold", "设置": "Settings", "未关联行情的持仓": "Holdings without quotes",
  "刷新持仓行情": "Refresh holdings", "暂无交易记录": "No transactions",
  "排行与提醒规则": "Ranking and alerts", "详情": "Details",
  "自选行情与排行": "Watchlist & Monitor",
  "自选监控": "Watchlist",
  "7 天台账": "7-Day Ledger",
  "7 天台账与复盘": "7-Day Ledger & Review",
  "台账与复盘": "Ledger & Review",
  "持仓与倒计时": "Holdings & Cooldown",
  "Steam 扩展管理": "Steam Extensions",
  "Steam 原生 Chrome 扩展管理": "Steam Native Chrome Extensions",
  "分币种台账": "Currency",
  "界面语言": "Language",
  "各币种独立统计，不换汇": "Per-currency stats, no FX conversion",
  "监控中": "Live",
  "重试": "Retry",
  "清除提醒": "Clear Alerts",
  "保存中…": "Saving...",
  "加载本地数据中...": "Loading local data...",
  "刷新": "Refresh",
  "查询": "Query",
  "操作": "Action",
  "操作说明": "Guide",
  "全部": "All",
  "全选": "Select All",
  "清空": "Clear",
  "取消": "Cancel",
  "保存": "Save",
  "保存记录": "Save Record",
  "保存自选": "Save Watchlist",
  "删除": "Delete",
  "执行": "Run",
  "打开": "Open",
  "复制路径": "Copy Path",
  "打开目录": "Open Folder",
  "定位目录": "Locate Folder",
  "打开扩展缓存目录": "Open Extensions Folder",
  "按需展开": "Expand",
  "重新连接 / 重启 Steam": "Reconnect / Restart Steam",
  "重启 Steam 开启直达模式": "Restart Steam (Direct Mode)",
  "正在重启并连接 Steam...": "Restarting & connecting to Steam...",
  "打开 chrome://extensions/": "Open chrome://extensions/",
  "Chrome 应用商店": "Chrome Web Store",
  "Steam 社区市场": "Steam Market",
  "CSQAQ 行情": "CSQAQ Market",
  "在 Steam 中打开": "Open in Steam",
  "挂刀精选": "Arbitrage Picks",
  "单独打开安装页": "Open Store Page",
  "① 生成并复制路径": "1. Generate & Copy Path",
  "② 打开扩展页加载": "2. Open Extensions Page",
  "目标折扣(%)": "Target Ratio (%)",
  "装完后点此刷新列表": "Refresh after install",
  "已解压加载": "Unpacked",
  "商店安装": "Web Store",
  "离线 .crx / .zip 扩展一键解包托管": "Offline .crx / .zip Unpacker",
  "解包并复制路径": "Unpack & Copy Path",
  "CEF 调试端口临时脚本执行 (127.0.0.1:8080)": "CEF Debug JS Evaluator (127.0.0.1:8080)",
  "未检测到调试目标": "No CEF targets detected",
  "高级工具：离线 .crx / .zip 解包 & CEF 调试脚本执行": "Advanced: Offline .crx/.zip Unpacker & CEF Script Runner",
  "挂刀与玩家常用 Chrome 扩展（勾选后一键批量打开 Steam 安装页）": "Popular Steam & Arbitrage Chrome Extensions (Check & Batch Open)",
  "零框架、零额外体积：直接拉起 Steam 内置 Chromium 浏览器管理与安装原生 Chrome 扩展": "Zero frameworks, zero bloat: launch Steam's built-in Chromium to install & manage native Chrome extensions",
  "自研内置轻量扩展：Steam 挂刀市场助手（Manifest V3, <10KB）": "Built-in Lightweight Extension: Steam Arbitrage Helper (Manifest V3, <10KB)",
  "加载进 Steam 后，逛 Steam 社区市场商品页自动悬浮展示精确阶梯扣税实得价、买卖价差与建议最高买入价，重启 Steam 永久生效。": "Once loaded in Steam, automatically displays exact Steam fee net payout, spread, and max buy price on market listing pages.",
  "精确挂刀计算器与预算规划": "Steam Arbitrage Calculator & Budget Planner",
  "严格还原 Steam 官方阶梯手续费（5% Steam 费 + 10% 游戏费，分别取整最低 0.01）": "Exact Steam stepped fee math (5% Steam + 10% publisher fee, floored per cent, min 0.01)",
  "拉取 Steam 实时价": "Fetch Live Steam Price",
  "价格参数输入": "Price Inputs",
  "第三方购入平台": "3rd-Party Platform",
  "游戏发行商税率": "Publisher Fee Rate",
  "一键记入 7 天台账": "Add to 7-Day Ledger",
  "寄售挂刀比例（挂单慢卖）": "Sell-Order Ratio (List & Wait)",
  "求购挂刀比例（秒卖保底）": "Buy-Order Ratio (Instant Sell)",
  "扣税实得 Steam 余额": "Net Steam Wallet Received",
  "秒卖实得 Steam 余额": "Instant-Sell Net Received",
  "Steam 5% + 游戏费": "Steam 5% + Publisher Fee",
  "保本最低挂单价": "Break-Even List Price",
  "买卖价差 (Spread)：": "Bid-Ask Spread: ",
  "目标折扣线：": "Target Ratio: ",
  "目标余额预算反推（买游戏前规划）": "Target Wallet Budget Planner",
  "预期挂刀折扣 (%)": "Expected Ratio (%)",
  "预计需投入现金": "Estimated Cash Needed",
  "7 天保护期台账与解冻倒计时": "7-Day Cooldown Ledger & Countdown",
  "记一笔挂刀": "Add Entry",
  "导出 .ics 解冻提醒": "Export .ics Calendar",
  "备份": "Backup",
  "导入": "Import",
  "保护期锁定中": "Locked (Cooldown)",
  "已解锁待上架": "Unlocked (Ready)",
  "已上架出售中": "Listed",
  "已售出到账": "Sold",
  "已解冻 · 可立即上架": "Unlocked · Ready to List",
  "饰品名称": "Item Name",
  "买入价": "Buy Price",
  "市场寄售价": "Market List Price",
  "最高求购价": "Top Buy Order",
  "24 小时成交量（件）": "24h Volume",
  "TF2 钥匙无锁基准比例": "TF2 Key Benchmark Ratio",
  "近 7~30 天历史价格样本（逗号或空格分隔）": "Recent 7-30d Price Samples (comma or space separated)",
  "平稳样本": "Stable Sample",
  "高波动/高位样本": "Volatile Sample",
  "综合稳定性结论": "Stability Verdict",
  "波动率 (CV)": "Volatility (CV)",
  "当前价位分位": "Price Percentile",
  "当前价格区间位置": "Price Percentile",
  "买卖价差": "Spread",
  "流动性": "Liquidity",
  "极佳": "High",
  "一般": "Medium",
  "偏低": "Low",
  "锁定中": "Locked",
  "可上架": "Ready",
  "刷新全部 12 件": "Refresh All 12",
  "加自选": "Watch",
  "已在自选": "Watched",
  "名称": "Item",
  "比例": "Ratio",
  "成交量": "Volume",
  "状态": "Status",
  "刷新全部": "Refresh All",
  "添加 / 批量改价": "Add / Bulk Edit",
  "从台账添加持仓": "Import from Ledger",
  "立即开始监控": "Start Monitor",
  "停止监控": "Stop Monitor",
  "仅看达标": "Qualified Only",
  "走势": "Trend",
  "改价": "Edit Cost",
  "移出": "Remove",
  "待刷新": "Pending",
  "输入任意网址（如 chrome://... 或商店/扩展链接）直接在 Steam 内置 Chromium 打开": "Enter any URL (e.g. chrome://... or store link) to open in Steam Chromium",
  "粘贴本地 .crx 或 .zip 完整路径": "Paste full path to local .crx or .zip",
  "粘贴 Steam 市场链接，或输入英文全称（如 AK-47 | Redline (Field-Tested)）": "Paste Steam Market URL or English market_hash_name",
  "史低/在线人数": "Historical Low",
  "商店增强": "Store Enhancer",
  "CS2 磨损/模板": "CS2 Float/Seed",
  "批量上架/估价": "Bulk Sell",
  "万能脚本引擎": "Userscripts",
  "SteamPY 比价": "SteamPY Prices",
  "开源库存/防骗": "Open-Source Inv",
  "海外市场比价": "Market Compare",
  "PY查价助手": "SteamPY Price Helper",
  "CS2 Trader (开源)": "CS2 Trader (OSS)",
  "BetterFloat (开源)": "BetterFloat (OSS)",
  "挂刀排行": "Arbitrage Ranking",
  "常用与手录": "Presets & Manual",
  "核验前 5 件": "Verify Top 5",
  "核价": "Verify",
  "试算": "Calc",
  "手填试算": "Manual Calc",
  "带报价去试算": "Calc with Quote",
  "刷新此饰品": "Refresh Item",
  "查询中…": "Querying...",
  "生成第 7 天预测": "Generate Day-7 Forecast",
  "Steam 近期成交": "Recent Steam Sales",
  "源时间未知": "Source time unknown",
  "待核验": "Unverified",
  "CSQAQ 只读报价": "CSQAQ Read-Only Quotes",
  "CSQAQ 设置": "CSQAQ settings", "去设置": "Open settings", "关闭设置": "Close settings",
  "未授权 · 去设置": "Unauthorized · Settings",
  "未配置": "Not configured", "已记住令牌": "Token saved", "仅本次启用": "This session only",
  "API 令牌": "API token", "获取令牌 / 绑定 IP": "Get token / Link IP", "接入指南": "Setup guide",
  "读取中…": "Loading…", "读取失败": "Could not load",
  "保存并启用": "Save and enable", "更新令牌": "Update token",
  "粘贴 CSQAQ API 令牌": "Paste your CSQAQ API token",
  "填写新令牌以替换当前令牌": "Enter a new token to replace the current one",
  "请输入 CSQAQ API 令牌": "Enter your CSQAQ API token",
  "已清除令牌。": "Token cleared.", "令牌已更新，刷新报价时会验证权限。": "Token updated. Refresh quotes to check access.",
  "报价刷新中，请稍后保存。": "Wait for quotes to refresh before saving.",
  "登录 CSQAQ 后，点击头像查看 ApiToken，并将本机公网 IP 加入白名单。": "Sign in to CSQAQ and click your avatar to view your API token. Add your public IP to the allowlist.",
  "在设置中启用 CSQAQ 后可查看历史。本地采样仍可在饰品详情查看。": "Enable CSQAQ in Settings to view history. Local samples are available in item details.",
  "在此电脑记住令牌": "Remember Token on This PC",
  "清除令牌": "Clear Token",
  "查看填表示例": "Show Form Example",
  "从 Steam 导入": "Import from Steam",
  "当前公开库存": "Public Inventory",
  "市场购买记录": "Market History",
  "打开 Steam 扩展页": "Open Steam Extensions",
  "检查并开启直达模式": "Check & Enable Direct Mode",
  "更新 Steam 插件清单": "Update Steam Store List",
  "关闭大图": "Close Image",
  "关闭": "Close",
  "行情详情": "Market Details",
};

const EN_PATTERNS: [RegExp, (...args: string[]) => string][] = [
  [/^每 (\d+) 分钟$/, (_m, n) => "Every " + n + " min"],
  [/^验证 (CNY|USD) 求购$/, (_m, c) => "Check " + c + " bids"],
  [/^(\d+) 秒后重试$/, (_m, n) => "Retry in " + n + "s"],
  [/^约 (\d+) 天后$/, (_m, d) => "~" + d + "d"],
  [/^(\d+) 小时后$/, (_m, h) => h + "h"],
  [/^(\d+) 分钟后$/, (_m, m) => m + "m"],
  [/^(\d+\.\d+) 折$/, (_m, ratio) => ratio + " / 10"],
  [/^· (\d+\.\d+) 折$/, (_m, ratio) => "· " + ratio + " / 10"],
  [/^仅 (\d+) 件$/, (_m, n) => n + " units only"],
  [/^· (\d+) 件$/, (_m, n) => "· " + n + " units"],
  [/^刷新当前 (\d+) 件$/, (_m, n) => `Refresh (${n})`],
  [/^一键安装已选 \((\d+)\)$/, (_m, n) => `Batch Install (${n})`],
  [/^Steam 内置浏览器已安装扩展（(\d+)）$/, (_m, n) => `Installed Steam Chrome Extensions (${n})`],
  [/^Steam 内置浏览器直达已就绪（当前在线 (\d+) 个页面）$/, (_m, n) => `Steam Chromium Direct Ready (${n} active pages)`],
  [/^已装 Chrome 扩展：(\d+) 个$/, (_m, n) => `Installed Extensions: ${n}`],
  [/^剩余 (\d+)天 (\d+)小时 (\d+)分$/, (_m, d, h, m) => `${d}d ${h}h ${m}m left`],
  [/^还有 (\d+) 天$/, (_m, d) => `In ${d} days`],
  [/^下跌 (\d+)%$/, (_m, p) => `Drop ${p}%`],
  [/^参考开促日期：约 (\d+) 月 (\d+) 日$/, (_m, m, d) => `Est. start: ${m}/${d}`],
  [/^共 (\d+) 笔挂刀记录$/, (_m, n) => `${n} records total`],
  [/^第三方平台买入价 \((CNY|USD)\)$/, (_m, c) => `3rd-Party Buy Price (${c})`],
  [/^Steam 最低寄售价 \((CNY|USD)\)$/, (_m, c) => `Steam Lowest List Price (${c})`],
  [/^Steam 最高求购价 \((CNY|USD)\)$/, (_m, c) => `Steam Top Buy Order (${c})`],
  [/^目标 Steam 余额 \((CNY|USD)\)$/, (_m, c) => `Target Steam Wallet (${c})`],
  [/^购入单价 \((CNY|USD)\)$/, (_m, c) => `Buy Unit Price (${c})`],
  [/^已有 (\d+) 个扩展$/, (_m, n) => `${n} extensions`],
  [/^正在批量打开\.\.\.$/, () => "Opening tabs..."],
  [/^Steam 直达模式尚未连接（首次使用点右侧按钮开启即可）$/, () => "Steam Direct Mode offline (click button on right to enable)"],
];

export function translateText(raw: string, locale: Locale): string {
  if (!raw || locale === "zh-CN") return raw;
  const trimmed = raw.trim();
  if (!trimmed || !/[\u4e00-\u9fff]/.test(trimmed)) return raw;

  const leading = raw.slice(0, raw.indexOf(trimmed));
  const trailing = raw.slice(raw.indexOf(trimmed) + trimmed.length);

  if (locale === "zh-TW") {
    let out = trimmed;
    for (const [s, t] of ZH_TW_PHRASES) {
      if (out.includes(s)) out = out.split(s).join(t);
    }
    let converted = "";
    for (const ch of out) {
      converted += S2T_CHAR_MAP.get(ch) ?? ch;
    }
    return leading + converted + trailing;
  }

  // English
  if (Object.prototype.hasOwnProperty.call(MARKET_LABELS, trimmed)) return leading + MARKET_LABELS[trimmed] + trailing;
  if (EN_EXACT[trimmed]) {
    return leading + EN_EXACT[trimmed] + trailing;
  }
  for (const [re, replacer] of EN_PATTERNS) {
    const match = trimmed.match(re);
    if (match) {
      return leading + replacer(...match) + trailing;
    }
  }
  // Partial phrase replacement fallback for compound strings
  let out = trimmed;
  let changed = false;
  const sortedKeys = Object.keys(EN_EXACT).sort((a, b) => b.length - a.length);
  for (const k of sortedKeys) {
    if (k.length >= 2 && out.includes(k)) {
      out = out.split(k).join(EN_EXACT[k]);
      changed = true;
    }
  }
  return changed ? leading + out + trailing : raw;
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (zhText: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: "zh-CN",
  setLocale: () => {},
  t: (s) => s,
});

interface TrackedValue {
  original: string;
  lastApplied: string;
}

const originalTextMap = new WeakMap<Text, TrackedValue>();
const originalAttrMap = new WeakMap<
  Element,
  { placeholder?: TrackedValue; title?: TrackedValue }
>();

function applyDomTranslation(root: HTMLElement, locale: Locale) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  while (node) {
    const parentTag = node.parentElement?.tagName;
    if (parentTag !== "SCRIPT" && parentTag !== "STYLE" && parentTag !== "CODE") {
      const current = node.nodeValue ?? "";
      let tracked = originalTextMap.get(node);
      if (!tracked || current !== tracked.lastApplied) {
        tracked = { original: current, lastApplied: current };
        originalTextMap.set(node, tracked);
      }
      const next = translateText(tracked.original, locale);
      tracked.lastApplied = next;
      if (node.nodeValue !== next) {
        node.nodeValue = next;
      }
    }
    node = walker.nextNode() as Text | null;
  }

  root.querySelectorAll<HTMLElement>("[placeholder],[title]").forEach((el) => {
    let saved = originalAttrMap.get(el);
    if (!saved) {
      saved = {};
      originalAttrMap.set(el, saved);
    }
    const curP = el.getAttribute("placeholder");
    if (curP !== null) {
      if (!saved.placeholder || curP !== saved.placeholder.lastApplied) {
        saved.placeholder = { original: curP, lastApplied: curP };
      }
      const nextP = translateText(saved.placeholder.original, locale);
      saved.placeholder.lastApplied = nextP;
      if (curP !== nextP) {
        el.setAttribute("placeholder", nextP);
      }
    }
    const curT = el.getAttribute("title");
    if (curT !== null) {
      if (!saved.title || curT !== saved.title.lastApplied) {
        saved.title = { original: curT, lastApplied: curT };
      }
      const nextT = translateText(saved.title.original, locale);
      saved.title.lastApplied = nextT;
      if (curT !== nextT) {
        el.setAttribute("title", nextT);
      }
    }
  });
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<Locale>(() => {
    try {
      const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
      if (saved === "zh-CN" || saved === "zh-TW" || saved === "en") return saved;
    } catch {
      // ignore
    }
    return "zh-CN";
  });

  const setLocale = (next: Locale) => {
    setLocaleState(next);
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title =
      locale === "en"
        ? "Steam Arbitrage Helper"
        : locale === "zh-TW"
        ? "Steam 掛刀助手"
        : "Steam 挂刀助手";

    const root = document.getElementById("root");
    if (!root) return;

    let applying = false;
    const runPass = () => {
      if (applying) return;
      applying = true;
      try {
        applyDomTranslation(root, locale);
      } finally {
        applying = false;
      }
    };

    runPass();

    if (locale === "zh-CN") return;

    const observer = new MutationObserver(() => {
      if (!applying) runPass();
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => observer.disconnect();
  }, [locale]);

  const t = (zhText: string) => translateText(zhText, locale);

  return (
    <I18nContext.Provider value={{ locale, setLocale, t }}>{children}</I18nContext.Provider>
  );
};

export function useI18n() {
  return useContext(I18nContext);
}
