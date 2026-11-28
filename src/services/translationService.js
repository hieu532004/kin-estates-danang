const TARGET_LANGS = ["en", "zh", "ru", "ko", "ja"];
const GOOGLE_LANG_MAP = {
  en: "en",
  zh: "zh-CN",
  ru: "ru",
  ko: "ko",
  ja: "ja"
};

const SCALAR_TRANSLATABLE_FIELDS = [
  "building",
  "address",
  "orientation",
  "frontageRoad",
  "furnishing",
  "cleaningService",
  "managementFee",
  "parking",
  "poolInfo",
  "electricityRate",
  "waterRate",
  "petPolicy",
  "remoteWorkSetup"
];

const SEPARATOR = "\n<<<KIN_TR_SEP>>>\n";
const translationCache = new Map();
const MAX_CACHE_ENTRIES = 3000;

function isTestFixtureEnvironment() {
  return (
    process.env.KIN_DISABLE_LIVE_TRANSLATE === "1" ||
    process.env.NODE_ENV === "test" ||
    String(process.env.PUBLIC_SITE_URL || "").includes(".invalid") ||
    String(process.env.TELEGRAM_WEBHOOK_URL || "").includes(".invalid")
  );
}

function setCache(key, value) {
  if (translationCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = translationCache.keys().next().value;
    if (oldest !== undefined) translationCache.delete(oldest);
  }
  translationCache.set(key, value);
}

/**
 * Normalizes Vietnamese real-estate shorthand before sending to machine translation
 * so words like "Trống P304" never become "Available drums P304" and "10,5 triệu"
 * never becomes "10.5 million rubles".
 */
function preprocessVietnameseRealEstateText(raw) {
  const s = String(raw || "");
  if (!s.trim()) return s;
  return s
    .replace(/\bTrống\s+sẵn\b/giu, "Đang còn phòng trống")
    .replace(/(^|[\n.;•▪️\-\s])Trống\s+(P\.?\s*\d+|phòng|căn|tầng|nguyên\s+căn)/giu, "$1Còn phòng trống $2")
    .replace(/\b(\d+(?:[.,]\d+)?)\s*(?:triệu|tr)\b(?!\s*(?:VND|VNĐ|đ|₫|đồng))/giu, "$1 triệu VND")
    .replace(/\b(\d+(?:[.,]\d+)?)\s*k\s*\/\s*(kwh|người|phòng|tháng|m2|m²|xe|lần)\b/giu, (_, num, unit) => {
      const cleanNum = String(num).replace(",", ".");
      const amount = Math.round(Number(cleanNum) * 1000).toLocaleString("en-US");
      const unitLabel = /^kwh$/i.test(unit) ? "kWh" : unit;
      return `${amount} VND/${unitLabel}`;
    })
    .replace(/\bfree\s+dọn\s+phòng\b/giu, "miễn phí dọn phòng")
    .replace(/\bP\.?\s*ngủ\b/giu, "phòng ngủ");
}

const BUILTIN_GLOSSARY = {
  // Utilities & Rates
  "Giá nhà nước (EVN ~2,800đ/kWh)": {
    en: "State EVN Rate (~2,800 VND/kWh)",
    zh: "国家电网标准电价 (~2,800越南盾/度)",
    ru: "Гос. тариф EVN (~2,800 донг/кВт·ч)",
    ko: "국가 전력 표준 요금 (EVN ~2,800동/kWh)",
    ja: "国営EVN標準料金（約2,800VND/kWh）"
  },
  "Giá nhà nước EVN (~2.800 ₫/kWh)": {
    en: "State EVN Rate (~2,800 VND/kWh)",
    zh: "国家电网标准电价 (~2,800越南盾/度)",
    ru: "Гос. тариф EVN (~2,800 донг/кВт·ч)",
    ko: "국가 전력 표준 요금 (EVN ~2,800동/kWh)",
    ja: "国営EVN標準料金（約2,800VND/kWh）"
  },
  "Giá nhà nước (EVN)": {
    en: "State EVN Rate",
    zh: "国家电网电价 (EVN)",
    ru: "Гос. тариф EVN",
    ko: "국가 전력 요금 (EVN)",
    ja: "国営EVN電気料金"
  },
  "Theo hóa đơn EVN": {
    en: "Official EVN Bill Rate",
    zh: "按越南国家电网账单计费",
    ru: "По квитанции гос. тарифа EVN",
    ko: "국가 EVN 고지서 실비 정산",
    ja: "国営EVN請求書通り"
  },
  "Công tơ điện EVN riêng": {
    en: "Private EVN Meter",
    zh: "独立国家电网电表 (EVN)",
    ru: "Отдельный счетчик EVN",
    ko: "개별 EVN 계량기 완비",
    ja: "個別EVN電力メーター"
  },
  "Điện 3 pha EVN nhà nước": {
    en: "3-Phase State EVN Power",
    zh: "国家电网三相电 (EVN)",
    ru: "3-фазное гос. электричество EVN",
    ko: "국가 표준 3상 전력 (EVN)",
    ja: "国営EVN三相電力"
  },
  "3,800đ/kWh": {
    en: "3,800 VND/kWh",
    zh: "3,800 越南盾/度",
    ru: "3,800 донгов/кВт·ч",
    ko: "3,800 VND/kWh",
    ja: "3,800 VND/kWh"
  },
  "4,000đ/kWh": {
    en: "4,000 VND/kWh",
    zh: "4,000 越南盾/度",
    ru: "4,000 донгов/кВт·ч",
    ko: "4,000 VND/kWh",
    ja: "4,000 VND/kWh"
  },
  "4,200/kWh": {
    en: "4,200 VND/kWh",
    zh: "4,200 越南盾/度",
    ru: "4,200 донгов/кВт·ч",
    ko: "4,200 VND/kWh",
    ja: "4,200 VND/kWh"
  },
  "4,500/kWh": {
    en: "4,500 VND/kWh",
    zh: "4,500 越南盾/度",
    ru: "4,500 донгов/кВт·ч",
    ko: "4,500 VND/kWh",
    ja: "4,500 VND/kWh"
  },
  "Giá nhà nước": {
    en: "State Utility Rate",
    zh: "国家标准水电价",
    ru: "Государственный тариф",
    ko: "국가 표준 요금",
    ja: "公共標準料金"
  },
  "Giá nhà nước / miễn phí": {
    en: "State Rate / Included",
    zh: "国家标准 / 免费包含",
    ru: "Гос. тариф / Бесплатно",
    ko: "국가 표준 / 무료 포함",
    ja: "公共料金 / 無料"
  },

  // Furnishing & Layout Presets
  "Full nội thất + Máy giặt riêng": {
    en: "Fully Furnished + Private Washer",
    zh: "全套家具家电 + 独立洗衣机",
    ru: "Полная мебель + своя стиральная машина",
    ko: "풀옵션 가구 + 개별 세탁기 완비",
    ja: "家具家電付き＋専用洗濯機"
  },
  "Full nội thất cao cấp": {
    en: "Luxury Fully Furnished",
    zh: "全套高端精装家具",
    ru: "Полная комплектация премиум-класса",
    ko: "고급 풀옵션 인테리어 완비",
    ja: "高級家具・家電フル完備"
  },
  "Full nội thất gia đình": {
    en: "Full Family Furnishing",
    zh: "全套家庭生活家具家电",
    ru: "Полная семейная меблировка",
    ko: "패밀리 풀옵션 가구 완비",
    ja: "ファミリー向け家具家電完備"
  },
  "Full nội thất nghỉ dưỡng": {
    en: "Resort-Grade Full Furnishing",
    zh: "度假级全套精装家具",
    ru: "Курортная меблировка под ключ",
    ko: "리조트급 풀옵션 가구 완비",
    ja: "リゾート仕様フル家具完備"
  },
  "Nội thất gỗ tự nhiên cao cấp": {
    en: "Premium Solid Wood Interiors",
    zh: "高端实木定制家具",
    ru: "Премиум мебель из натурального дерева",
    ko: "고급 원목 인테리어 가구",
    ja: "高級天然木インテリア家具"
  },
  "Nội thất tiêu chuẩn": {
    en: "Standard Furnished",
    zh: "标准全套家具",
    ru: "Стандартная меблировка",
    ko: "스탠다드 풀옵션",
    ja: "標準家具・家電付き"
  },
  "Nội thất cơ bản": {
    en: "Basic Essential Furnishing",
    zh: "基础家具家电配备",
    ru: "Базовая меблировка",
    ko: "기본 옵션 구비",
    ja: "基本設備・家具付き"
  },
  "Studio khép kín đầy đủ": {
    en: "Self-Contained Equipped Studio",
    zh: "独立卫厨全配单间公寓",
    ru: "Полностью оборудованная студия",
    ko: "독립형 풀옵션 스튜디오",
    ja: "設備完備の独立スタジオ"
  },
  "1PN tách bếp riêng": {
    en: "1BR with Separate Kitchen",
    zh: "一室一厅独立厨房",
    ru: "1 спальня + отдельная кухня",
    ko: "분리형 주방 1베드룸",
    ja: "独立キッチン付き1LDK"
  },
  "Phù hợp ở kết hợp VP": {
    en: "Live-Work & Office Ready",
    zh: "宜居宜商（可作办公室）",
    ru: "Подходит для жизни и офиса",
    ko: "주거 및 오피스 겸용 가능",
    ja: "住居兼オフィス利用可"
  },
  "Nhà trống": {
    en: "Unfurnished Shell",
    zh: "空房交付（无家具）",
    ru: "Без мебели",
    ko: "무옵션 (공실 상태)",
    ja: "家具なし（スケルトン）"
  },
  "Duplex thông tầng kính tràn": {
    en: "Double-Height Glass Duplex",
    zh: "挑高全景落地窗复式",
    ru: "Двухуровневый дуплекс с панорамным остеклением",
    ko: "복층 통창 파노라마 듀플렉스",
    ja: "吹き抜けパノ라마ガラス・メゾネット"
  },
  "Penthouse sân vườn riêng": {
    en: "Penthouse with Private Sky Garden",
    zh: "带私人空中花园顶层豪宅",
    ru: "Пентхаус с собственным садом",
    ko: "전용 스카이 가든 펜트하우스",
    ja: "専用スカイガーデン付きペントハウス"
  },
  "Sảnh thang máy riêng": {
    en: "Private Elevator Lobby",
    zh: "私家独立电梯厅",
    ru: "Личный лифтовой холл",
    ko: "전용 프라이빗 엘리베이터 홀",
    ja: "専用エレベーターホール"
  },

  // Cleaning Service Presets
  "Tự túc": {
    en: "Self-Managed Cleaning",
    zh: "租客自主保洁",
    ru: "Самостоятельная уборка",
    ko: "개별 자율 청소",
    ja: "セルフ清掃（ご自身で管理）"
  },
  "Miễn phí 1 lần/tuần": {
    en: "Free Weekly Cleaning (1x/wk)",
    zh: "每周免费保洁 1 次",
    ru: "Бесплатная уборка 1 раз в неделю",
    ko: "주 1회 무료 청소 포함",
    ja: "週1回無料清掃サービス付き"
  },
  "Miễn phí 2 lần/tuần": {
    en: "Free Cleaning 2x/Week",
    zh: "每周免费保洁 2 次",
    ru: "Бесплатная уборка 2 раза в неделю",
    ko: "주 2회 무료 청소 포함",
    ja: "週2回無料清掃サービス付き"
  },

  // Parking Presets
  "Tầng 1 xe máy miễn phí": {
    en: "Free Ground-Floor Motorbike Parking",
    zh: "一楼免费停放摩托车",
    ru: "Бесплатная парковка байков на 1 этаже",
    ko: "1층 오토바이 무료 주차",
    ja: "1階バイク無料駐輪場"
  },
  "Đỗ ô tô trước nhà": {
    en: "Front-Door Street Car Parking",
    zh: "门前可直接停放汽车",
    ru: "Парковка авто перед домом",
    ko: "집 앞 차량 주차 가능",
    ja: "建物前に車駐車可"
  },
  "Đỗ ô tô trước cửa": {
    en: "Front-Door Car Parking",
    zh: "门前可停放汽车",
    ru: "Парковка авто у входа",
    ko: "현관 앞 차량 주차 가능",
    ja: "玄関前に車駐車可"
  },
  "Hầm ô tô & xe máy": {
    en: "Basement Car & Motorbike Parking",
    zh: "地下汽车与摩托车停车场",
    ru: "Подземный паркинг для авто и байков",
    ko: "지하 차량 및 오토바이 주차장",
    ja: "地下車・バイク駐車場完備"
  },
  "Hầm xe máy": {
    en: "Basement Motorbike Parking",
    zh: "地下摩托车停车场",
    ru: "Подземная парковка для байков",
    ko: "지하 오토바이 전용 주차장",
    ja: "地下バイク駐輪場"
  },
  "Đỗ ô tô nội khu": {
    en: "Internal Compound Car Parking",
    zh: "社区内部汽车停车位",
    ru: "Парковка авто на территории ЖК",
    ko: "단지 내 지상 차량 주차",
    ja: "敷地内駐車場あり"
  },
  "Sân đỗ ô tô trong nhà": {
    en: "Gated Indoor Car Courtyard",
    zh: "院内私家汽车停车位",
    ru: "Закрытый двор с парковкой для авто",
    ko: "실내 전용 마당 차량 주차",
    ja: "敷地内専用ガレージ・駐車庭"
  },
  "Sân để xe rộng": {
    en: "Spacious Private Parking Yard",
    zh: "宽敞私家停车院",
    ru: "Просторная собственная парковка",
    ko: "넓은 전용 주차 마당",
    ja: "広々とした専用駐車スペース"
  },
  "Gara riêng 2 ô tô": {
    en: "Private 2-Car Garage",
    zh: "私家双车位独立车库",
    ru: "Личный гараж на 2 автомобиля",
    ko: "차량 2대 전용 개인 차고",
    ja: "専用2台分ガレージ"
  },
  "Compound bảo vệ 24/7": {
    en: "24/7 Gated Security Compound",
    zh: "24/7 封闭式安保别墅区",
    ru: "Закрытый комплекс с охраной 24/7",
    ko: "24시간 보안 게이티드 컴파운드",
    ja: "24時間警備ゲーテッドコミュニティ"
  },
  "Đường 7.5m–10.5m đỗ xe": {
    en: "7.5m–10.5m Wide Street Parking",
    zh: "7.5–10.5米宽阔道路方便停车",
    ru: "Широкая улица 7.5–10.5 м с парковкой",
    ko: "폭 7.5~10.5m 넓은 도로 주차 용이",
    ja: "幅7.5〜10.5m前面道路・駐車容易"
  },

  // Frontage Road Presets
  "Đường 7.5m vỉa hè rộng": {
    en: "7.5m Wide Road + Sidewalk",
    zh: "7.5米宽车道 + 宽敞人行道",
    ru: "Дорога 7.5 м с широким тротуаром",
    ko: "7.5m 넓은 차도 및 보도 완비",
    ja: "幅7.5m道路＋広い歩道"
  },
  "Đường 5.5m ô tô tránh": {
    en: "5.5m Two-Way Car Road",
    zh: "5.5米双车会车道路",
    ru: "Дорога 5.5 м (разъезд двух авто)",
    ko: "5.5m 차량 교행 가능 도로",
    ja: "幅5.5m車すれ違い可能道路"
  },
  "Kiệt ô tô 4m": {
    en: "4m Car-Accessible Lane",
    zh: "4米宽可进汽车安静巷道",
    ru: "Тихий переулок 4 м (заезд авто)",
    ko: "4m 차량 진입 가능 조용한 골목",
    ja: "幅4m車進入可能な路地"
  },
  "Kiệt xe máy 3m": {
    en: "Quiet 3m Residential Lane",
    zh: "3米安静住宅巷道（摩托车通行）",
    ru: "Тихий жилой переулок 3 м",
    ko: "조용한 3m 주택가 골목",
    ja: "静かな幅3m住宅路地"
  },

  // Pool & Garden Presets
  "Hồ bơi riêng muối khoáng": {
    en: "Private Saltwater Pool",
    zh: "私家矿物质盐水泳池",
    ru: "Собственный бассейн с морской солью",
    ko: "전용 해수 미네랄 수영장",
    ja: "専用ミネラル塩水プール"
  },
  "Hồ bơi riêng + Sân BBQ": {
    en: "Private Pool + BBQ Patio",
    zh: "私家泳池 + 户外 BBQ 庭院",
    ru: "Личный бассейн + зона BBQ",
    ko: "개인 수영장 + 야외 BBQ 가든",
    ja: "専用プール＋BBQガーデン"
  },
  "Bao vệ sinh hồ bơi tuần": {
    en: "Weekly Pool Maintenance Included",
    zh: "包含每周泳池维护清洁",
    ru: "Чистка бассейна раз в неделю включена",
    ko: "주간 수영장 관리·청소 포함",
    ja: "週1回プール清掃・管理込み"
  },
  "Biệt thự sân vườn": {
    en: "Tropical Garden Villa",
    zh: "私家热带花园别墅",
    ru: "Вилла с тропическим садом",
    ko: "프라이빗 정원 빌라",
    ja: "プライベートガーデン付きヴィラ"
  },
  "Hồ bơi riêng trên cao": {
    en: "Private Sky Pool",
    zh: "高空私家泳池",
    ru: "Личный бассейн на высоте",
    ko: "프라이빗 스카이 풀",
    ja: "プライベートスカイプール"
  },
  "Terrace ngắm pháo hoa": {
    en: "Fireworks-View Sky Terrace",
    zh: "烟花江景露台",
    ru: "Терраса с видом на салюты",
    ko: "불꽃축제 조망 루프탑 테라스",
    ja: "花火大会を望むスカイテラス"
  },
  "Hồ bơi vô cực tòa nhà": {
    en: "Building Infinity Pool",
    zh: "大楼无边际泳池",
    ru: "Инфинити-бассейн комплекса",
    ko: "단지 인피니티 풀 이용",
    ja: "館内インフィニティプール"
  },

  // Management Fee Presets
  "Đã bao gồm": {
    en: "Included in Rent",
    zh: "已包含在租金内",
    ru: "Включено в аренду",
    ko: "임대료에 포함됨",
    ja: "家賃に込み"
  },
  "Đã bao gồm phí quản lý": {
    en: "Management Fee Included",
    zh: "已包含大楼物业管理费",
    ru: "Обслуживание ЖК включено",
    ko: "건물 관리비 포함",
    ja: "管理費込み"
  },
  "Chưa bao gồm": {
    en: "Paid Separately",
    zh: "不含（另计）",
    ru: "Оплачивается отдельно",
    ko: "별도 부과",
    ja: "別途精算"
  },
  "Miễn phí năm đầu": {
    en: "Free First Year",
    zh: "首年免物业费",
    ru: "Первый год бесплатно",
    ko: "첫 1년 무료",
    ja: "初年度無料"
  },
  "Kèm ô đỗ ô tô hầm": {
    en: "Includes Reserved Basement Car Slot",
    zh: "含专属地下汽车车位",
    ru: "Включает личное машиноместо",
    ko: "지하 전용 주차 구획 포함",
    ja: "地下専用車庫枠付き"
  },

  // Pet Policy & Work Setup
  "Thương lượng với chủ nhà": {
    en: "Negotiable with landlord",
    zh: "可与房东协商",
    ru: "По согласованию с владельцем",
    ko: "집주인과 협의 가능",
    ja: "オーナーと応相談"
  },
  "Thương lượng (Cho phép thú cưng nhỏ)": {
    en: "Negotiable (Small pets allowed)",
    zh: "可协商（允许小型宠物）",
    ru: "По согласованию (мелкие питомцы)",
    ko: "협의 가능 (소형 반려동물 허용)",
    ja: "応相談（小型ペット可）"
  },
  "Thương lượng (Hỏi chuyên viên)": {
    en: "Case-by-Case (Ask Advisor)",
    zh: "视情况协商（请咨询顾问）",
    ru: "По согласованию (уточняйте)",
    ko: "케이스별 협의 가능",
    ja: "個別相談可"
  },
  "Cho phép thú cưng nhỏ": {
    en: "Small pets allowed",
    zh: "允许小型宠物",
    ru: "Можно с небольшими питомцами",
    ko: "소형 반려동물 가능",
    ja: "小型ペット可"
  },
  "Cho nuôi thú cưng nhỏ": {
    en: "Small pets allowed",
    zh: "允许小型宠物",
    ru: "Можно с небольшими питомцами",
    ko: "소형 반려동물 가능",
    ja: "小型ペット可"
  },
  "Không thú cưng": {
    en: "No Pets Allowed",
    zh: "不可养宠物",
    ru: "Без животных",
    ko: "반려동물 불가",
    ja: "ペット不可"
  },
  "ok": {
    en: "Pets Welcome",
    zh: "允许饲养宠物",
    ru: "Можно с питомцами",
    ko: "반려동물 동반 가능",
    ja: "ペット相談・飼育可"
  },
  "Bàn làm việc riêng + Cáp quang 300Mbps": {
    en: "Dedicated Work Desk + 300Mbps Fiber",
    zh: "独立办公桌 + 300Mbps 光纤网络",
    ru: "Рабочий стол + оптоволокно 300 Мбит/с",
    ko: "전용 업무 데스크 + 300Mbps 광랜",
    ja: "専用ワークデスク＋光回線300Mbps"
  },
  "Bàn làm việc cạnh kính lớn + Cáp quang 300Mbps": {
    en: "Window-side Work Desk + 300Mbps Fiber",
    zh: "落地窗景办公桌 + 300Mbps 光纤",
    ru: "Рабочий стол у окна + оптоволокно 300 Мбит/с",
    ko: "통창 뷰 업무 데스크 + 300Mbps 광랜",
    ja: "窓際ワークデスク＋光回線300Mbps"
  },

  // Tags (100% Idiomatic 6-Language)
  "Giờ giấc tự do": {
    en: "24/7 Flexible Access",
    zh: "24小时出入自由",
    ru: "Свободный вход 24/7",
    ko: "24시간 출입 자유",
    ja: "24時間出入り自由"
  },
  "Máy giặt riêng": {
    en: "Private Washer",
    zh: "独立洗衣机",
    ru: "Своя стиральная машина",
    ko: "개별 세탁기",
    ja: "専用洗濯機"
  },
  "Máy giặt sấy": {
    en: "Washer & Dryer",
    zh: "洗烘一体机",
    ru: "Стиральная и сушильная машина",
    ko: "세탁·건조기 완비",
    ja: "洗濯乾燥機"
  },
  "Wi-Fi miễn phí": {
    en: "Free High-Speed Wi-Fi",
    zh: "免费高速 Wi-Fi",
    ru: "Бесплатный Wi-Fi",
    ko: "무료 고속 Wi-Fi",
    ja: "無料高速Wi-Fi"
  },
  "Thang máy": {
    en: "Elevator",
    zh: "电梯",
    ru: "Лифт",
    ko: "엘리베이터",
    ja: "エレベーター"
  },
  "Dọn phòng tuần": {
    en: "Weekly Cleaning",
    zh: "每周保洁服务",
    ru: "Еженедельная уборка",
    ko: "주간 청소 서비스",
    ja: "週1回清掃サービス"
  },
  "An ninh 24/7": {
    en: "24/7 Security",
    zh: "24/7 安保监控",
    ru: "Охрана 24/7",
    ko: "24시간 보안",
    ja: "24時間セキュリティ"
  },
  "Nhà nguyên căn": {
    en: "Private Whole House",
    zh: "独栋整租住宅",
    ru: "Отдельный дом целиком",
    ko: "단독주택 전체 임대",
    ja: "一軒家まるごと賃貸"
  },
  "Sân thượng": {
    en: "Rooftop Terrace",
    zh: "屋顶露台",
    ru: "Терраса на крыше",
    ko: "루프탑 테라스",
    ja: "屋上テラス"
  },
  "Sân vườn": {
    en: "Private Garden",
    zh: "私家花园",
    ru: "Собственный сад",
    ko: "개인 정원",
    ja: "専用ガーデン"
  },
  "Sân vườn BBQ": {
    en: "BBQ Garden",
    zh: "户外 BBQ 花园",
    ru: "Сад с зоной BBQ",
    ko: "BBQ 가든",
    ja: "BBQガーデン"
  },
  "Phù hợp mở VP": {
    en: "Office-Friendly",
    zh: "适合办公注册",
    ru: "Подходит под офис",
    ko: "오피스 겸용 적합",
    ja: "オフィス利用最適"
  },
  "Khu dân trí yên tĩnh": {
    en: "Quiet Residential Zone",
    zh: "安静高品质住宅区",
    ru: "Тихий жилой квартал",
    ko: "조용한 고급 주거지",
    ja: "閑静な住宅街"
  },
  "Hồ bơi riêng": {
    en: "Private Pool",
    zh: "私家泳池",
    ru: "Личный бассейн",
    ko: "전용 개인 수영장",
    ja: "プライベートプール"
  },
  "Ban công panorama": {
    en: "Panoramic Balcony",
    zh: "全景大阳台",
    ru: "Панорамный балкон",
    ko: "파노라마 발코니",
    ja: "パノラマバルコニー"
  },
  "View sông Hàn": {
    en: "Han River View",
    zh: "韩江景观",
    ru: "Вид на реку Хан",
    ko: "한강 뷰",
    ja: "ハン川ビュー"
  },
  "Gần biển": {
    en: "Near Beach",
    zh: "靠近海滩",
    ru: "Рядом с пляжем",
    ko: "해변 근처",
    ja: "ビーチ近く"
  },
  "Hồ bơi vô cực": {
    en: "Infinity Pool",
    zh: "无边泳池",
    ru: "Инфинити-бассейн",
    ko: "인피니티 풀",
    ja: "インフィニティプール"
  },
  "Bàn làm việc": {
    en: "Work Desk",
    zh: "独立办公桌",
    ru: "Рабочий стол",
    ko: "업무용 데스크",
    ja: "ワークデスク"
  },
  "Điện EVN": {
    en: "State EVN Rate",
    zh: "国家电网电价",
    ru: "Гос. тариф EVN",
    ko: "국가 전력 요금",
    ja: "国営EVN電気料金"
  },
  "Chỗ đỗ ô tô": {
    en: "Car Parking",
    zh: "汽车停车位",
    ru: "Парковка для авто",
    ko: "자동차 주차 가능",
    ja: "駐車場あり"
  },
  "Máy giặt": {
    en: "Washing Machine",
    zh: "洗衣机",
    ru: "Стиральная машина",
    ko: "세탁기",
    ja: "洗濯機"
  },
  "Ban công": {
    en: "Private Balcony",
    zh: "独立阳台",
    ru: "Балкон",
    ko: "발코니",
    ja: "バルコニー"
  },
  "Gym": {
    en: "Fitness Gym",
    zh: "健身房",
    ru: "Тренажерный зал",
    ko: "피트니스 짐",
    ja: "フィットネスジム"
  },
  "Thú cưng": {
    en: "Pet Friendly",
    zh: "允许宠物",
    ru: "Можно с питомцами",
    ko: "반려동물 가능",
    ja: "ペット可"
  },
  "Biệt thự": {
    en: "Private Villa",
    zh: "独栋别墅",
    ru: "Вилла",
    ko: "풀빌라",
    ja: "ヴィラ"
  },
  "Penthouse": {
    en: "Penthouse",
    zh: "顶层豪宅",
    ru: "Пентхаус",
    ko: "펜트하우스",
    ja: "ペントハウス"
  }
};

function lookupGlossary(text, targetLang) {
  const clean = String(text || "").trim();
  if (!clean) return "";
  return BUILTIN_GLOSSARY[clean]?.[targetLang] || null;
}

async function fetchGoogleTranslate(rawText, targetLang) {
  const tl = GOOGLE_LANG_MAP[targetLang];
  const text = preprocessVietnameseRealEstateText(rawText);
  if (!tl || !text || !text.trim()) return text;
  if (isTestFixtureEnvironment()) return null;

  const hasViChars = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(text);
  const sl = hasViChars ? "vi" : "auto";

  // Provider 1: Google Translate gtx
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetch(url, {
      method: "GET",
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
      signal: AbortSignal.timeout(4500)
    });
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json) && Array.isArray(json[0])) {
        const translated = json[0].map((part) => (Array.isArray(part) ? part[0] : "")).join("").trim();
        if (translated) return translated;
      }
    }
  } catch {
    // Fall through to Provider 2
  }

  // Provider 2: Google Translate dict-chrome-ex endpoint
  try {
    const url2 = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${sl}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(text)}`;
    const res2 = await fetch(url2, {
      method: "GET",
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(4500)
    });
    if (res2.ok) {
      const json2 = await res2.json();
      const first = Array.isArray(json2) ? (Array.isArray(json2[0]) ? json2[0][0] : json2[0]) : null;
      if (typeof first === "string" && first.trim()) return first.trim();
    }
  } catch {
    // Fall through to Provider 3
  }

  // Provider 3: MyMemory free translation API fallback
  try {
    if (text.length <= 480) {
      const mmPair = `${sl === "auto" ? "vi" : sl}|${tl}`;
      const url3 = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(mmPair)}`;
      const res3 = await fetch(url3, { signal: AbortSignal.timeout(4500) });
      if (res3.ok) {
        const json3 = await res3.json();
        const out = String(json3?.responseData?.translatedText || "").trim();
        if (out && out !== text && !/MYMEMORY WARNING/i.test(out)) return out;
      }
    }
  } catch {
    // Graceful fallback
  }

  return null;
}

async function translateBatch(items, targetLang) {
  if (!TARGET_LANGS.includes(targetLang) || !Array.isArray(items) || items.length === 0) {
    return items || [];
  }

  const results = new Array(items.length);
  const toTranslate = [];

  for (let i = 0; i < items.length; i++) {
    const raw = String(items[i] ?? "").trim();
    if (!raw) {
      results[i] = "";
      continue;
    }
    const glossary = lookupGlossary(raw, targetLang);
    if (glossary) {
      results[i] = glossary;
      continue;
    }
    const cacheKey = `${targetLang}::${raw}`;
    if (translationCache.has(cacheKey)) {
      results[i] = translationCache.get(cacheKey);
      continue;
    }
    toTranslate.push({ index: i, text: raw, cacheKey });
  }

  if (toTranslate.length === 0 || isTestFixtureEnvironment()) {
    for (const item of toTranslate) {
      results[item.index] = item.text;
    }
    return results;
  }

  const chunks = [];
  let currentChunk = [];
  let currentLen = 0;
  for (const item of toTranslate) {
    if (currentChunk.length > 0 && currentLen + item.text.length + SEPARATOR.length > 1400) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentLen = 0;
    }
    currentChunk.push(item);
    currentLen += item.text.length + SEPARATOR.length;
  }
  if (currentChunk.length > 0) chunks.push(currentChunk);

  await Promise.all(
    chunks.map(async (chunk) => {
      if (chunk.length === 1) {
        const translated = await fetchGoogleTranslate(chunk[0].text, targetLang);
        const finalVal = translated ?? chunk[0].text;
        if (translated !== null) setCache(chunk[0].cacheKey, finalVal);
        results[chunk[0].index] = finalVal;
        return;
      }

      const joined = chunk.map((c) => c.text).join(SEPARATOR);
      const translatedJoined = await fetchGoogleTranslate(joined, targetLang);
      const parts = translatedJoined ? translatedJoined.split(/\s*<<<\s*KIN_TR_SEP\s*>>>\s*/i) : null;

      if (parts && parts.length === chunk.length) {
        for (let j = 0; j < chunk.length; j++) {
          const val = parts[j].trim() || chunk[j].text;
          setCache(chunk[j].cacheKey, val);
          results[chunk[j].index] = val;
        }
      } else {
        await Promise.all(
          chunk.map(async (item) => {
            const single = await fetchGoogleTranslate(item.text, targetLang);
            const finalVal = single ?? item.text;
            if (single !== null) setCache(item.cacheKey, finalVal);
            results[item.index] = finalVal;
          })
        );
      }
    })
  );

  return results;
}

function needsTranslation(obj, lang) {
  if (!obj || typeof obj !== "object") return false;
  const vi = String(obj.vi || "").trim();
  const cur = String(obj[lang] || "").trim();
  if (!vi) return false;
  return !cur || cur === vi;
}

async function translateApartmentForLanguage(apartment, targetLang) {
  if (!apartment || !TARGET_LANGS.includes(targetLang) || isTestFixtureEnvironment()) {
    return apartment;
  }

  const viTitle = typeof apartment.title === "string" ? apartment.title : apartment.title?.vi || "";
  const viNotes =
    typeof apartment.architecturalNotes === "string"
      ? apartment.architecturalNotes
      : apartment.architecturalNotes?.vi || "";

  const existingTr = apartment.translations?.[targetLang] || {};
  const entries = [];
  const pushField = (key, value) => {
    const str = String(value || "").trim();
    if (str) entries.push({ key, value: str });
  };

  if (!existingTr.__done && (needsTranslation(apartment.title, targetLang) || typeof apartment.title === "string")) {
    pushField("title", viTitle);
  }
  if (!existingTr.__done && (needsTranslation(apartment.architecturalNotes, targetLang) || typeof apartment.architecturalNotes === "string")) {
    pushField("architecturalNotes", viNotes);
  }

  for (const field of SCALAR_TRANSLATABLE_FIELDS) {
    if (apartment[field] && !existingTr[field]) {
      pushField(field, apartment[field]);
    }
  }

  const tags = Array.isArray(apartment.tags) ? apartment.tags.filter(Boolean) : [];
  const needTags = tags.length > 0 && (!Array.isArray(existingTr.tags) || existingTr.tags.length !== tags.length);
  if (needTags) {
    tags.forEach((tag, idx) => pushField(`tag:${idx}`, tag));
  }

  if (entries.length === 0) return apartment;

  const translatedValues = await translateBatch(
    entries.map((e) => e.value),
    targetLang
  );

  const nextTitle =
    typeof apartment.title === "object" && apartment.title !== null
      ? { ...apartment.title }
      : { vi: viTitle };
  const nextNotes =
    typeof apartment.architecturalNotes === "object" && apartment.architecturalNotes !== null
      ? { ...apartment.architecturalNotes }
      : { vi: viNotes };
  const nextLangTr = { ...existingTr, __done: true };
  const nextTags = needTags ? [...tags] : existingTr.tags;

  entries.forEach((entry, idx) => {
    const val = translatedValues[idx] || entry.value;
    if (entry.key === "title") {
      nextTitle[targetLang] = val;
    } else if (entry.key === "architecturalNotes") {
      nextNotes[targetLang] = val;
    } else if (entry.key.startsWith("tag:")) {
      const tagIdx = Number(entry.key.slice(4));
      nextTags[tagIdx] = val;
    } else {
      nextLangTr[entry.key] = val;
    }
  });

  if (needTags) nextLangTr.tags = nextTags;

  return {
    ...apartment,
    title: nextTitle,
    architecturalNotes: nextNotes,
    translations: {
      ...(apartment.translations || {}),
      [targetLang]: nextLangTr
    }
  };
}

async function translateApartmentAllLanguages(apartment) {
  if (!apartment || isTestFixtureEnvironment()) return apartment;
  const results = await Promise.all(
    TARGET_LANGS.map((lang) => translateApartmentForLanguage(apartment, lang))
  );

  const mergedTitle =
    typeof apartment.title === "object" && apartment.title !== null ? { ...apartment.title } : { vi: String(apartment.title || "") };
  const mergedNotes =
    typeof apartment.architecturalNotes === "object" && apartment.architecturalNotes !== null
      ? { ...apartment.architecturalNotes }
      : { vi: String(apartment.architecturalNotes || "") };
  const mergedTranslations = { ...(apartment.translations || {}) };

  results.forEach((res, idx) => {
    const lang = TARGET_LANGS[idx];
    if (res?.title?.[lang]) mergedTitle[lang] = res.title[lang];
    if (res?.architecturalNotes?.[lang]) mergedNotes[lang] = res.architecturalNotes[lang];
    if (res?.translations?.[lang]) mergedTranslations[lang] = res.translations[lang];
  });

  return {
    ...apartment,
    title: mergedTitle,
    architecturalNotes: mergedNotes,
    translations: mergedTranslations
  };
}

module.exports = {
  TARGET_LANGS,
  SCALAR_TRANSLATABLE_FIELDS,
  BUILTIN_GLOSSARY,
  preprocessVietnameseRealEstateText,
  translateBatch,
  translateApartmentForLanguage,
  translateApartmentAllLanguages
};
