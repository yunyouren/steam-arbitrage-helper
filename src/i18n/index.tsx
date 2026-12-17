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
  ["自选行情与排行", "自選行情與排行"],
  ["7 天台账", "7 天帳本"],
  ["风险与压力测试", "風險與壓力測試"],
  ["Steam 扩展管理", "Steam 擴充管理"],
  ["Steam 原生 Chrome 扩展管理", "Steam 原生 Chrome 擴充管理"],
  ["复盘与大促", "複盤與大促"],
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
const EN_EXACT: Record<string, string> = {
  "Steam 挂刀助手": "Steam Arbitrage Helper",
  "扩展直达版 v0.5.2": "Direct Ext v0.5.2",
  "买入报价待刷新，不参与排行": "Buy quote unavailable or expired; excluded from ranking",
  "扩展直达版 v0.6.0": "Direct Ext v0.6.0",
  "行情大厅": "Market Hall",
  "选品与试算": "Find & Calculate",
  "记录与复盘": "Ledger & Review",
  "工具": "Tools",
  "挂刀计算器": "Fee Calculator",
  "自选行情与排行": "Watchlist & Monitor",
  "自选监控": "Watchlist",
  "7 天台账": "7-Day Ledger",
  "7 天台账与复盘": "7-Day Ledger & Review",
  "台账与复盘": "Ledger & Review",
  "持仓与倒计时": "Holdings & Cooldown",
  "手动 7 天跌价压力测试（离线参考）": "Manual 7-Day Drop Stress Test (Offline)",
  "风险与压力测试": "Risk & Stress Test",
  "Steam 扩展管理": "Steam Extensions",
  "Steam 原生 Chrome 扩展管理": "Steam Native Chrome Extensions",
  "复盘与大促": "Review & Sales",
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
  "Steam 内置浏览器快捷直达：": "Quick Launch in Steam Chromium:",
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
  "7 天等待期风险评估与跌价压力测试": "7-Day Volatility Risk & Stress Test",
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
  "7 天后情景": "7-Day Scenario",
  "预计 Steam 卖价": "Est. Steam Price",
  "扣税实得": "Net Received",
  "最终挂刀比例": "Final Ratio",
  "是否仍优于无锁方案": "Beats TF2 Key?",
  "价格持平 (0%)": "Unchanged (0%)",
  "✓ 依然更划算": "✓ Still Better",
  "✗ 不如直接用 TF2 钥匙": "✗ Worse than TF2 Key",
  "个人挂刀复盘与 Steam 大促窗口日历": "Performance Review & Steam Sale Calendar",
  "累计投入本金": "Total Cash Spent",
  "预计/实得 Steam 余额": "Est. / Realized Wallet",
  "历史综合真实折扣": "Realized Overall Ratio",
  "当前持仓状态": "Current Holdings",
  "锁定中": "Locked",
  "可上架": "Ready",
  "按游戏品类复盘对比": "Breakdown by Game",
  "Steam 四季大促倒计时（CS2 7 天窗口预警）": "Steam Seasonal Sales (CS2 7-Day Window)",
  "大促进行中": "Sale Active",
  "CS2 7 天窗口充足": "CS2 7-Day Window Safe",
  "不足 8 天，建议改用 TF2 钥匙": "< 8 Days Left · Use TF2 Keys",
  "Steam 春季特卖": "Steam Spring Sale",
  "Steam 夏季特卖": "Steam Summer Sale",
  "Steam 秋季特卖": "Steam Autumn Sale",
  "Steam 冬季特卖": "Steam Winter Sale",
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
  "CDKey / 代购比价": "CDKey / Prices",
  "划词弹窗翻译": "PopUp Translate",
  "开源库存/防骗": "Open-Source Inv",
  "海外市场比价": "Market Compare",
  "MV3 广告拦截": "MV3 AdBlock",
  "PopUp 翻译": "PopUp Translate",
  "SteamPY / PY查价助手": "SteamPY Price Helper",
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
  "打开单品历史图": "Open Price History",
  "生成第 7 天预测": "Generate Day-7 Forecast",
  "分析近 30 天风险": "Analyze 30d Risk",
  "Steam 近期成交": "Recent Steam Sales",
  "手动情景试算（非预测）": "Manual Scenario (Non-Forecast)",
  "源时间未知": "Source time unknown",
  "待核验": "Unverified",
  "CSQAQ 只读报价": "CSQAQ Read-Only Quotes",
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
