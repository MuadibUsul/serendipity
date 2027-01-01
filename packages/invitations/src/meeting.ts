import type { DateState, Party } from "@serendipity/domain";

import type { SafeVenueCategory } from "./record.js";

// Only identifiers from this closed vocabulary cross the boundary from rehearsal to card.
// Nothing a person wrote, including free-text interest tags, ever becomes display text.
export const SPY_DOMAINS = [
  "cinema",
  "reading",
  "scifi_tech",
  "music",
  "art",
  "philosophy",
  "coffee",
  "hiking",
  "travel",
  "cooking",
  "history_space",
  "classic",
] as const;

export type SpyDomain = (typeof SPY_DOMAINS)[number];

export function isSpyDomain(value: unknown): value is SpyDomain {
  return typeof value === "string" && (SPY_DOMAINS as readonly string[]).includes(value);
}

export interface SpyExchange {
  readonly call: readonly [string, string];
  readonly reply: readonly [string, string];
  readonly nod: readonly [string, string];
}

export const SPY_CANON: Readonly<Record<SpyDomain, readonly SpyExchange[]>> = {
  cinema: [
    {
      call: ["Excuse me—does this line stop in Vienna?", "请问，这趟车会在维也纳靠站吗？"],
      reply: ["Only if we walk until sunrise.", "只要我们一直散步到日出。"],
      nod: ["Before Sunrise", "爱在黎明破晓前"],
    },
    {
      call: ["Is Rick's corner table free this afternoon?", "请问瑞克那张角落的桌子今天空着吗？"],
      reply: ["We always have Paris on standby.", "巴黎永远为我们留着位置。"],
      nod: ["Casablanca · 1942", "卡萨布兰卡"],
    },
    {
      call: [
        "Did the Vespa tour leave from Spanish Steps?",
        "请问韦斯帕车队是从西班牙阶梯出发吗？",
      ],
      reply: ["Rome is best explored off schedule.", "逛罗马本来就不该按时刻表走。"],
      nod: ["Roman Holiday", "罗马假日"],
    },
    {
      call: ["Are they screening the midnight cut in Paris?", "今晚放的是巴黎午夜剪辑版吗？"],
      reply: ["Golden ages look brighter in rain.", "黄金年代在雨夜里总是更迷人。"],
      nod: ["Midnight in Paris", "午夜巴黎"],
    },
    {
      call: [
        "Excuse me—is this the Grand Budapest lobby?",
        "打扰一下，这里是布达佩斯大饭店大堂吗？",
      ],
      reply: ["Mendl's boxes just arrived warm.", "孟德尔家的点心盒刚热腾腾送到。"],
      nod: ["Grand Budapest Hotel", "布达佩斯大饭店"],
    },
    {
      call: ["Do they still play jazz at Seb's tonight?", "今晚塞巴斯蒂安的店里还有爵士演出吗？"],
      reply: ["Every city of stars needs piano.", "每座星光之城都少不了一架钢琴。"],
      nod: ["La La Land", "爱乐之城"],
    },
    {
      call: ["Is the Montauk train running on time today?", "今天去蒙托克的那班火车准点吗？"],
      reply: ["Meet me where winter waves break.", "在冬日海浪拍岸的地方见就好。"],
      nod: ["Eternal Sunshine", "暖暖内含光"],
    },
    {
      call: ["Did someone leave a tin box behind counter?", "柜台后面是不是有人落下一只铁皮盒？"],
      reply: ["Small treasures wait in Montmartre.", "小宝藏总在蒙马特静静等主人。"],
      nod: ["Amélie · Montmartre", "天使爱美丽"],
    },
    {
      call: ["Is the upstairs projection booth open to guests?", "楼上的放映室今天对客人开放吗？"],
      reply: ["Every reel keeps its best frames.", "每一卷胶片都藏着最动人的画面。"],
      nod: ["Cinema Paradiso", "天堂电影院"],
    },
    {
      call: [
        "Excuse me—is the Tokyo lounge view clear tonight?",
        "打扰一下，今晚东京酒廊的夜景清楚吗？",
      ],
      reply: ["Jet lag makes the skyline quieter.", "时差反而让整片天际线安静下来。"],
      nod: ["Lost in Translation", "迷失东京"],
    },
  ],
  reading: [
    {
      call: ["Can you see the green light from here?", "从这个角度能看见对岸的绿光吗？"],
      reply: ["Clear across the bay tonight.", "今晚隔着海湾看得清清楚楚。"],
      nod: ["F. Scott Fitzgerald", "了不起的盖茨比"],
    },
    {
      call: [
        "Excuse me—did anyone sketch a small sheep here?",
        "请问刚才有人在这儿画过一只小绵羊吗？",
      ],
      reply: ["The best ones live inside boxes.", "最乖的那只就住在小木盒里。"],
      nod: ["The Little Prince", "小王子"],
    },
    {
      call: [
        "Are the Dublin maps shelved near Poetry today?",
        "都柏林的老地图今天摆在诗歌区旁边吗？",
      ],
      reply: ["June sixteenth takes all day.", "六月十六日值得用一整天慢慢走。"],
      nod: ["James Joyce · Ulysses", "尤利西斯"],
    },
    {
      call: [
        "Is there an infinite library upstairs as well?",
        "请问楼上是不是也藏着一座无限图书馆？",
      ],
      reply: ["Every hexagon holds another catalog.", "每一间六角书室都有另一份目录。"],
      nod: ["Jorge Luis Borges", "博尔赫斯 · 巴别图书馆"],
    },
    {
      call: [
        "Do they serve madeleines with the afternoon tea?",
        "这里的下午茶会配玛德琳小蛋糕吗？",
      ],
      reply: ["One crumb brings the whole summer.", "一口茶香就能唤醒整个夏天。"],
      nod: ["Marcel Proust", "追忆似水年华"],
    },
    {
      call: ["Is the Winter's Night edition still in print?", "那本冬夜旅人的版本现在还有印吗？"],
      reply: ["Chapter one always starts right here.", "第一章永远刚好从此刻翻开。"],
      nod: ["Italo Calvino", "如果在冬夜，一个旅人"],
    },
    {
      call: ["Did Clarissa buy the flowers down this street?", "克拉丽莎是在这条街上买的花吗？"],
      reply: ["Morning bells carry across Westminster.", "清晨的钟声正穿过整片街区。"],
      nod: ["Virginia Woolf", "达洛维夫人"],
    },
    {
      call: ["Are the lighthouse charts kept by the window?", "去灯塔的海图是不是收在靠窗书架？"],
      reply: ["Calm water arrives after the squall.", "风浪过后总会迎来平静的水面。"],
      nod: ["To the Lighthouse", "到灯塔去"],
    },
    {
      call: ["Is the Macondo chronicle filed under History?", "马孔多的编年史是归在历史类吗？"],
      reply: ["Yellow butterflies mark the right page.", "黄蝴蝶停着的那一页就是。"],
      nod: ["Gabriel García Márquez", "百年孤独"],
    },
    {
      call: [
        "Excuse me—is this the Charing Cross bookshop list?",
        "打扰一下，这是查令十字街的书单吗？",
      ],
      reply: ["Old letters travel farther than ships.", "旧书信总比远洋轮船走得更远。"],
      nod: ["84, Charing Cross Road", "查令十字街84号"],
    },
  ],
  scifi_tech: [
    {
      call: ["Excuse me—is this table forty-two?", "打扰一下，请问这张是四十二号桌吗？"],
      reply: ["Always. Don't panic.", "一直是，千万别慌。"],
      nod: ["Hitchhiker's Guide", "银河系漫游指南"],
    },
    {
      call: ["Do they serve spice coffee on this terrace?", "请问这片露台供应香料风味咖啡吗？"],
      reply: ["Best enjoyed before the desert noon.", "最好在沙漠正午之前细细品尝。"],
      nod: ["Frank Herbert · Dune", "沙丘 · 弗兰克·赫伯特"],
    },
    {
      call: ["Is the origami unicorn display near the door?", "门口摆着的那只是折纸独角兽吗？"],
      reply: ["Rain makes the neon look gentler.", "雨夜总能让霓虹灯变得柔和些。"],
      nod: ["Philip K. Dick", "银翼杀手 · 菲利普·迪克"],
    },
    {
      call: [
        "Did the analytical engine punch cards arrive today?",
        "分析机的穿孔卡片今天送到书店了吗？",
      ],
      reply: ["Poetical science runs right on time.", "诗意的科学向来分秒不差。"],
      nod: ["Ada Lovelace · 1843", "艾达·洛夫莱斯"],
    },
    {
      call: [
        "Is the Terminus encyclopedia shelf on level two?",
        "端点星百科全书是放在二层书架吗？",
      ],
      reply: ["Hari Seldon reserved the quiet alcove.", "谢顿早已订好了安静的角落。"],
      nod: ["Isaac Asimov", "基地 · 阿西莫夫"],
    },
    {
      call: [
        "Does the ansible connection reach this reading room?",
        "这间阅览室能连上超光速通讯器吗？",
      ],
      reply: ["Words travel faster than starships.", "好对话从来比星舰飞得更快。"],
      nod: ["Ursula K. Le Guin", "厄休拉·勒古恩"],
    },
    {
      call: [
        "Is the imitation game puzzle in today's paper?",
        "今天的报纸副刊上有模仿游戏谜题吗？",
      ],
      reply: ["We can solve it over espresso.", "正好配一杯浓缩咖啡慢慢解。"],
      nod: ["Alan Turing · 1950", "阿兰·图灵"],
    },
    {
      call: ["Are the heptapod calligraphy prints in the back?", "七肢桶的书法画册是摆在后排吗？"],
      reply: ["Time reads the same both ways.", "时间顺着读倒着读都是同一首诗。"],
      nod: ["Ted Chiang · Arrival", "你一生的故事"],
    },
    {
      call: [
        "Is the Homebrew club meeting at this counter?",
        "自制计算机俱乐部今天在这张吧台聚会吗？",
      ],
      reply: ["Schematics always look better on napkins.", "最好的电路图都画在咖啡餐巾纸上。"],
      nod: ["Silicon Valley · 1975", "硅谷车库年代"],
    },
    {
      call: [
        "Did Voyager send another postcard past Pluto today?",
        "旅行者号飞过冥王星后又寄明信片了吗？",
      ],
      reply: ["Golden records never go out of tune.", "那张金唱片永远不会走音。"],
      nod: ["Voyager Golden Record", "旅行者金唱片"],
    },
  ],
  music: [
    {
      call: ["Are they playing Ellington or Coltrane today?", "店里今天放的是艾灵顿还是科特兰？"],
      reply: ["South of the border, west of sun.", "国境以南，太阳以西。"],
      nod: ["Ellington & Murakami", "艾灵顿公爵与村上春树"],
    },
    {
      call: ["Is this the Köln concert vinyl on repeat?", "音响里循环的是科隆音乐会黑胶吗？"],
      reply: ["Even an upright piano sings tonight.", "哪怕旧钢琴今天也能弹出好音色。"],
      nod: ["Keith Jarrett · 1975", "科隆音乐会"],
    },
    {
      call: ["Did they tune the cello before afternoon tea?", "下午茶开场前大提琴已经调好音了吗？"],
      reply: ["Six suites fit a quiet hour.", "六首组曲刚好装下一小时宁静。"],
      nod: ["Bach · Cello Suites", "巴赫无伴奏大提琴"],
    },
    {
      call: ["Is the Blue Note sleeve display for sale?", "墙上那套蓝调之音黑胶封套出售吗？"],
      reply: ["Kind of Blue stays off the market.", "最经典的那张可舍不得卖。"],
      nod: ["Miles Davis · 1959", "迈尔斯·戴维斯"],
    },
    {
      call: [
        "Are the Goldberg variations queued after this track?",
        "下一首排的是哥德堡变奏曲吗？",
      ],
      reply: ["Aria first, then thirty quiet turns.", "先听咏叹调，再走三十段变奏。"],
      nod: ["Glenn Gould · Bach", "古尔德 · 哥德堡变奏"],
    },
    {
      call: [
        "Does the acoustic corner carry bossa nova records?",
        "原声黑胶角那边有波萨诺瓦唱片吗？",
      ],
      reply: ["Ipanema breezes reach every café.", "伊帕内玛的海风能吹进每家咖啡馆。"],
      nod: ["Getz & Gilberto", "波萨诺瓦黄金年代"],
    },
    {
      call: ["Is Clair de Lune on the evening playlist?", "傍晚的歌单里有月光这首曲子吗？"],
      reply: ["Debussy pairs well with twilight.", "德彪西最适合暮色刚落的时候。"],
      nod: ["Claude Debussy", "德彪西 · 月光"],
    },
    {
      call: [
        "Did the Village Vanguard poster come from Greenwich?",
        "那张先锋村俱乐部海报是从格林威治淘的吗？",
      ],
      reply: ["Sunday matinees had the warmest sound.", "周日下午场的音色向来最温暖。"],
      nod: ["Bill Evans Trio", "比尔·埃文斯三重奏"],
    },
    {
      call: [
        "Are the Abbey Road mono pressings behind glass?",
        "阿比路单声道首版黑胶锁在玻璃柜里吗？",
      ],
      reply: ["Here comes the sun right outside.", "窗外的阳光刚刚好照进来。"],
      nod: ["Abbey Road · 1969", "阿比路录音室"],
    },
    {
      call: ["Is Nocturne in E-flat playing from the mezzanine?", "阁楼上传来的是降E大调夜曲吗？"],
      reply: ["Chopin wrote it for quiet tables.", "肖邦本就是为安静角落写的。"],
      nod: ["Frédéric Chopin", "肖邦夜曲"],
    },
  ],
  art: [
    {
      call: ["Is the courtyard gallery still open this hour?", "请问庭院画廊这个钟点还开着吗？"],
      reply: ["Late sunlight hits the west wall.", "傍晚的光线正好落在西墙上。"],
      nod: ["Edward Hopper", "爱德华·霍珀"],
    },
    {
      call: ["Do the water lily prints face the garden?", "睡莲那组版画是朝向花园挂的吗？"],
      reply: ["Giverny looks best in soft shade.", "吉维尼的光影在树荫下最耐看。"],
      nod: ["Claude Monet · Giverny", "莫奈 · 吉维尼花园"],
    },
    {
      call: ["Is the pearl earring monograph by the counter?", "戴珍珠耳环少女的画册在吧台边吗？"],
      reply: ["Delft blue catches every bit of light.", "代尔夫特蓝总能接住每一缕微光。"],
      nod: ["Johannes Vermeer", "维米尔 · 代尔夫特"],
    },
    {
      call: [
        "Are the Arles sketchbook reproductions back in stock?",
        "阿尔勒速写本的复刻版补到货了吗？",
      ],
      reply: ["Starry nights need bright yellow paint.", "星空总少不了那抹明亮的暖黄。"],
      nod: ["Vincent van Gogh", "梵高 · 阿尔勒"],
    },
    {
      call: [
        "Did the Bauhaus typography catalog arrive from Dessau?",
        "包豪斯字体设计图录从德绍寄到了吗？",
      ],
      reply: ["Clean lines make room for conversation.", "利落的线条最能给对话留白。"],
      nod: ["Bauhaus · Dessau", "包豪斯设计学派"],
    },
    {
      call: [
        "Is the Kanagawa wave woodblock in room three?",
        "神奈川冲浪里的木刻版画在三号展厅吗？",
      ],
      reply: ["Mount Fuji sits calm behind spray.", "浪花背后总有安稳的远山。"],
      nod: ["Katsushika Hokusai", "葛饰北斋"],
    },
    {
      call: [
        "Are the Calder mobiles balanced above the atrium?",
        "考尔德的动态雕塑就悬在中庭上方吗？",
      ],
      reply: ["One slight breeze sets everything moving.", "一丝微风就能让整片空间灵动起来。"],
      nod: ["Alexander Calder", "亚历山大·考尔德"],
    },
    {
      call: [
        "Is the Matisse cut-out exhibition upstairs today?",
        "马蒂斯剪纸特展今天是在楼上展出吗？",
      ],
      reply: ["Scissors draw faster than charcoal.", "剪刀裁出的色彩比炭笔更轻快。"],
      nod: ["Henri Matisse", "亨利·马蒂斯"],
    },
    {
      call: [
        "Did someone reserve the sunlit architectural drafting table?",
        "那张晒得到太阳的建筑绘图桌有人订吗？",
      ],
      reply: ["Good proportions welcome two coffee cups.", "好比例的桌面刚好放得下两杯咖啡。"],
      nod: ["Frank Lloyd Wright", "有机建筑美学"],
    },
    {
      call: [
        "Are the Rothko color field plates in hardcover?",
        "罗斯科色域绘画那本精装画册还有吗？",
      ],
      reply: ["Warm ochre rewards a longer look.", "温暖的赭石色越安静看越有层次。"],
      nod: ["Mark Rothko", "马克·罗斯科"],
    },
  ],
  philosophy: [
    {
      call: ["Is the quiet porch table toward Athens free?", "朝向雅典长廊那张安静桌子空着吗？"],
      reply: ["Good dialogue beats a long lecture.", "一场好对话胜过十篇长讲义。"],
      nod: ["Stoa & Socrates", "雅典学园与苏格拉底"],
    },
    {
      call: [
        "Did someone leave Marcus Aurelius on this bench?",
        "这张长椅上是不是留着一本沉思录？",
      ],
      reply: ["Calm minds travel light every day.", "内心笃定的人每天都轻装前行。"],
      nod: ["Meditations · Aurelius", "马可·奥勒留 · 沉思录"],
    },
    {
      call: [
        "Is the Königsberg afternoon walk starting at four?",
        "柯尼斯堡式的午后散步是四点钟出发吗？",
      ],
      reply: ["Set your watch by good company.", "遇到聊得来的人不必看怀表。"],
      nod: ["Immanuel Kant's Walk", "康德的午后散步"],
    },
    {
      call: [
        "Are the Walden pond essays on the cedar shelf?",
        "瓦尔登湖的随笔集放在雪松木架上吗？",
      ],
      reply: ["Deliberate mornings start with simple coffee.", "从容的生活先从一杯简单咖啡开始。"],
      nod: ["Walden · Thoreau", "梭罗 · 瓦尔登湖"],
    },
    {
      call: [
        "Did the Left Bank existentialists claim that terrace?",
        "左岸的哲学家们今天占了那片露台吗？",
      ],
      reply: ["Freedom pairs well with apricot coffee.", "自由的讨论最配一杯热咖啡。"],
      nod: ["Café de Flore · Paris", "巴黎花神咖啡馆"],
    },
    {
      call: [
        "Is Montaigne's tower notebook in the essay section?",
        "蒙田塔楼里的随笔选在散文区吗？",
      ],
      reply: ["Every question opens three better ones.", "每个好问题都会引出三个新问题。"],
      nod: ["Michel de Montaigne", "蒙田随笔集"],
    },
    {
      call: ["Does the Ship of Theseus model still sail?", "橱窗里那艘忒修斯之船模型还能远航吗？"],
      reply: ["New planks keep the voyage alive.", "换上新木板也依然是同一段航程。"],
      nod: ["Plutarch · Paradox", "忒修斯之船"],
    },
    {
      call: [
        "Are Aristotle's garden notes filed under Ethics?",
        "亚里士多德的花园笔记归在伦理学架吗？",
      ],
      reply: ["Friendship remains the finest chapter.", "论友谊永远是其中最耐读的一章。"],
      nod: ["Nicomachean Ethics", "尼各马可伦理学"],
    },
    {
      call: ["Is the butterfly dream scroll unrolled in back?", "庄周梦蝶那幅卷轴在后厅展开了吗？"],
      reply: ["Waking up over tea feels real.", "茶香醒神的时候最真切。"],
      nod: ["Zhuangzi · Butterfly", "庄子 · 齐物论"],
    },
    {
      call: [
        "Did Wittgenstein leave any margins blank in Cambridge?",
        "维特根斯坦在剑桥的笔记留了页边空白吗？",
      ],
      reply: ["Where words pause, good listening begins.", "语言停顿的地方，倾听才刚开始。"],
      nod: ["Cambridge Moral Sciences", "剑桥哲学笔记"],
    },
  ],
  coffee: [
    {
      call: ["Is this the slow pour-over bar today?", "请问今天这里是手冲慢萃吧台吗？"],
      reply: ["Three-minute bloom, zero rush at all.", "三分钟闷蒸，一点也不用赶时间。"],
      nod: ["Third-Wave Pour-Over", "精品手冲慢萃"],
    },
    {
      call: [
        "Did the Ethiopian heirloom roast just finish resting?",
        "那支埃塞原生种咖啡豆刚好养豆期满了吗？",
      ],
      reply: ["Bergamot and jasmine on first sip.", "第一口就有佛手柑和茉莉花香。"],
      nod: ["Yirgacheffe Craft", "耶加雪菲风味谱"],
    },
    {
      call: [
        "Are they pulling single-origin shots on lever machine?",
        "今天是用拉杆机萃取单品浓缩吗？",
      ],
      reply: ["Nine bars and golden hazelnut crema.", "九帕压力，油脂像榛果一样金黄。"],
      nod: ["Milan Espresso Craft", "米兰意式浓缩传统"],
    },
    {
      call: [
        "Is the Kyoto cold-drip tower running behind counter?",
        "吧台后面那座冰滴塔今天在滴滤吗？",
      ],
      reply: ["One drop per second since sunrise.", "从日出开始每秒钟慢滴一滴。"],
      nod: ["Kyoto Kissaten", "京都喫茶慢萃"],
    },
    {
      call: ["Do they warm the ceramic cups before pouring?", "这里出杯前会先把陶杯温热吗？"],
      reply: ["Warm stoneware holds the aroma longer.", "温过的粗陶杯最能留住香气。"],
      nod: ["Artisan Coffee Ritual", "器皿与咖啡仪式"],
    },
    {
      call: [
        "Is the Trieste literary corner table open now?",
        "的里雅斯特文学角那张桌子现在空着吗？",
      ],
      reply: ["Writers traded chapters for cappuccinos here.", "当年作家们常在这儿伴着奶泡写书。"],
      nod: ["Caffè San Marco", "欧洲文学咖啡馆"],
    },
    {
      call: ["Did the Geisha washed lot come from Boquete?", "这批水洗瑰夏是从波奎特庄园来的吗？"],
      reply: ["High altitude brings out peach notes.", "高海拔云雾养出了清甜白桃香。"],
      nod: ["Panama Highlands", "巴拿马高地庄园"],
    },
    {
      call: [
        "Is the Vienna melange served with sparkling water?",
        "维也纳米朗琪咖啡会配一小杯气泡水吗？",
      ],
      reply: ["Silver tray and all afternoon free.", "银托盘端上来，整个下午都自由。"],
      nod: ["Viennese Coffeehouse", "维也纳咖啡馆传统"],
    },
    {
      call: [
        "Are the oat cortados poured in Gibraltar glasses?",
        "燕麦可塔朵是用吉布罗陀小玻璃杯装吗？",
      ],
      reply: ["Equal parts espresso and velvet foam.", "一半浓缩一半绵密奶泡刚刚好。"],
      nod: ["Bay Area Cortado", "湾区精品可塔朵"],
    },
    {
      call: ["Did the morning roaster log list Huila today?", "今早的烘焙日志上写的是慧兰产区吗？"],
      reply: ["Caramel finish with bright citrus lift.", "焦糖尾韵里带着明亮的柑橘香。"],
      nod: ["Andean Micro-Lot", "安第斯微批次烘焙"],
    },
  ],
  hiking: [
    {
      call: ["Did the morning fog clear over the ridge?", "今早山脊上的晨雾已经散开了吗？"],
      reply: ["Redwoods are shining above Skyline.", "天际线公路上的红木林正透着阳光。"],
      nod: ["Santa Cruz Mountains", "圣克鲁斯红木山脊"],
    },
    {
      call: ["Is the John Muir trail map laminated here?", "店里这张约翰·缪尔步道地图覆了膜吗？"],
      reply: ["The mountains are calling, coffee first.", "群山在召唤，不过先喝完这杯咖啡。"],
      nod: ["John Muir · Sierra", "约翰·缪尔 · 内华达山脉"],
    },
    {
      call: ["Can you spot Half Dome from Glacier Point?", "从冰川点能一眼望见半圆顶吗？"],
      reply: ["Granite glows rose at five o'clock.", "下午五点的花岗岩会泛起玫瑰色。"],
      nod: ["Yosemite Valley", "优胜美地山谷"],
    },
    {
      call: ["Did the Dipsea stairs dry after sunrise mist?", "日出薄雾散了之后迪普西木阶干了吗？"],
      reply: ["Ocean air meets the fern canyon.", "海风刚好吹进满是蕨类的山谷。"],
      nod: ["Mount Tamalpais", "塔玛佩斯山步道"],
    },
    {
      call: [
        "Are the Marin Headlands windy near the lighthouse?",
        "马林岬角灯塔那边今天海风大吗？",
      ],
      reply: ["Pelicans glide right past Golden Gate.", "鹈鹕正贴着金门海峡的浪尖滑翔。"],
      nod: ["Marin Headlands", "马林岬角海岸线"],
    },
    {
      call: [
        "Is the Stanford Dish loop open until sunset?",
        "斯坦福大耳朵环线今天一直开到日落吗？",
      ],
      reply: ["Golden hills roll toward the bay.", "金黄色的山坡一路连向海湾。"],
      nod: ["Foothills Trail", "半岛山麓步道"],
    },
    {
      call: [
        "Did wildflowers bloom along the Pacific Crest yet?",
        "太平洋屋脊步道旁的野花已经开了吗？",
      ],
      reply: ["Lupines paint the switchbacks blue.", "羽扇豆把盘山小径染成了淡蓝色。"],
      nod: ["Pacific Crest Trail", "太平洋屋脊步道"],
    },
    {
      call: ["Are the Point Reyes tule elk out grazing?", "雷耶斯角的鹿群今天出来吃草了吗？"],
      reply: ["Right where pasture meets the cliffs.", "就在草甸与海岸悬崖交界的地方。"],
      nod: ["Point Reyes Seashore", "雷耶斯角国家海岸"],
    },
    {
      call: ["Is the Big Sur coastal overlook clear today?", "大苏尔的海岸观景台今天视野通透吗？"],
      reply: ["Condors ride thermals above Bixby.", "加州神鹫正乘着暖流掠过石桥。"],
      nod: ["Big Sur Coast", "大苏尔一号公路"],
    },
    {
      call: ["Did the Tahoe rim trail thaw by June?", "太浩湖环湖山径到六月已经融雪了吗？"],
      reply: ["Alpine water stays cobalt all summer.", "高山湖水整个夏天都是钴蓝色的。"],
      nod: ["Lake Tahoe Alpine", "太浩湖高山步道"],
    },
  ],
  travel: [
    {
      call: ["Did the last ferry from Lisbon come in?", "从里斯本开来的末班渡轮靠岸了吗？"],
      reply: ["Tram twenty-eight still rings uphill.", "二十八路老电车还在山坡上叮当响。"],
      nod: ["Fernando Pessoa · Lisbon", "里斯本与佩索阿"],
    },
    {
      call: [
        "Is the Kyoto philosopher's path shaded by maples?",
        "京都哲学之道这会儿正有枫叶遮阴吗？",
      ],
      reply: ["Canal stones lead to quiet teahouses.", "沿着溪边石板走就能遇见安静茶屋。"],
      nod: ["Philosopher's Path · Kyoto", "京都哲学之道"],
    },
    {
      call: [
        "Does the Glacier Express stop in Zermatt tonight?",
        "冰川快车今晚会在采尔马特停靠吗？",
      ],
      reply: ["Snow peaks look sharp through panoramic glass.", "全景车窗外的雪峰轮廓分明。"],
      nod: ["Swiss Alpine Rail", "瑞士冰川快车"],
    },
    {
      call: [
        "Are the Amalfi lemon groves terraced above sea?",
        "阿马尔菲的柠檬园是一层层悬在海边吗？",
      ],
      reply: ["Salt breeze mixes with citrus blossom.", "海风里混着清新的柠檬花香。"],
      nod: ["Amalfi Coast", "阿马尔菲海岸"],
    },
    {
      call: [
        "Is the Reykjavik harbor bookstore open past dusk?",
        "雷克雅未克港口那家书店黄昏后还营业吗？",
      ],
      reply: ["Northern lights dance outside the window.", "极光正在书店窗外静静流淌。"],
      nod: ["Reykjavik Book Harbor", "冰岛港口书店"],
    },
    {
      call: [
        "Did the Venice vaporetto pass the Rialto arch?",
        "威尼斯水上巴士刚穿过里亚托桥洞吗？",
      ],
      reply: ["Lantern reflections ripple down the canal.", "河道水波把灯影揉成了碎金。"],
      nod: ["Grand Canal · Venice", "威尼斯大运河"],
    },
    {
      call: [
        "Are the Oaxaca courtyard cafés serving cinnamon cacao?",
        "瓦哈卡庭院咖啡馆今天有肉桂热可可吗？",
      ],
      reply: ["Bougainvillea climbs every adobe arch.", "三角梅爬满了每一道土坯拱门。"],
      nod: ["Oaxaca Courtyard", "瓦哈卡庭院风情"],
    },
    {
      call: [
        "Does the coastal train reach Cinque Terre early?",
        "那班海岸小火车一早就能到五渔村吗？",
      ],
      reply: ["Pastel harbors wake with espresso steam.", "彩色渔港总在浓缩咖啡香气里醒来。"],
      nod: ["Liguria Coast", "利古里亚五渔村"],
    },
    {
      call: [
        "Is the Edinburgh old town bookshop up Victoria?",
        "爱丁堡老城书店是沿着维多利亚街往上走吗？",
      ],
      reply: ["Cobblestones shine after a quick drizzle.", "小雨过后的鹅卵石路面亮晶晶的。"],
      nod: ["Edinburgh Old Town", "爱丁堡文学老城"],
    },
    {
      call: [
        "Did the Aegean mail boat anchor off Naxos?",
        "爱琴海邮船今天在纳克索斯岛外抛锚了吗？",
      ],
      reply: ["Whitewashed steps lead down to blue.", "白墙石阶一路通向湛蓝海面。"],
      nod: ["Cyclades · Aegean", "爱琴海基克拉泽斯"],
    },
  ],
  cooking: [
    {
      call: ["Do they use cardamom in the morning buns?", "他们家的早安卷里加了小豆蔻吗？"],
      reply: ["Orange zest and coarse sugar too.", "还撒了橙皮屑和粗粒砂糖。"],
      nod: ["Copenhagen Bakery Craft", "北欧香料烘焙"],
    },
    {
      call: [
        "Did the sourdough levain rise overnight in baskets?",
        "酸种面团昨晚在藤篮里慢发酵好了吗？",
      ],
      reply: ["Crisp crust sings right out oven.", "刚出炉的脆皮还在轻轻作响。"],
      nod: ["San Francisco Sourdough", "旧金山酸种传统"],
    },
    {
      call: [
        "Are the Meyer lemons fresh from backyard trees?",
        "这些迈耶柠檬是刚从院子树上摘的吗？",
      ],
      reply: ["Sweet enough for olive oil cake.", "清甜得刚好用来烤橄榄油蛋糕。"],
      nod: ["California Alice Waters", "加州风物料理"],
    },
    {
      call: [
        "Is Julia's copper whisk hanging above the stove?",
        "茱莉亚那把铜打蛋器就挂在炉台上方吗？",
      ],
      reply: ["Good butter solves almost every recipe.", "好黄油能解决食谱里大半难题。"],
      nod: ["Julia Child · Paris", "茱莉亚·查尔德"],
    },
    {
      call: [
        "Do they stone-mill the Uji matcha every morning?",
        "这里的宇治抹茶是每天早上石磨现磨吗？",
      ],
      reply: ["Bamboo whisk leaves jade micro-foam.", "茶筅点出的翠绿泡沫细腻绵密。"],
      nod: ["Uji Tea Craft", "宇治茶道手艺"],
    },
    {
      call: [
        "Are the pistachio croissants baked in small batches?",
        "开心果可颂是小炉分批现烤出来的吗？",
      ],
      reply: ["Twenty-seven layers of warm Normandy butter.", "二十七层诺曼底黄油酥皮正温热。"],
      nod: ["Viennoiserie Craft", "法式起酥工艺"],
    },
    {
      call: [
        "Did the Ferry Building farmers bring heirloom figs?",
        "渡轮大厦农夫市集今天有老品种无花果吗？",
      ],
      reply: ["Honeyed figs pair with sea salt.", "蜜糖般的无花果最配一点海盐。"],
      nod: ["Ferry Building Market", "旧金山农夫市集"],
    },
    {
      call: ["Is the saffron risotto stirred slowly by hand?", "藏红花烩饭是用木勺慢火手搅的吗？"],
      reply: ["Good broth rewards twenty patient minutes.", "好高汤值得花二十分钟耐心等待。"],
      nod: ["Milanese Kitchen", "米兰慢食厨房"],
    },
    {
      call: ["Do they steep Earl Grey with real bergamot?", "这里的伯爵红茶是用真佛手柑窨制的吗？"],
      reply: ["Three minutes steep, served in porcelain.", "瓷壶萃三分钟，茶汤清亮温和。"],
      nod: ["Afternoon Tea Craft", "经典伯爵茶叙"],
    },
    {
      call: [
        "Are the roasted hazelnuts from Piedmont orchards today?",
        "今天用的烤榛子来自皮埃蒙特果园吗？",
      ],
      reply: ["Dark gianduja melts alongside espresso.", "黑巧榛子酱配浓缩咖啡入口即化。"],
      nod: ["Turin Gianduja", "都灵榛子巧克力"],
    },
  ],
  history_space: [
    {
      call: ["How's the espresso at Tranquility Base today?", "请问静海基地今天的浓缩咖啡怎么样？"],
      reply: ["The Eagle has landed smoothly.", "鹰号舱已经稳稳着陆了。"],
      nod: ["Apollo 11 · 1969", "阿波罗十一号"],
    },
    {
      call: ["Can you spot the pale blue dot tonight?", "今晚的星图上能找到那颗暗淡蓝点吗？"],
      reply: ["Six billion kilometers makes earth precious.", "六十亿公里外看地球格外珍贵。"],
      nod: ["Carl Sagan · 1990", "卡尔·萨根 · 暗淡蓝点"],
    },
    {
      call: [
        "Are Galileo's four Jupiter moons visible at dusk?",
        "黄昏时分能看见伽利略发现的四颗木卫吗？",
      ],
      reply: ["Clear lenses changed the whole sky.", "一架澄澈望远镜改写了整片星空。"],
      nod: ["Sidereus Nuncius · 1610", "星际信使 · 伽利略"],
    },
    {
      call: [
        "Did the James Webb deep-field print just arrive?",
        "韦伯望远镜深空场的星云海报刚送到吗？",
      ],
      reply: [
        "Ancient starlight traveled thirteen billion years.",
        "那束古老星光走了百亿年才抵达。",
      ],
      nod: ["Webb Deep Field", "韦伯深空星图"],
    },
    {
      call: [
        "Is the Alexandria reading scroll cataloged on papyrus?",
        "亚历山大书卷的目录是写在莎草纸上吗？",
      ],
      reply: ["Every harbor ship left one book.", "每艘靠港的船都留下了一卷好书。"],
      nod: ["Library of Alexandria", "亚历山大图书馆"],
    },
    {
      call: [
        "Does the Greenwich chronometer still keep sea time?",
        "格林威治那台航海钟还守着标准时间吗？",
      ],
      reply: ["Longitude holds steady across every ocean.", "无论跨过哪片大洋经度都分毫不差。"],
      nod: ["John Harrison · 1761", "航海经度钟传奇"],
    },
    {
      call: [
        "Are Lick Observatory domes visible from Mount Hamilton?",
        "从汉密尔顿山方向能望见利克天文台圆顶吗？",
      ],
      reply: ["Clear valley skies open after twilight.", "暮色散尽后山谷上空星河清澈。"],
      nod: ["Lick Observatory · 1888", "硅谷利克天文台"],
    },
    {
      call: [
        "Did Kepler chart that ellipse over morning coffee?",
        "开普勒是在晨间咖啡旁画出那道椭圆的吗？",
      ],
      reply: ["Planets sweep equal areas in time.", "行星在相等时间扫过相等面积。"],
      nod: ["Johannes Kepler · 1609", "开普勒行星定律"],
    },
    {
      call: [
        "Is the Rosetta stone rubbing displayed upstairs today?",
        "罗塞塔石碑的拓片今天陈列在楼上吗？",
      ],
      reply: ["Three scripts unlocked one shared story.", "三种文字最终解开了同一个故事。"],
      nod: ["Rosetta Decipherment", "罗塞塔石碑破译"],
    },
    {
      call: [
        "Did Halley's comet leave notes in royal archives?",
        "哈雷彗星的观测手记还留在皇家档案里吗？",
      ],
      reply: ["Seventy-six years is worth the wait.", "七十六年一遇的约定值得等待。"],
      nod: ["Edmond Halley · 1705", "哈雷彗星之约"],
    },
  ],
  classic: [
    {
      call: [
        "Excuse me—is the Pemberley reading room upstairs?",
        "打扰一下，彭伯里阅览室是在楼上吗？",
      ],
      reply: ["Fine eyes notice the best shelves.", "好眼光总能一眼找到最好的书架。"],
      nod: ["Pride & Prejudice", "傲慢与偏见"],
    },
    {
      call: ["Is Baker Street quiet enough for tea today?", "贝克街今天下午够安静可以喝杯茶吗？"],
      reply: ["Elementary once you spot the corner.", "看准角落位置一切都迎刃而解。"],
      nod: ["Arthur Conan Doyle", "福尔摩斯探案集"],
    },
    {
      call: [
        "Did Phileas Fogg book the eight o'clock train?",
        "福格先生订的是八点整出发的那班火车吗？",
      ],
      reply: ["Eighty days leaves time for coffee.", "八十天环游世界也够喝杯咖啡。"],
      nod: ["Jules Verne · 1872", "八十天环游地球"],
    },
    {
      call: [
        "Are the Avon folio comedies shelved near Window?",
        "埃文河畔的对开本喜剧摆在靠窗位置吗？",
      ],
      reply: ["All the world's a cozy café.", "整个世界不过是一间温暖咖啡馆。"],
      nod: ["First Folio · 1623", "莎士比亚戏剧集"],
    },
    {
      call: ["Is the Plum Blossom pavilion open for chess?", "梅花亭那边今天下午摆好棋盘了吗？"],
      reply: ["Good tea outlasts a hundred moves.", "一壶好茶足够陪完一整局好棋。"],
      nod: ["Classical Garden Pavilion", "古典园林茶叙"],
    },
    {
      call: [
        "Did the Orient Express dining car serve espresso?",
        "东方快车的餐车刚才端上浓缩咖啡了吗？",
      ],
      reply: ["Velvet seats make every mile smooth.", "天鹅绒座位让每一里路都很从容。"],
      nod: ["Golden Age Rail", "黄金年代列车"],
    },
    {
      call: ["Is the Orchard House writing desk by window?", "果园小屋那张写作书桌正对着窗户吗？"],
      reply: ["Jo March always kept extra ink.", "乔的墨水瓶里永远留着新故事。"],
      nod: ["Louisa May Alcott", "小妇人 · 奥尔科特"],
    },
    {
      call: ["Are the Odyssey sea charts bound in leather?", "奥德赛那套航海图是用皮面装帧的吗？"],
      reply: ["Ithaca rewards every unhurried voyage.", "从容远航的人终会抵达伊萨卡。"],
      nod: ["Homer · The Odyssey", "荷马史诗 · 奥德赛"],
    },
    {
      call: [
        "Did the Algonquin round table save two chairs?",
        "阿尔冈昆圆桌今天特意留了两把椅子吗？",
      ],
      reply: ["Quick wit pairs best with kindness.", "机智的谈吐最配温和的善意。"],
      nod: ["Algonquin Round Table", "纽约文学圆桌"],
    },
    {
      call: [
        "Is the Avonlea green gable visible through pines?",
        "穿过松林能看见阿冯利那座绿山墙吗？",
      ],
      reply: ["Kindred spirits recognize each other fast.", "同频的灵魂总能一眼认出彼此。"],
      nod: ["Anne of Green Gables", "绿山墙的安妮"],
    },
  ],
} as const;

const threads = {
  pages: ["A book you picked up for its cover?", "有没有一本书，光看封面就想翻开？"],
  detail: ["What caught your eye on the way here?", "来的路上，什么让你多看了一眼？"],
  joy: ["What made you laugh this week?", "这周有什么小事把你逗笑了？"],
  place: ["Where would you take a friend on a free afternoon?", "空出一个下午，你会带朋友去哪儿？"],
  pause: ["When did you last lose track of time?", "上次忘了时间，是在做什么？"],
  song: ["Which song would you play in here?", "如果让你选，这里该放哪首歌？"],
} as const;

const tips = {
  // Legacy tip keys kept so pre-existing stored `meeting_plan` rows continue to resolve cleanly
  walk: [
    "Wear shoes you like walking in. You might linger by the shelves.",
    "穿双舒服的鞋，书架间也可以慢慢逛。",
  ],
  layer: ["A light layer works well for a long sit indoors.", "带件薄外套，坐久了也自在。"],
  detail: [
    "Try a favorite pin or a touch of color with your usual outfit.",
    "平时喜欢的衣服，配一点亮色就好。",
  ],
  lounge: ["A relaxed shirt or a soft knit fits the lounge.", "休闲衬衫或薄针织，坐在大堂都合适。"],
  quiet: [
    "Arrive a little early and find a table away from the speakers.",
    "早点到几分钟，找张离音箱远一点的桌子。",
  ],
  story: [
    "Start with a small moment from your day. Leave room for theirs.",
    "讲一件今天的小事，留点空白听对方说。",
  ],
  // Asymmetric spy-craft arrival & scanning tips ("reply" claims spot early; "ask" scans & opens)
  reply_bookstore: [
    "Arrive five minutes early, claim a quiet shelf corner, and listen for the question.",
    "早到五分钟，在安静的书架角落找个位置，留意对方走来提问。",
  ],
  reply_museum: [
    "Arrive a few minutes early near the gallery café tables and listen for your cue.",
    "提前几分钟在展厅咖啡座附近落座，等对方过来轻轻发问。",
  ],
  reply_lounge: [
    "Settle into a calm lounge seat a few minutes early so you are easy to spot.",
    "提前几分钟选一张安静的大堂座位，方便对方走近认出你。",
  ],
  reply_cafe: [
    "Arrive five minutes early, pick a table away from the espresso bar, and listen for your cue.",
    "早到五分钟，选一张离咖啡机稍远的桌子，等对方走近开口。",
  ],
  reply_library: [
    "Meet in the public library lobby, atrium café, or courtyard—never the silent study stacks—and listen for your cue.",
    "请在公共图书馆大厅、中庭咖啡区或庭院等候（避开静音自习区），等对方走近轻轻开口。",
  ],
  reply_vinyl: [
    "Arrive a few minutes early near the daytime listening bar or record shelves and listen for your cue.",
    "提前几分钟到黑胶架或日间听音区附近，留意对方走来发问。",
  ],
  reply_cinema: [
    "Arrive five minutes early in the cinema lobby café or box-office courtyard and listen for your cue.",
    "提前五分钟在影院大堂咖啡吧或售票厅外侧落座，等对方走来对暗号。",
  ],
  reply_garden: [
    "Wait by the sunlit conservatory or garden café tables a few minutes early and listen for your cue.",
    "提前几分钟在温室或植物园茶室的公共座位区等候，等对方走近开口。",
  ],
  ask_bookstore: [
    "Linger near the front shelves, scan for someone waiting quietly, and ask with an easy smile.",
    "在进门书架旁稍作停留，留意安静落座的人，微笑着自然发问。",
  ],
  ask_museum: [
    "Glance across the museum café tables on arrival and deliver the question lightly.",
    "到了先环顾一圈展厅咖啡座，走近时轻松自然地问出那句话。",
  ],
  ask_lounge: [
    "Take an unhurried look around the lounge seating and open with the question.",
    "从容环顾一圈大堂座位区，走近后自然地用那句提问开场。",
  ],
  ask_cafe: [
    "Pause near the café counter, spot a solo table waiting calmly, and ask with a warm smile.",
    "在吧台旁稍停一下，留意独自安静等候的座位，微笑着开口提问。",
  ],
  ask_library: [
    "Meet in the library lobby, atrium café, or courtyard (never silent stacks), spot someone waiting calmly, and ask softly.",
    "在图书馆大厅、中庭咖啡区或庭院会合（不要去静音自习区），看到安静等候的人后轻声微笑发问。",
  ],
  ask_vinyl: [
    "Pause beside the listening corner or featured vinyl display, look for a calm solo seat, and open with the line.",
    "在听音角或黑胶展架旁稍停片刻，留意独自等候的座位，笑着说出暗号。",
  ],
  ask_cinema: [
    "Scan the cinema lobby café seats near the poster wall and deliver the line like a quiet film cue.",
    "在海报墙附近的影院大堂咖啡座扫视一圈，像电影开场那样轻松说出暗号。",
  ],
  ask_garden: [
    "Stroll past the garden tea terrace, look for someone seated near the greenery, and ask with an easy smile.",
    "沿着花园茶室露台慢慢走过，留意绿意旁等候的座位，微笑着自然提问。",
  ],
} as const;

const CUE_TO_DOMAIN: Readonly<Record<string, SpyDomain>> = {
  scifi_tech: "scifi_tech",
  scifi: "scifi_tech",
  sci_fi: "scifi_tech",
  tech: "scifi_tech",
  coding: "scifi_tech",
  ai: "scifi_tech",
  history_space: "history_space",
  astronomy: "history_space",
  space: "history_space",
  history: "history_space",
  cosmos: "history_space",
  philosophy: "philosophy",
  psychology: "philosophy",
  deep_philosophical: "philosophy",
  cinema: "cinema",
  film: "cinema",
  movies: "cinema",
  movie: "cinema",
  music: "music",
  jazz: "music",
  vinyl: "music",
  classical: "music",
  concerts: "music",
  reading: "reading",
  books: "reading",
  literature: "reading",
  poetry: "reading",
  art: "art",
  design: "art",
  architecture: "art",
  museum: "art",
  gallery: "art",
  photography: "art",
  hiking: "hiking",
  outdoors: "hiking",
  nature: "hiking",
  trail: "hiking",
  climbing: "hiking",
  travel: "travel",
  wandering: "travel",
  languages: "travel",
  cooking: "cooking",
  baking: "cooking",
  culinary: "cooking",
  food: "cooking",
  pastry: "cooking",
  tea: "cooking",
  coffee: "coffee",
  espresso: "coffee",
  cafe: "coffee",
  classic: "classic",
};

const DOMAIN_PRIORITY: readonly SpyDomain[] = [
  "scifi_tech",
  "history_space",
  "philosophy",
  "cinema",
  "music",
  "reading",
  "art",
  "hiking",
  "travel",
  "cooking",
  "coffee",
  "classic",
];

function fallbackDomainForVenue(
  venue: SafeVenueCategory,
  voices: readonly (string | undefined)[],
): SpyDomain {
  if (voices.includes("deep")) {
    return venue === "bookstore_cafe" || venue === "public_library" ? "reading" : "philosophy";
  }
  if (
    voices.includes("playful") &&
    venue !== "bookstore_cafe" &&
    venue !== "public_library" &&
    venue !== "museum_cafe" &&
    venue !== "vinyl_music_cafe"
  ) {
    return "cinema";
  }
  if (venue === "bookstore_cafe" || venue === "public_library") return "reading";
  if (venue === "vinyl_music_cafe") return "music";
  if (venue === "art_cinema_cafe") return "cinema";
  if (venue === "museum_cafe" || venue === "botanical_garden_cafe") return "art";
  if (venue === "hotel_lounge") return "classic";
  return "coffee";
}

function energyScore(style: string | undefined): number {
  if (style === "lively" || style === "high_energy") return 2;
  if (style === "quiet" || style === "calm_intimate") return 0;
  return 1;
}

function tipForRole(venue: SafeVenueCategory, role: "ask" | "reply"): keyof typeof tips {
  if (role === "reply") {
    if (venue === "bookstore_cafe") return "reply_bookstore";
    if (venue === "public_library") return "reply_library";
    if (venue === "vinyl_music_cafe") return "reply_vinyl";
    if (venue === "art_cinema_cafe") return "reply_cinema";
    if (venue === "botanical_garden_cafe") return "reply_garden";
    if (venue === "museum_cafe") return "reply_museum";
    if (venue === "hotel_lounge") return "reply_lounge";
    return "reply_cafe";
  }
  if (venue === "bookstore_cafe") return "ask_bookstore";
  if (venue === "public_library") return "ask_library";
  if (venue === "vinyl_music_cafe") return "ask_vinyl";
  if (venue === "art_cinema_cafe") return "ask_cinema";
  if (venue === "botanical_garden_cafe") return "ask_garden";
  if (venue === "museum_cafe") return "ask_museum";
  if (venue === "hotel_lounge") return "ask_lounge";
  return "ask_cafe";
}

export interface MeetingPlan {
  readonly domain?: SpyDomain | undefined;
  readonly initiator?: Party | undefined;
  readonly exchangeIndex?: number | undefined;
  readonly thread: keyof typeof threads;
  readonly tips: Readonly<Record<Party, keyof typeof tips>>;
}

export interface MeetingBrief {
  readonly role: "ask" | "reply";
  readonly call: string;
  readonly reply: string;
  readonly nod: string;
  readonly phrase: string;
  readonly tip: string;
  readonly opener: string;
}

export interface MeetingSignals {
  readonly style?: string | undefined;
  readonly conversation?: string | undefined;
}

export function planMeeting(
  venue: SafeVenueCategory,
  a: MeetingSignals,
  b: MeetingSignals,
  sharedMusicOrDomains: boolean | readonly string[] = false,
): MeetingPlan {
  const rawCues =
    typeof sharedMusicOrDomains === "boolean"
      ? sharedMusicOrDomains
        ? ["music"]
        : []
      : sharedMusicOrDomains;
  const matchedDomains = new Set<SpyDomain>();
  for (const cue of rawCues) {
    if (typeof cue !== "string") continue;
    const normalized = cue.trim().toLowerCase();
    if (Object.hasOwn(CUE_TO_DOMAIN, normalized)) {
      const mapped = CUE_TO_DOMAIN[normalized];
      if (mapped !== undefined) matchedDomains.add(mapped);
    }
  }

  const voices = [a.conversation, b.conversation];
  let domain: SpyDomain | undefined;
  for (const candidate of DOMAIN_PRIORITY) {
    if (matchedDomains.has(candidate)) {
      domain = candidate;
      break;
    }
  }
  domain ??= fallbackDomainForVenue(venue, voices);

  const sharedMusic = matchedDomains.has("music");
  const thread =
    sharedMusic || venue === "vinyl_music_cafe"
      ? "song"
      : venue === "bookstore_cafe" || venue === "public_library"
        ? "pages"
        : venue === "museum_cafe" || venue === "art_cinema_cafe"
          ? "detail"
          : venue === "botanical_garden_cafe"
            ? "place"
            : voices.includes("story_listener")
              ? "place"
              : voices.includes("deep")
                ? "pause"
                : voices.includes("playful")
                  ? "joy"
                  : "detail";

  const initiator: Party = energyScore(b.style) > energyScore(a.style) ? "B" : "A";
  const roleA: "ask" | "reply" = initiator === "A" ? "ask" : "reply";
  const roleB: "ask" | "reply" = initiator === "B" ? "ask" : "reply";

  return {
    domain,
    initiator,
    thread,
    tips: {
      A: tipForRole(venue, roleA),
      B: tipForRole(venue, roleB),
    },
  };
}

export function meetingFor(
  dateId: string,
  state: DateState,
  party: Party,
  raw: unknown,
  zh: boolean,
): MeetingBrief | undefined {
  if (state !== "CONFIRMED" && state !== "CHECKIN_PARTIAL" && state !== "BOTH_CHECKED_IN")
    return undefined;
  if (!raw || typeof raw !== "object" || !("thread" in raw) || !("tips" in raw)) return undefined;
  if (!raw.tips || typeof raw.tips !== "object") return undefined;
  const tip: unknown = (raw.tips as Record<string, unknown>)[party];
  if (
    typeof tip !== "string" ||
    !Object.hasOwn(tips, tip) ||
    typeof raw.thread !== "string" ||
    !Object.hasOwn(threads, raw.thread)
  )
    return undefined;
  if (!/^[0-9a-f]{8}-/i.test(dateId)) return undefined;

  const rawRecord = raw as Record<string, unknown>;
  const domain: SpyDomain = isSpyDomain(rawRecord["domain"])
    ? rawRecord["domain"]
    : raw.thread === "song"
      ? "music"
      : raw.thread === "pages"
        ? "reading"
        : "classic";
  const initiator: Party = rawRecord["initiator"] === "B" ? "B" : "A";
  const role: "ask" | "reply" = party === initiator ? "ask" : "reply";

  const domainExchanges = SPY_CANON[domain];
  const rawIdx = rawRecord["exchangeIndex"];
  const idx =
    typeof rawIdx === "number" &&
    Number.isInteger(rawIdx) &&
    rawIdx >= 0 &&
    rawIdx < domainExchanges.length
      ? rawIdx
      : Number.parseInt(dateId.slice(0, 8), 16) % domainExchanges.length;
  const exchange = domainExchanges[idx] ?? domainExchanges[0];
  if (exchange === undefined) return undefined;

  const lang = zh ? 1 : 0;
  const call = exchange.call[lang].trim();
  const reply = exchange.reply[lang].trim();
  const nod = exchange.nod[lang].trim();

  return {
    role,
    call,
    reply,
    nod,
    phrase: `${call} — ${reply}`,
    tip: tips[tip as keyof typeof tips][lang],
    opener: threads[raw.thread as keyof typeof threads][lang],
  };
}
