import { isFactKey, missingRequired, specOf, validateValue } from "@serendipity/profile";
import type { FactKey, Facts, Proposal, Weekday } from "@serendipity/profile";
import { redactText } from "@serendipity/redact";

import { SUBTEXT_AXES } from "./types.js";
import type { SubtextAxis, SubtextInsight } from "./types.js";

export const EXTERNAL_IMPORT_VERSION = "byo-ai-v2";

export const EXTERNAL_IMPORT_EXPECTED_KEYS: readonly FactKey[] = [
  "self.city_region",
  "self.gender",
  "seeking.genders",
  "self.birth_year",
  "self.relationship_goal",
  "seeking.relationship_goals",
  "self.availability",
  "seeking.age_range",
  "date.budget_per_person",
  "self.interests",
  "self.communication_style",
  "self.lifestyle",
  "self.social_energy",
  "self.drinking",
  "self.smoking",
  "self.family_plans",
  "self.attachment_style",
  "self.conflict_repair",
  "self.conversation_depth",
  "self.novelty_drive",
  "seeking.interests",
  "seeking.communication_style",
  "seeking.dealbreakers",
  "date.cuisines",
  "date.atmosphere",
];

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const REGIONS: readonly (readonly [RegExp, string])[] = [
  [/\b([A-Z]{2,4}_[A-Z0-9_]{2,16})\b/, "$1"],
  [/广州|天河|越秀|海珠|珠江新城|\bguangzhou\b/i, "GZ_CORE"],
  [/上海|静安|徐汇|黄浦|浦东|\bshanghai\b/i, "SH_CORE"],
  [/北京|朝阳|海淀|东城|西城|\bbeijing\b/i, "BJ_CORE"],
  [/深圳|南山|福田|罗湖|\bshenzhen\b/i, "SZ_CORE"],
  [/杭州|西湖|滨江|余杭|\bhangzhou\b/i, "HZ_CORE"],
  [/成都|锦江|武侯|高新|\bchengdu\b/i, "CD_CORE"],
  [/纽约|\bnew york\b|\bnyc\b|\bmanhattan\b|\bbrooklyn\b/i, "US_NYC"],
  [
    /硅谷|帕罗奥图|斯坦福|山景城|门洛帕克|桑尼维尔|库比蒂诺|圣何塞|\bsilicon valley\b|\bpalo alto\b|\bmenlo park\b|\bstanford\b|\bmountain view\b|\blos altos\b|\bsunnyvale\b|\bcupertino\b|\bsan jose\b|\bsanta clara\b|\bpeninsula\b/i,
    "US_SV",
  ],
  [/旧金山|三藩|\bsan francisco\b|\bbay area\b|\bsf\b/i, "US_SF"],
  [/洛杉矶|\blos angeles\b|\bsanta monica\b|\bla\b/i, "US_LA"],
  [/西雅图|\bseattle\b|\bbellevue\b/i, "US_SEA"],
  [/波士顿|\bboston\b|\bcambridge\b/i, "US_BOS"],
  [/多伦多|\btoronto\b|\bgta\b/i, "CA_TOR"],
  [/温哥华|\bvancouver\b/i, "CA_VAN"],
];

const GOALS: readonly (readonly [RegExp, string])[] = [
  [
    /长期|稳定|结婚|认真|走下去|伴侣|\blong[- ]?term\b|\bserious relationship\b|\blife partner\b/i,
    "long_term",
  ],
  [
    /开放|顺其自然|慢慢了解|看缘分|先接触|\bopen to long[- ]?term\b|\bsee where it goes\b/i,
    "open_to_long_term",
  ],
  [/轻松|随便聊聊|约会|不设限|先见见|\bcasual\b/i, "casual_dating"],
  [/不确定|还没想好|看感觉|\bunsure\b|\bfiguring it out\b/i, "unsure"],
];

const INTEREST_WORDS: readonly (readonly [RegExp, string])[] = [
  [/咖啡|cafe|coffee/i, "coffee"],
  [/电影|cinema|film|movie/i, "cinema"],
  [/徒步|爬山|hiking|outdoors/i, "hiking"],
  [/摄影|拍照|photo/i, "photography"],
  [/阅读|读书|看书|reading|books/i, "reading"],
  [/音乐|live|爵士|concert|jazz|music/i, "music"],
  [/看展|美术馆|艺术|exhibition|museum|gallery|art/i, "art"],
  [/美食|探店|做饭|烘焙|food|cooking|baking/i, "cooking"],
  [/旅行|旅游|travel/i, "travel"],
  [/运动|健身|跑步|瑜伽|网球|羽毛球|fitness|running|yoga|tennis/i, "fitness"],
  [/猫|狗|宠物|cat|dog|pet/i, "pets"],
];

const COMM_WORDS: readonly (readonly [RegExp, string])[] = [
  [/真诚|直接|坦诚|\bdirect\b|\bhonest\b/i, "direct"],
  [/温柔|体贴|共情|倾听|\bempathetic\b|\bwarm\b|\bgentle\b/i, "warm"],
  [/深度|思考|慢热|\bthoughtful\b|\bdeep\b/i, "thoughtful"],
  [/幽默|风趣|轻松|\bplayful\b|\bwitty\b|\bhumor/i, "playful"],
];

const LIFESTYLE_WORDS: readonly (readonly [RegExp, string])[] = [
  [/早起|晨型|\bearly[_ ]?riser\b|\bmorning person\b/i, "early_riser"],
  [/宅|居家|\bhomebody\b/i, "homebody"],
  [/规律|自律|\bactive\b|\bhealthy\b/i, "active_routine"],
  [/慢生活|松弛|\bslow[_ ]?living\b/i, "slow_living"],
];

const CUISINE_WORDS: readonly (readonly [RegExp, string])[] = [
  [/粤菜|茶餐厅|早茶|\bcantonese\b|\bdim sum\b/i, "cantonese"],
  [/日料|日本|寿司|居酒屋|\bjapanese\b|\bsushi\b/i, "japanese"],
  [/川菜|湘菜|辣|火锅|\bsichuan\b|\bhotpot\b/i, "sichuan"],
  [/西餐|意餐|法餐|bistro|牛排|\bwestern\b|\bitalian\b|\bfrench\b|\bmediterranean\b/i, "western"],
  [/东南亚|泰餐|越南|\bthai\b|\bvietnamese\b/i, "southeast_asian"],
  [/江浙|本帮|淮扬/, "jiangzhe"],
  [/咖啡|甜品|下午茶|\bcafe\b|\bdessert\b|\btea\b/i, "cafe_dessert"],
];

const TASTE_WORDS: readonly (readonly [RegExp, string])[] = [
  [/清淡|少油|少盐|\blight\b/i, "light"],
  [/温和|不辣|\bmild\b/i, "mild"],
  [/微辣|中辣|爱吃辣|吃辣|\bspicy\b/i, "spicy"],
  [/甜|甜口|\bsweet\b/i, "sweet"],
  [/酸|酸爽|\bsour\b/i, "sour"],
  [/咸鲜|鲜|浓油|\bsavory\b|\bumami\b/i, "savory"],
];

const ATMOSPHERE_WORDS: readonly (readonly [RegExp, string])[] = [
  [/安静|说话|聊天|\bquiet\b|\bcalm\b/i, "quiet"],
  [/温馨|舒服|小馆|松弛|\bcozy\b/i, "cozy"],
  [/热闹|烟火气|微醺|\blively\b/i, "lively"],
  [/户外|露台|花园|\boutdoor\b|\bpatio\b/i, "outdoor"],
  [/精致|氛围感|仪式感|\belegant\b/i, "elegant"],
  [/随意|休闲|轻松|\bcasual\b/i, "casual"],
];

const DIETARY_WORDS: readonly (readonly [RegExp, string])[] = [
  [/纯素|\bvegan\b/i, "vegan"],
  [/素食|吃素|\bvegetarian\b/i, "vegetarian"],
  [/清真|\bhalal\b/i, "halal"],
  [/犹太洁食|\bkosher\b/i, "kosher"],
  [/不吃猪肉|无猪|\bno pork\b/i, "no_pork"],
  [/不吃牛肉|无牛|\bno beef\b/i, "no_beef"],
  [/不喝酒|戒酒|无酒精|\bno alcohol\b|\bsober\b/i, "no_alcohol"],
  [/花生过敏|坚果过敏|\bnut allergy\b/i, "nut_allergy"],
  [/海鲜过敏|\bseafood allergy\b/i, "seafood_allergy"],
  [/贝类过敏|虾蟹过敏|\bshellfish allergy\b/i, "shellfish_allergy"],
  [/乳糖不耐|不喝牛奶|\blactose[- ]?free\b/i, "lactose_free"],
  [/无麸质|麸质|\bgluten[- ]?free\b/i, "gluten_free"],
  [/蛋过敏|不吃鸡蛋|\begg allergy\b/i, "egg_allergy"],
];

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function toHHMM(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function normalizeCandidateValue(key: FactKey, rawValue: unknown): unknown {
  const spec = specOf(key);
  if (spec.value.kind === "weighted_tags" && Array.isArray(rawValue)) {
    return rawValue.map((item: unknown) =>
      typeof item === "string" ? { tag: item.trim().toLowerCase(), weight: 2 } : item,
    );
  }
  if (spec.value.kind === "tags" && Array.isArray(rawValue)) {
    return rawValue.map((item: unknown) =>
      typeof item === "string"
        ? item
            .trim()
            .toLowerCase()
            .replace(/[\s-]+/g, "_")
        : item,
    );
  }
  if (spec.value.kind === "weekly_windows" && Array.isArray(rawValue)) {
    const safeWindows: { day: string; from: string; to: string }[] = [];
    for (const item of rawValue as unknown[]) {
      if (!isPlainRecord(item)) continue;
      const day = item["day"];
      const from = item["from"];
      const to = item["to"];
      if (
        typeof day !== "string" ||
        typeof from !== "string" ||
        typeof to !== "string" ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(from) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(to)
      ) {
        continue;
      }
      const fromMin = Math.max(600, Number(from.slice(0, 2)) * 60 + Number(from.slice(3)));
      const toMin = Math.min(1290, Number(to.slice(0, 2)) * 60 + Number(to.slice(3)));
      if (fromMin + 60 <= toMin) {
        safeWindows.push({ day: day.toLowerCase(), from: toHHMM(fromMin), to: toHHMM(toMin) });
      }
    }
    return safeWindows;
  }
  return rawValue;
}

/**
 * Validates and cleans untrusted model proposals so nothing invalid,
 * duplicated, or pre-confirmed ever enters the profile draft.
 */
export function sanitizeProposals(raw: unknown): Proposal[] {
  if (!Array.isArray(raw)) return [];
  const clean: Proposal[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (!isPlainRecord(item)) continue;
    const key = Object.hasOwn(item, "key") ? item["key"] : undefined;
    if (typeof key !== "string" || FORBIDDEN_KEYS.has(key) || !isFactKey(key) || seen.has(key)) {
      continue;
    }
    const spec = specOf(key);
    const normalizedInput = normalizeCandidateValue(key, item["value"]);
    const valueResult = validateValue(spec, normalizedInput);
    if (!valueResult.ok) continue;

    // Extractors may only propose explicit or inferred; sensitive facts are never inferred.
    const rawProvenance = Object.hasOwn(item, "provenance") ? item["provenance"] : undefined;
    const provenance =
      spec.consent !== undefined
        ? "explicit"
        : rawProvenance === "inferred"
          ? "inferred"
          : "explicit";
    const rawCertainty = Object.hasOwn(item, "certainty") ? item["certainty"] : undefined;
    const certainty =
      rawCertainty === "high" || rawCertainty === "medium" || rawCertainty === "low"
        ? rawCertainty
        : "medium";

    seen.add(key);
    clean.push({ key, value: valueResult.value, provenance, certainty });
  }
  return clean;
}

function parseWindows(
  text: string,
): { readonly day: Weekday; readonly from: string; readonly to: string }[] {
  const windows: { day: Weekday; from: string; to: string }[] = [];
  if (/周[一二三四]|\b工作日|平时晚上|下班后|\bweekday|\bwednesday|\bthursday/i.test(text)) {
    windows.push({ day: "wed", from: "18:30", to: "21:00" });
    windows.push({ day: "thu", from: "18:30", to: "21:00" });
  }
  if (/周五|礼拜五|\bfriday\b/i.test(text)) {
    windows.push({ day: "fri", from: "18:30", to: "21:30" });
  }
  if (/周六|周末|双休|\bsaturday\b|\bweekend/i.test(text)) {
    if (/上午|早上|\bmorning\b/i.test(text)) {
      windows.push({ day: "sat", from: "10:30", to: "13:00" });
    } else if (/下午|午后|\bafternoon\b/i.test(text)) {
      windows.push({ day: "sat", from: "14:00", to: "17:30" });
    } else if (/晚上|晚间|\bevening\b/i.test(text)) {
      windows.push({ day: "sat", from: "18:00", to: "21:00" });
    } else {
      windows.push({ day: "sat", from: "14:00", to: "20:30" });
    }
  }
  if (/周日|礼拜天|周末|双休|\bsunday\b|\bweekend/i.test(text)) {
    if (/下午|午后|\bafternoon\b/i.test(text)) {
      windows.push({ day: "sun", from: "14:00", to: "17:30" });
    } else if (/晚上|晚间|\bevening\b/i.test(text)) {
      windows.push({ day: "sun", from: "18:00", to: "21:00" });
    } else {
      windows.push({ day: "sun", from: "14:00", to: "20:30" });
    }
  }
  return windows;
}

function parseAgeRange(text: string): { min: number; max: number } | null {
  const pair = /(\d{2})\s*(?:[-~～到至]|\bto\b)\s*(\d{2})/i.exec(text);
  if (pair !== null) {
    const a = Number(pair[1]);
    const b = Number(pair[2]);
    const min = Math.max(18, Math.min(a, b));
    const max = Math.min(99, Math.max(a, b));
    if (min <= max) return { min, max };
  }
  if (/同龄|差不多|上下|\baround my age\b/i.test(text)) {
    return { min: 24, max: 32 };
  }
  return null;
}

function parseBudget(text: string): { currency: "CNY" | "USD" | "CAD"; max_minor: number } | null {
  const cadMatch = /(?:CA\$|CAD\s*)(\d{2,3})|(\d{2,3})\s*CAD\b/i.exec(text);
  if (cadMatch !== null) {
    const amount = Number(cadMatch[1] ?? cadMatch[2]);
    if (amount >= 10 && amount <= 1_000) return { currency: "CAD", max_minor: amount * 100 };
  }

  const usdRange = /\$\s*(\d{2,3})\s*(?:[-~to]+)\s*\$?\s*(\d{2,3})/i.exec(text);
  if (usdRange !== null) {
    const upper = Number(usdRange[2]);
    if (upper >= 10 && upper <= 1_000) return { currency: "USD", max_minor: upper * 100 };
  }
  const usdMatch = /(?:US\$|\$|USD\s*)(\d{2,3})\b|(\d{2,3})\s*(?:USD|dollars?)\b/i.exec(text);
  if (usdMatch !== null) {
    const amount = Number(usdMatch[1] ?? usdMatch[2]);
    if (amount >= 10 && amount <= 1_000) return { currency: "USD", max_minor: amount * 100 };
  }

  const rangeMatch = /(\d{2,4})\s*[-~～到至]\s*(\d{2,4})\s*(?:元|块|以内|左右|以下|rmb|cny)/i.exec(
    text,
  );
  if (rangeMatch !== null) {
    const upper = Number(rangeMatch[2]);
    if (upper >= 30 && upper <= 1000) return { currency: "CNY", max_minor: upper * 100 };
  }
  const singleMatch = /(\d{2,4})\s*(?:元|块|以内|左右|以下|rmb|cny)/i.exec(text);
  if (singleMatch !== null) {
    const amount = Number(singleMatch[1]);
    if (amount >= 30 && amount <= 1000) return { currency: "CNY", max_minor: amount * 100 };
  }
  if (/100|百元|平价|咖啡/.test(text) && /预算|人均|AA|消费|费用/.test(text)) {
    return { currency: "CNY", max_minor: 10_000 };
  }
  if (/200|两百/.test(text)) return { currency: "CNY", max_minor: 20_000 };
  if (/300|三百/.test(text)) return { currency: "CNY", max_minor: 30_000 };
  if (/500|五百/.test(text)) return { currency: "CNY", max_minor: 50_000 };
  return null;
}

function parseGenderAndSeeking(text: string): Proposal[] {
  const out: Proposal[] = [];
  if (/我是女生|我是女性|我性别女|\bi(?:'m| am) a woman\b|\bfemale\b/i.test(text)) {
    out.push({ key: "self.gender", value: "woman", provenance: "explicit", certainty: "high" });
  } else if (/我是男生|我是男性|我性别男|\bi(?:'m| am) a man\b|\bmale\b/i.test(text)) {
    out.push({ key: "self.gender", value: "man", provenance: "explicit", certainty: "high" });
  } else if (/非二元|\bnon[- ]?binary\b/i.test(text)) {
    out.push({
      key: "self.gender",
      value: "non_binary",
      provenance: "explicit",
      certainty: "high",
    });
  }

  if (/性别不限|男女都可|\bopen to all genders\b|\ball genders\b/i.test(text)) {
    out.push({
      key: "seeking.genders",
      value: ["woman", "man", "non_binary"],
      provenance: "explicit",
      certainty: "high",
    });
  } else if (
    /想找男生|找男朋友|喜欢男生|\blooking for (?:a )?man\b|\bseeking men\b|\bdate men\b/i.test(text)
  ) {
    out.push({
      key: "seeking.genders",
      value: ["man"],
      provenance: "explicit",
      certainty: "high",
    });
  } else if (
    /想找女生|找女朋友|喜欢女生|\blooking for (?:a )?woman\b|\bseeking women\b|\bdate women\b/i.test(
      text,
    )
  ) {
    out.push({
      key: "seeking.genders",
      value: ["woman"],
      provenance: "explicit",
      certainty: "high",
    });
  }
  return out;
}

function parseBirthYear(text: string): number | null {
  const yearMatch = /\b(19[4-9]\d|200[0-8])\s*(?:年(?:出生|生)?)?\b/.exec(text);
  if (yearMatch !== null && /出生|生于|\bborn\b|birth/i.test(text)) {
    return Number(yearMatch[1]);
  }
  const ageMatch = /(?:我今年|我|i(?:'m| am))\s*(\d{2})\s*(?:岁|years old|yo\b)/i.exec(text);
  if (ageMatch !== null) {
    const age = Number(ageMatch[1]);
    if (age >= 18 && age <= 90) return 2026 - age;
  }
  return null;
}

function collectMatches(text: string, table: readonly (readonly [RegExp, string])[]): string[] {
  const out: string[] = [];
  for (const [pattern, tag] of table) {
    if (pattern.test(text) && !out.includes(tag)) out.push(tag);
  }
  return out;
}

/**
 * Deterministic Chinese & English parser extracting validated profile proposals
 * from one user utterance.
 */
export function extractFactsFromText(text: string, expectedKey?: FactKey | null): Proposal[] {
  const raw: Proposal[] = [];
  const trimmed = text.trim();
  if (trimmed === "") return [];

  for (const [pattern, code] of REGIONS) {
    const m = pattern.exec(trimmed);
    if (m !== null) {
      raw.push({
        key: "self.city_region",
        value: code === "$1" ? m[1] : code,
        provenance: "explicit",
        certainty: "high",
      });
      break;
    }
  }

  raw.push(...parseGenderAndSeeking(trimmed));

  const birthYear = parseBirthYear(trimmed);
  if (birthYear !== null) {
    raw.push({
      key: "self.birth_year",
      value: birthYear,
      provenance: "explicit",
      certainty: "high",
    });
  }

  for (const [pattern, goal] of GOALS) {
    if (pattern.test(trimmed)) {
      raw.push({
        key: "self.relationship_goal",
        value: goal,
        provenance: "explicit",
        certainty: "high",
      });
      const seeking =
        goal === "long_term" || goal === "open_to_long_term"
          ? ["long_term", "open_to_long_term"]
          : [goal];
      raw.push({
        key: "seeking.relationship_goals",
        value: seeking,
        provenance: "explicit",
        certainty: "medium",
      });
      break;
    }
  }

  const windows = parseWindows(trimmed);
  if (windows.length > 0) {
    raw.push({
      key: "self.availability",
      value: windows,
      provenance: "explicit",
      certainty: "high",
    });
  }

  const age = parseAgeRange(trimmed);
  if (
    age !== null &&
    (expectedKey === "seeking.age_range" ||
      /岁|年龄|同龄|\bage|\byears?\b|\b\d{2}\s*to\s*\d{2}\b/i.test(trimmed))
  ) {
    raw.push({
      key: "seeking.age_range",
      value: age,
      provenance: "explicit",
      certainty: "high",
    });
  }

  const budget = parseBudget(trimmed);
  if (
    budget !== null &&
    (expectedKey === "date.budget_per_person" ||
      /元|块|预算|人均|AA|以内|左右|\$|usd|cad|budget|dollars?/i.test(trimmed))
  ) {
    raw.push({
      key: "date.budget_per_person",
      value: budget,
      provenance: "explicit",
      certainty: "high",
    });
  }

  if (/不抽烟|不吸烟|\bnever smoke|\bnon[- ]?smoker\b/i.test(trimmed)) {
    raw.push({ key: "self.smoking", value: "never", provenance: "explicit", certainty: "high" });
  }
  if (/小酌|偶尔喝酒|\bsocial drinker\b/i.test(trimmed)) {
    raw.push({
      key: "self.drinking",
      value: "social",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (/滴酒不沾|不喝酒|\bnever drink\b/i.test(trimmed)) {
    raw.push({ key: "self.drinking", value: "never", provenance: "explicit", certainty: "high" });
  }
  if (/慢热|安静一对一|深度交流|\bcalm\b|\bintimate\b|\bintrovert/i.test(trimmed)) {
    raw.push({
      key: "self.social_energy",
      value: "calm_intimate",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (/外向|高能量|爱社交|\bextrovert|\bhigh[- ]?energy\b/i.test(trimmed)) {
    raw.push({
      key: "self.social_energy",
      value: "high_energy",
      provenance: "explicit",
      certainty: "medium",
    });
  }

  if (/想要孩子|喜欢小孩|要孩子|\bwants?[ _-]?kids\b/i.test(trimmed)) {
    raw.push({
      key: "self.family_plans",
      value: "wants_kids",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (/丁克|不要孩子|不打算要孩子|\bno[ _-]?kids\b|\bchildfree\b/i.test(trimmed)) {
    raw.push({
      key: "self.family_plans",
      value: "no_kids",
      provenance: "explicit",
      certainty: "high",
    });
  } else if (/已有孩子|带着孩子|\bhas[ _-]?kids\b/i.test(trimmed)) {
    raw.push({
      key: "self.family_plans",
      value: "has_kids",
      provenance: "explicit",
      certainty: "high",
    });
  }

  if (/安全型|稳定踏实|有回应不内耗|\bsecure[ _-]?anchor\b|\bsecurely attached\b/i.test(trimmed)) {
    raw.push({
      key: "self.attachment_style",
      value: "secure_anchor",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (
    /渴望及时回应|怕冷落|需要确认感|主动靠近|\bwarm[ _-]?pursuer\b|\banxious[- ]?warm\b/i.test(
      trimmed,
    )
  ) {
    raw.push({
      key: "self.attachment_style",
      value: "warm_pursuer",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (/慢热谨慎|需要观察期|防备心|\bslow[ _-]?burn[ _-]?guarded\b/i.test(trimmed)) {
    raw.push({
      key: "self.attachment_style",
      value: "slow_burn_guarded",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (/独立空间|边界清晰|留白|\bcalm[ _-]?independent\b/i.test(trimmed)) {
    raw.push({
      key: "self.attachment_style",
      value: "calm_independent",
      provenance: "explicit",
      certainty: "medium",
    });
  }

  if (/当场说开|立刻沟通|不隔夜|\btalk[ _-]?now\b|\baddress immediately\b/i.test(trimmed)) {
    raw.push({
      key: "self.conflict_repair",
      value: "talk_now",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (
    /先冷静再聊|缓一缓再沟通|消化一下|\bpause[ _-]?then[ _-]?repair\b|\bcool down first\b/i.test(
      trimmed,
    )
  ) {
    raw.push({
      key: "self.conflict_repair",
      value: "pause_then_repair",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (/幽默化解|给个台阶|开个玩笑破冰|\bhumor[ _-]?bridge\b/i.test(trimmed)) {
    raw.push({
      key: "self.conflict_repair",
      value: "humor_bridge",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (
    /先给拥抱|温柔安抚|先确认爱意|\bgentle[ _-]?reassurance\b|\breassure first\b/i.test(trimmed)
  ) {
    raw.push({
      key: "self.conflict_repair",
      value: "gentle_reassurance",
      provenance: "explicit",
      certainty: "medium",
    });
  }

  if (
    /哲学|深度长谈|深夜长谈|灵魂共鸣|精神共鸣|人生议题|\bdeep[ _-]?philosophical\b|\bdeep talk/i.test(
      trimmed,
    )
  ) {
    raw.push({
      key: "self.conversation_depth",
      value: "deep_philosophical",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (/接梗|妙语|幽默机智|\bwitty[ _-]?playful\b|\bbanter\b/i.test(trimmed)) {
    raw.push({
      key: "self.conversation_depth",
      value: "witty_playful",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (
    /分享故事|讲生活细节|表达欲|\bwarm[ _-]?storyteller\b|\bstoryteller\b/i.test(trimmed)
  ) {
    raw.push({
      key: "self.conversation_depth",
      value: "warm_storyteller",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (
    /认真倾听|善于倾听|安静听对方说|\battentive[ _-]?listener\b|\bgood listener\b/i.test(trimmed)
  ) {
    raw.push({
      key: "self.conversation_depth",
      value: "attentive_listener",
      provenance: "explicit",
      certainty: "medium",
    });
  }

  if (/探索未知|说走就走|新鲜体验|\bexplorer\b|\bspontaneous adventure/i.test(trimmed)) {
    raw.push({
      key: "self.novelty_drive",
      value: "explorer",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (/舒适角落|安稳日常|熟悉的小店|\bcozy[ _-]?sanctuary\b/i.test(trimmed)) {
    raw.push({
      key: "self.novelty_drive",
      value: "cozy_sanctuary",
      provenance: "explicit",
      certainty: "medium",
    });
  } else if (/动静结合|平衡节奏|\bbalanced[ _-]?rhythm\b/i.test(trimmed)) {
    raw.push({
      key: "self.novelty_drive",
      value: "balanced_rhythm",
      provenance: "explicit",
      certainty: "medium",
    });
  }

  const interests = collectMatches(trimmed, INTEREST_WORDS);
  if (interests.length > 0) {
    raw.push({
      key: "self.interests",
      value: interests,
      provenance: "explicit",
      certainty: "medium",
    });
  }

  const comm = collectMatches(trimmed, COMM_WORDS);
  if (comm.length > 0) {
    raw.push({
      key: "self.communication_style",
      value: comm,
      provenance: "explicit",
      certainty: "medium",
    });
  }

  const lifestyle = collectMatches(trimmed, LIFESTYLE_WORDS);
  if (lifestyle.length > 0) {
    raw.push({
      key: "self.lifestyle",
      value: lifestyle,
      provenance: "explicit",
      certainty: "medium",
    });
  }

  const cuisines = collectMatches(trimmed, CUISINE_WORDS);
  if (cuisines.length > 0) {
    raw.push({
      key: "date.cuisines",
      value: cuisines.map((tag) => ({ tag, weight: 2 as const })),
      provenance: "explicit",
      certainty: "medium",
    });
  }

  const tastes = collectMatches(trimmed, TASTE_WORDS);
  if (tastes.length > 0) {
    raw.push({
      key: "date.tastes",
      value: tastes,
      provenance: "explicit",
      certainty: "medium",
    });
  }

  const atmospheres = collectMatches(trimmed, ATMOSPHERE_WORDS);
  if (atmospheres.length > 0) {
    raw.push({
      key: "date.atmosphere",
      value: atmospheres,
      provenance: "explicit",
      certainty: "medium",
    });
  }

  const dietary = collectMatches(trimmed, DIETARY_WORDS);
  if (dietary.length > 0) {
    raw.push({
      key: "date.dietary_restrictions",
      value: dietary,
      provenance: "explicit",
      certainty: "high",
    });
  }

  return sanitizeProposals(raw);
}

const VALID_SUBTEXT_AXES = new Set<string>(SUBTEXT_AXES);

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Sanitizes untrusted subtext insights from LLM / BYO-AI JSON, scrubbing any PII
 * and enforcing strict 8D latent axis & numeric bounds.
 */
export function sanitizeSubtextInsights(raw: unknown): SubtextInsight[] {
  if (!Array.isArray(raw)) return [];
  const out: SubtextInsight[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (!isPlainRecord(item)) continue;
    const axis = Object.hasOwn(item, "axis") ? item["axis"] : undefined;
    if (typeof axis !== "string" || !VALID_SUBTEXT_AXES.has(axis) || seen.has(axis)) continue;
    const rawObs =
      typeof item["observation"] === "string"
        ? item["observation"]
        : typeof item["summary"] === "string"
          ? item["summary"]
          : "";
    const observation = redactText(rawObs).trim().slice(0, 240);
    if (observation.length < 2) continue;

    const rawWeight =
      typeof item["signalWeight"] === "number"
        ? item["signalWeight"]
        : typeof item["signal_weight"] === "number"
          ? item["signal_weight"]
          : 0;
    const rawConf = typeof item["confidence"] === "number" ? item["confidence"] : 0.7;
    if (!Number.isFinite(rawWeight) || !Number.isFinite(rawConf)) continue;

    seen.add(axis);
    out.push({
      axis: axis as SubtextAxis,
      observation,
      signalWeight: Number(clamp(rawWeight, -1, 1).toFixed(4)),
      confidence: Number(clamp(rawConf, 0.05, 1).toFixed(4)),
    });
  }
  return out;
}

const SUBTEXT_PATTERNS: readonly {
  readonly pattern: RegExp;
  readonly axis: SubtextAxis;
  readonly observation: string;
  readonly observationEn: string;
  readonly signalWeight: number;
  readonly confidence: number;
}[] = [
  {
    pattern:
      /耗电|心累|讨厌寒暄|表面热闹|太吵|应付社交|\bdrained\b|\bsmall talk\b|\bexhausting\b|\boverwhelmed by crowds\b/i,
    axis: "social_energy",
    observation: "高频浅层寒暄容易消耗能量，在低噪音、一对一的真诚场域里更能自然舒展。",
    observationEn:
      "High-frequency shallow small talk drains energy; recharges best in calm, authentic one-on-one settings.",
    signalWeight: -0.78,
    confidence: 0.86,
  },
  {
    pattern:
      /回家路上更有能量|充满电|越聊越有精神|带我出去玩|\benergized\b|\blove lively\b|\blife of the party\b/i,
    axis: "social_energy",
    observation: "在轻松有活力的现实互动中容易快速充电并打开话题。",
    observationEn:
      "Recharges quickly and opens up naturally in lively, warm real-world interactions.",
    signalWeight: 0.68,
    confidence: 0.78,
  },
  {
    pattern:
      /冷暴力|冷战|突然失联|不回消息|被敷衍|回避冲突|\bsilent treatment\b|\bshut(?:s|ting)? down\b|\bghost|\bstonewall/i,
    axis: "attachment_security",
    observation: "对冷处理与回避型断联高度敏感，真正需要的是情绪稳定、不逃避沟通的安全底座。",
    observationEn:
      "Highly sensitive to stonewalling or ghosting; thrives with a steady, communicative secure anchor.",
    signalWeight: 0.88,
    confidence: 0.9,
  },
  {
    pattern:
      /先冷静|留点空间|别逼太紧|消化情绪|\bneed space\b|\bcool off\b|\bpause before talking\b/i,
    axis: "conflict_directness",
    observation: "面对摩擦需要短暂的情绪缓冲带，温和降速后再复盘比当场追问更有安全感。",
    observationEn:
      "Values a brief emotional buffer during friction; gentle de-escalation before repairing feels far safer.",
    signalWeight: -0.58,
    confidence: 0.83,
  },
  {
    pattern:
      /有话直说|坦诚说开|别藏着掖着|当面沟通|\baddress it directly\b|\bclear the air\b|\bhonest repair\b/i,
    axis: "conflict_directness",
    observation: "倾向用温和但坦诚的直接沟通化解误会，避免长期猜测与内耗。",
    observationEn:
      "Prefers warm, transparent direct repair to clear misunderstandings without guessing games.",
    signalWeight: 0.65,
    confidence: 0.82,
  },
  {
    pattern:
      /灵魂共鸣|深夜长谈|精神世界|不聊八卦|思想深度|\bdeep conversation\b|\bphilosophical\b|\bmeaningful talk\b/i,
    axis: "conversation_depth",
    observation: "渴望有思想纵深与真实脆弱感的深度对话，胜过标准化的条件盘点。",
    observationEn:
      "Craves meaningful philosophical depth and genuine vulnerability over surface checklist talk.",
    signalWeight: 0.85,
    confidence: 0.88,
  },
  {
    pattern:
      /好奇心|新视角|独立思考|看书看展聊观点|\bcurious\b|\bintellectual\b|\bnew perspectives\b/i,
    axis: "intellectual_curiosity",
    observation: "容易被保有好奇心、能带来不同认知视角的人持续吸引。",
    observationEn:
      "Consistently drawn to curious minds who bring fresh perspectives and independent thought.",
    signalWeight: 0.78,
    confidence: 0.82,
  },
  {
    pattern:
      /接得住梗|幽默化解|一起大笑|松弛好玩|\bwitty banter\b|\bmake each other laugh\b|\bplayful humor\b/i,
    axis: "humor_playfulness",
    observation: "把同频的松弛幽默视为亲密关系里的减震器。",
    observationEn: "Treats shared wit and easygoing humor as a vital shock absorber in intimacy.",
    signalWeight: 0.8,
    confidence: 0.84,
  },
  {
    pattern:
      /被接住|认真倾听|温柔体贴|情绪稳定|不评判|\bfelt heard\b|\bempathetic listener\b|\bemotionally warm\b/i,
    axis: "emotional_warmth",
    observation: "核心心动信号来自不带评判的温柔倾听与细腻共情。",
    observationEn:
      "Core chemistry spark comes from non-judgmental, attentive listening and steady warmth.",
    signalWeight: 0.84,
    confidence: 0.87,
  },
  {
    pattern:
      /说走就走|没去过的街区|新鲜感|未知冒险|\bspontaneous\b|\bunplanned\b|\bexplore new places\b/i,
    axis: "novelty_drive",
    observation: "共同探索陌生街区与新鲜体验时最容易产生心流连接。",
    observationEn:
      "Connects most effortlessly while exploring unfamiliar neighborhoods and spontaneous experiences.",
    signalWeight: 0.76,
    confidence: 0.82,
  },
  {
    pattern:
      /熟悉的角落|安安静静待着|毫不费力的沉默|舒服窝着|\bcomfortable silence\b|\bcozy routine\b|\bquiet weekend\b/i,
    axis: "novelty_drive",
    observation: "理想亲密感在于『即使不刻意找话题也毫不费力』的安稳日常。",
    observationEn:
      "Finds ideal intimacy in cozy, unhurried routines where even quiet silence feels effortless.",
    signalWeight: -0.7,
    confidence: 0.84,
  },
];

/**
 * Excavates implicit emotional & psychological subtext signals from projective
 * user stories or BYO-AI reflections, returning zero-PII 8D latent observations.
 */
export function extractSubtextInsights(rawText: string): SubtextInsight[] {
  const scrubbed = redactText(rawText).trim();
  if (scrubbed === "") return [];
  const hasCjk = /[\u4e00-\u9fff]/.test(scrubbed);
  const found: SubtextInsight[] = [];
  const seen = new Set<SubtextAxis>();

  for (const rule of SUBTEXT_PATTERNS) {
    if (!seen.has(rule.axis) && rule.pattern.test(scrubbed)) {
      seen.add(rule.axis);
      found.push({
        axis: rule.axis,
        observation: hasCjk ? rule.observation : rule.observationEn,
        signalWeight: rule.signalWeight,
        confidence: rule.confidence,
      });
    }
  }
  return found;
}

export interface ExternalImportPromptBundle {
  readonly version: string;
  readonly prompt_zh: string;
  readonly prompt_en: string;
  readonly expected_keys: readonly FactKey[];
}

export function buildExternalImportPrompt(): ExternalImportPromptBundle {
  return {
    version: EXTERNAL_IMPORT_VERSION,
    expected_keys: EXTERNAL_IMPORT_EXPECTED_KEYS,
    prompt_zh: [
      "请结合我们过往的所有对话，像一位敏锐且温柔的心理咨询师一样，为我生成一份用于「不期 Serendip」灵魂匹配的**零隐私深度匿名画像 JSON（byo-ai-v2）**。",
      "【苏格拉底潜台词洞察】除了显性条件外，请重点帮我挖掘我自己平时未必意识到的情感盲区：我的依恋安全底座（self.attachment_style）、遇到分歧时的修复习惯（self.conflict_repair）、最让我充电的对话深度（self.conversation_depth）、以及新鲜感与安稳感的平衡（self.novelty_drive），并在 subtext_insights 中提炼 2–4 条零隐私潜台词观察。",
      "【严格隐私红线】严禁包含真实姓名、手机号、微信号、邮箱、公司/学校名称、精确住址或任何他人隐私；所有标签仅使用英文小写枚举或 snake_case。",
      "【安全时段说明】不期仅安排 10:00–21:30 认证公共安全空间约会，self.availability 请控制在 10:00 至 21:30 之间。",
      "请只输出一个 ```json 代码块（不确定的字段直接省略）：",
      "```json",
      JSON.stringify(
        {
          "self.city_region": "GZ_CORE",
          "self.gender": "woman",
          "seeking.genders": ["man"],
          "self.birth_year": 1997,
          "self.relationship_goal": "long_term",
          "seeking.relationship_goals": ["long_term", "open_to_long_term"],
          "self.availability": [{ day: "sat", from: "14:00", to: "18:00" }],
          "seeking.age_range": { min: 26, max: 34 },
          "date.budget_per_person": { currency: "CNY", max_minor: 15000 },
          "self.interests": ["coffee", "art", "hiking"],
          "self.communication_style": ["thoughtful", "warm"],
          "self.lifestyle": ["early_riser", "slow_living"],
          "self.social_energy": "calm_intimate",
          "self.drinking": "social",
          "self.smoking": "never",
          "self.family_plans": "open",
          "self.attachment_style": "secure_anchor",
          "self.conflict_repair": "pause_then_repair",
          "self.conversation_depth": "deep_philosophical",
          "self.novelty_drive": "balanced_rhythm",
          "seeking.interests": [
            { tag: "coffee", weight: 2 },
            { tag: "reading", weight: 2 },
          ],
          "seeking.dealbreakers": ["heavy_smoker"],
          "date.atmosphere": ["quiet", "cozy"],
          aesthetic: "dusk_iris",
          subtext_insights: [
            {
              axis: "social_energy",
              observation: "表面能应付热闹社交，但真正充电需要低噪音、真诚的一对一深度交流。",
              signal_weight: -0.7,
              confidence: 0.85,
            },
            {
              axis: "attachment_security",
              observation: "在稳定有回应、不玩猜心游戏的关系里最能展现温柔幽默的一面。",
              signal_weight: 0.82,
              confidence: 0.88,
            },
          ],
        },
        null,
        2,
      ),
      "```",
    ].join("\n"),
    prompt_en: [
      "Based on our past conversations, act as a perceptive relationship psychologist and generate an **anonymous zero-PII deep dating portrait JSON (byo-ai-v2)** for Serendip.",
      "SOCRATIC BLIND-SPOT EXCAVATION: Beyond surface tags, infer my attachment security rhythm (self.attachment_style), how I repair friction under stress (self.conflict_repair), my natural conversational wavelength (self.conversation_depth), my novelty vs. sanctuary drive (self.novelty_drive), and 2–4 zero-PII `subtext_insights` where my true emotional needs may differ from superficial checklists.",
      "STRICT PRIVACY RULE: Do NOT include my real name, phone number, email, employer, school, street address, or private secrets. Use ONLY enum options and lowercase snake_case tags.",
      "SAFE HOURS RULE: Serendip schedules dates strictly in verified public spaces between 10:00 and 21:30 local time; keep self.availability within 10:00–21:30.",
      "Output ONLY a single ```json block using any applicable keys below (omit keys you are unsure about; regions include US_SV [Silicon Valley: Palo Alto / Menlo Park / Mountain View], US_SF [San Francisco], US_NYC, US_LA, US_SEA, US_BOS, CA_TOR, CA_VAN, GZ_CORE, SH_CORE, BJ_CORE, SZ_CORE; currencies: USD, CAD, CNY):",
      "```json",
      JSON.stringify(
        {
          "self.city_region": "US_SV",
          "self.gender": "man",
          "seeking.genders": ["woman"],
          "self.birth_year": 1996,
          "self.relationship_goal": "long_term",
          "seeking.relationship_goals": ["long_term", "open_to_long_term"],
          "self.availability": [{ day: "sat", from: "14:00", to: "18:00" }],
          "seeking.age_range": { min: 25, max: 33 },
          "date.budget_per_person": { currency: "USD", max_minor: 4500 },
          "self.interests": ["coffee", "art", "hiking"],
          "self.communication_style": ["thoughtful", "direct"],
          "self.lifestyle": ["early_riser", "active_routine"],
          "self.social_energy": "balanced",
          "self.drinking": "social",
          "self.smoking": "never",
          "self.family_plans": "open",
          "self.attachment_style": "secure_anchor",
          "self.conflict_repair": "gentle_reassurance",
          "self.conversation_depth": "attentive_listener",
          "self.novelty_drive": "balanced_rhythm",
          "seeking.interests": [
            { tag: "coffee", weight: 2 },
            { tag: "art", weight: 2 },
          ],
          "date.atmosphere": ["quiet", "cozy"],
          aesthetic: "dusk_iris",
          subtext_insights: [
            {
              axis: "conversation_depth",
              observation:
                "Thrives on unhurried curiosity and thoughtful listening over performative small talk.",
              signal_weight: 0.78,
              confidence: 0.86,
            },
          ],
        },
        null,
        2,
      ),
      "```",
    ].join("\n"),
  };
}

export interface ParsedExternalPortrait {
  readonly proposals: readonly Proposal[];
  readonly subtextInsights: readonly SubtextInsight[];
  readonly aestheticHint?: string | null | undefined;
  readonly ignoredCount: number;
}

function extractJsonBlock(rawText: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(rawText);
  const candidate = fenced?.[1]?.trim() ?? rawText.trim();
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    const firstBrace = rawText.indexOf("{");
    const lastBrace = rawText.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(rawText.slice(firstBrace, lastBrace + 1)) as unknown;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function hasForbiddenNestedKeys(value: unknown, depth = 0): boolean {
  if (depth > 10 || typeof value !== "object" || value === null) return false;
  if (Array.isArray(value)) return value.some((item) => hasForbiddenNestedKeys(item, depth + 1));
  if (!isPlainRecord(value)) return true;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenNestedKeys(value[key], depth + 1)) return true;
  }
  return false;
}

/**
 * Parses an untrusted ChatGPT / Claude response (raw JSON, fenced ```json block,
 * `{ facts / portrait / proposals }` wrapper, or bilingual prose), strips PII
 * and unknown keys, and returns strictly `explicit` (unconfirmed) proposals.
 */
export function parseExternalPortraitImport(rawText: string): ParsedExternalPortrait {
  const parsedJson = extractJsonBlock(rawText);

  if (parsedJson !== null) {
    if (hasForbiddenNestedKeys(parsedJson)) {
      return { proposals: [], subtextInsights: [], ignoredCount: 1 };
    }
    let rawProposals: unknown[] = [];
    let rawSubtext: unknown = undefined;
    let aestheticHint: string | null = null;
    if (Array.isArray(parsedJson)) {
      rawProposals = parsedJson;
    } else if (isPlainRecord(parsedJson)) {
      rawSubtext = parsedJson["subtext_insights"] ?? parsedJson["subtextInsights"];
      const rawAes = parsedJson["aesthetic"] ?? parsedJson["aura"] ?? parsedJson["personal_aura"];
      if (typeof rawAes === "string" && rawAes.trim() !== "") {
        aestheticHint = redactText(rawAes).trim().slice(0, 240);
      }
      if (Array.isArray(parsedJson["proposals"])) {
        rawProposals = parsedJson["proposals"];
      } else {
        const mapSource = isPlainRecord(parsedJson["facts"])
          ? parsedJson["facts"]
          : isPlainRecord(parsedJson["portrait"])
            ? parsedJson["portrait"]
            : parsedJson;
        if (aestheticHint === null) {
          const innerAes =
            mapSource["aesthetic"] ?? mapSource["aura"] ?? mapSource["personal_aura"];
          if (typeof innerAes === "string" && innerAes.trim() !== "") {
            aestheticHint = redactText(innerAes).trim().slice(0, 240);
          }
        }
        for (const key of Object.keys(mapSource)) {
          if (
            FORBIDDEN_KEYS.has(key) ||
            key === "subtext_insights" ||
            key === "subtextInsights" ||
            key === "aesthetic" ||
            key === "aura" ||
            key === "personal_aura"
          ) {
            continue;
          }
          rawProposals.push({
            key,
            value: mapSource[key],
            provenance: "explicit",
            certainty: "high",
          });
        }
      }
    }

    const sanitized = sanitizeProposals(
      rawProposals.map((item) =>
        isPlainRecord(item) ? { ...item, provenance: "explicit" } : item,
      ),
    );
    const jsonSubtext = sanitizeSubtextInsights(rawSubtext);
    const proseSubtext = extractSubtextInsights(rawText);
    const mergedSubtext = [
      ...jsonSubtext,
      ...proseSubtext.filter((item) => !jsonSubtext.some((s) => s.axis === item.axis)),
    ];
    const ignoredCount = Math.max(0, rawProposals.length - sanitized.length);
    if (
      sanitized.length > 0 ||
      rawProposals.length > 0 ||
      mergedSubtext.length > 0 ||
      aestheticHint !== null
    ) {
      return {
        proposals: sanitized,
        subtextInsights: mergedSubtext,
        aestheticHint,
        ignoredCount,
      };
    }
  }

  // Natural-language fallback after scrubbing any phone/email/ID/secret tokens.
  const scrubbed = redactText(rawText);
  const proposals = extractFactsFromText(scrubbed).map((p) => ({
    ...p,
    provenance: "explicit",
  }));
  const subtextInsights = extractSubtextInsights(scrubbed);
  return { proposals, subtextInsights, ignoredCount: 0 };
}

export interface QuestionPrompt {
  readonly nextMissingKey: FactKey | null;
  readonly prompt: string;
  readonly suggestions: readonly string[];
  readonly complete: boolean;
}

const QUESTIONS_EN: Readonly<
  Partial<Record<FactKey, { readonly prompt: string; readonly suggestions: readonly string[] }>>
> = {
  "self.city_region": {
    prompt:
      "Let's start with the city where you usually meet up — Serendip schedules every date in verified public cafés between 10:00 and 21:30 local time. Which city are you in?",
    suggestions: [
      "I'm in Silicon Valley (US_SV)",
      "I'm in San Francisco (US_SF)",
      "I'm in New York (US_NYC)",
      "I'm in Toronto (CA_TOR)",
    ],
  },
  "self.relationship_goal": {
    prompt: "What kind of relationship rhythm are you hoping to build right now?",
    suggestions: [
      "Looking for a committed long-term relationship",
      "Open to long-term, starting at a natural pace",
      "Casual dating and genuine connection",
    ],
  },
  "self.availability": {
    prompt:
      "Which daytime or early-evening window (within 10:00–21:30 safe hours) usually works best for a 60-minute coffee?",
    suggestions: [
      "Saturday or Sunday afternoon",
      "Weekday evenings 6:30–9:00 PM",
      "Friday or Saturday evening",
    ],
  },
  "seeking.age_range": {
    prompt: "What age range feels right for the person you'd like to meet? (e.g. 25 to 33)",
    suggestions: ["24 to 30", "26 to 34", "28 to 36", "22 to 28"],
  },
  "seeking.relationship_goals": {
    prompt: "Would you like your match to share a similar relationship intention?",
    suggestions: ["Looking for a long-term relationship too", "Open to long-term connection"],
  },
  "date.budget_per_person": {
    prompt:
      "First dates are always split fairly (AA) at verified public cafés. What per-person budget feels comfortable for you? ($ USD / CA$ CAD)",
    suggestions: [
      "$35 USD (Specialty coffee & pastry)",
      "$50 USD (Quiet café & light bites)",
      "CA$40 CAD (Coffee & pastry)",
    ],
  },
};

const QUESTIONS_ZH: Readonly<
  Partial<Record<FactKey, { readonly prompt: string; readonly suggestions: readonly string[] }>>
> = {
  "self.city_region": {
    prompt:
      "我们先从你平时活动的城市区域开始吧，平台只会在 10:00–21:30 安排认证公共安全场所。你在哪座城市？",
    suggestions: ["我在广州天河", "我在上海静安", "I'm in New York (US_NYC)", "I'm in SF (US_SF)"],
  },
  "self.relationship_goal": {
    prompt: "对于接下来的相遇，你目前更期待什么样的关系节奏？",
    suggestions: ["希望认真发展长期关系", "先顺其自然了解，也期待长期", "想轻松约会交朋友"],
  },
  "self.availability": {
    prompt: "平时哪个白天或傍晚时段（10:00–21:30 安全时段内）方便抽出 1 小时喝杯咖啡？",
    suggestions: ["周六或周日下午", "工作日傍晚 18:30–21:00", "周五或周六傍晚"],
  },
  "seeking.age_range": {
    prompt: "你希望对方大概在什么年龄段？（例如 24 到 32 岁）",
    suggestions: ["23 到 29 岁", "25 到 32 岁", "28 到 36 岁", "22 到 28 岁"],
  },
  "seeking.relationship_goals": {
    prompt: "你希望对方对关系的期待和你类似吗？",
    suggestions: ["希望对方也期待认真长期关系", "可以接受开放了解或长期"],
  },
  "date.budget_per_person": {
    prompt:
      "第一次线下见面采用 AA 制，你单次比较舒服的人均预算是多少？（支持 ¥ CNY / $ USD / CA$ CAD）",
    suggestions: ["100 元以内（精品咖啡）", "200 元左右（安静餐叙）", "$35 USD (Coffee & pastry)"],
  },
};

const DEEP_PSYCH_KEYS: readonly FactKey[] = [
  "self.attachment_style",
  "self.conflict_repair",
  "self.conversation_depth",
  "self.novelty_drive",
];

function inferChineseFromFacts(facts: Facts): boolean {
  const reg = facts.get("self.city_region")?.value;
  if (typeof reg === "string" && /^(GZ|SH|BJ|SZ|HZ|CD)_/.test(reg)) return true;
  const budget: unknown = facts.get("date.budget_per_person")?.value;
  if (
    typeof budget === "object" &&
    budget !== null &&
    "currency" in budget &&
    (budget as { currency?: unknown }).currency === "CNY"
  ) {
    return true;
  }
  return false;
}

/** Picks the next uncollected required fact (treating any newly proposed facts as covered). */
export function nextInterviewStep(
  currentFacts: Facts,
  coveredKeys: ReadonlySet<FactKey> = new Set(),
  preferChinese?: boolean,
): QuestionPrompt {
  const isZh = preferChinese ?? inferChineseFromFacts(currentFacts);
  const missing = missingRequired(currentFacts).filter((key) => !coveredKeys.has(key));
  const next = missing[0] ?? null;
  if (next === null) {
    const hasDeepPsych = DEEP_PSYCH_KEYS.some((k) => currentFacts.has(k) || coveredKeys.has(k));
    if (!hasDeepPsych) {
      return isZh
        ? {
            nextMissingKey: null,
            prompt:
              "核心约会条件已经齐备（随时可点下方「确认画像」开启匹配）！如果愿意再多聊一句灵魂共鸣题：回想一次让你觉得「相处毫不费力、分开后反而更有能量」的聊天，或者遇到小分歧时让你最安心的化解方式，会是什么样的？",
            suggestions: [
              "喜欢安静深度长谈，遇到分歧习惯先缓一缓再温和沟通",
              "讨厌冷战失联，希望对方情绪稳定、有话能温柔坦诚说开",
              "喜欢松弛幽默能接梗，周末一起探索没去过的街区",
            ],
            complete: true,
          }
        : {
            nextMissingKey: null,
            prompt:
              "Your core date preferences are ready — you can tap 'Approve Portrait' anytime to enter matching! Optional Soul Mirror question: think of a conversation that left you more energized than before, or how you prefer to repair small misunderstandings. What feels most natural to you?",
            suggestions: [
              "I love calm deep conversations and prefer to pause gently before talking through friction",
              "I hate silent treatment — I value a steady, warm communicator who clears the air kindly",
              "I love witty banter and exploring new neighborhood cafés on weekends",
            ],
            complete: true,
          };
    }
    return isZh
      ? {
          nextMissingKey: null,
          prompt:
            "太好了，你的显性偏好与深层相处节奏都已经清晰记录！如果有饮食禁忌或喜欢的咖啡馆氛围也可以补充，或者直接点击「确认画像」开启灵魂匹配。",
          suggestions: ["喜欢安静的书店咖啡馆和看展", "不抽烟，周末下午爱看展和徒步"],
          complete: true,
        }
      : {
          nextMissingKey: null,
          prompt:
            "All set — both your core preferences and deeper conversational rhythm are captured! Feel free to add any café vibe notes or dietary restrictions, or tap 'Approve Portrait' to activate matching.",
          suggestions: [
            "Love quiet bookstore cafés and museum exhibits",
            "Non-smoker, love weekend hikes and specialty coffee",
          ],
          complete: true,
        };
  }
  const table = isZh ? QUESTIONS_ZH : QUESTIONS_EN;
  const entry = table[next];
  return {
    nextMissingKey: next,
    prompt:
      entry?.prompt ??
      (isZh
        ? "还差一点点偏好信息，能再和我多聊聊你的想法吗？"
        : "Just one more detail to tailor your matches — tell me a bit more about what you prefer?"),
    suggestions: entry?.suggestions ?? [],
    complete: false,
  };
}
