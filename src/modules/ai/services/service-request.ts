import { splitSelfCorrectionSegments } from "./spoken-self-correction";

export type ServiceCatalogItem = { id: number; tenDichVu: string; giaDichVu?: number };
export type ServiceRequestItem = { service_id: number; quantity: number };
export type ResolvedServiceRequest = ServiceRequestItem & { name: string; price: number };

export type ServiceRequestMatch = {
  matches: ServiceRequestItem[];
  removedIds: number[];
  clearAll: boolean;
};

const NUMBER_WORDS: Record<string, number> = {
  mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5,
  sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10
};

const TENS_WORDS: Record<string, number> = {
  hai: 20, ba: 30, bon: 40, tu: 40, nam: 50
};

function expandSpokenQuantities(normSpaces: string): string {
  return normSpaces
    .replace(/ mot (?:cap|doi) /g, " 2 ")
    .replace(/ (hai|ba|bon|tu|nam) muoi (mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin) /g, (_, tens, ones) =>
      ` ${(TENS_WORDS[tens] || 20) + (NUMBER_WORDS[ones] || 0)} `
    )
    .replace(/ (hai|ba|bon|tu|nam) muoi /g, (_, tens) => ` ${TENS_WORDS[tens] || 20} `)
    .replace(/ muoi (mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin) /g, (_, ones) =>
      ` ${10 + (NUMBER_WORDS[ones] || 0)} `
    );
}

export function normalizeServiceText(value: string): string {
  const base = ` ${String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()} `;
  return expandSpokenQuantities(base);
}

/**
 * Everyday phrases a guest types → a keyword that must appear in the service name.
 * Lets "ăn sáng" match "Bữa sáng nổi trên hồ bơi" and "xe đón sân bay" match "Đưa đón sân bay".
 */
const CONCEPTS: Array<{ phrases: string[]; anchors: string[] }> = [
  { phrases: ["dua don", "don san bay", "ra san bay", "xe san bay", "xe don", "xe don tan noi", "airport", "shuttle", "dua ra san bay", "xe dua don"], anchors: ["dua don"] },
  { phrases: ["spa", "xong hoi", "tri lieu spa", "goi spa"], anchors: ["spa"] },
  { phrases: ["massage", "masage", "mat xa", "mat sa", "maxa", "massa", "xoa bop", "co vai gay"], anchors: ["massage"] },
  {
    phrases: [
      "giat ui", "giac ui", "giat la", "giac la", "giat do", "giac do",
      "ui do", "ui quan ao", "giat quan ao", "giac quan ao",
      "giat say", "giac say", "dich vu giat", "dich vu giac",
      "them giat", "them giac", "dat giat", "dat giac", "can giat", "can giac",
      "laundry"
    ],
    anchors: ["giat"]
  },
  { phrases: ["don phong", "don phong nhanh", "ve sinh phong", "lau phong", "don dep phong", "don dep", "housekeeping"], anchors: ["don phong"] },
  { phrases: ["khan tam", "bo sung khan", "them khan", "khan moi", "doi khan", "khan lau"], anchors: ["khan"] },
  { phrases: ["nuoc uong", "nuoc suoi", "nuoc dong chai", "nuoc loc", "chai nuoc", "nuoc khoang"], anchors: ["nuoc uong"] },
  { phrases: ["hanh ly", "bao quan hanh ly", "gui hanh ly", "giu hanh ly", "gui do", "giu do", "ky gui", "luggage"], anchors: ["hanh ly"] },
  { phrases: ["thuc an nhanh", "do an nhanh", "an nhanh", "an vat", "mi ly", "fast food", "snack"], anchors: ["thuc an nhanh"] },
  { phrases: ["an toi", "bua toi", "hai san", "bbq", "bbq hai san", "set hai san", "tiec nuong", "do nuong"], anchors: ["hai san", "bbq", "an uong", "thuc an nhanh"] },
  { phrases: ["phuc vu an uong", "phuc vu tai phong", "an tai phong", "mang do an len phong", "room service"], anchors: ["tai phong", "an uong"] },
  { phrases: ["an uong", "do an", "bua an", "am thuc", "nha hang", "mon an"], anchors: ["an uong", "thuc an nhanh", "bua sang", "tra chieu"] },
  { phrases: ["thay chan", "thay chan ga", "chan ga", "chan moi", "doi chan", "them chan", "thay drap", "thay ga"], anchors: ["chan"] },
  { phrases: ["tra chieu", "combo tra chieu", "afternoon tea", "set tra", "tra banh"], anchors: ["tra chieu"] },
  { phrases: ["trang tri phong", "trang tri", "honeymoon", "trang mat", "trang tri sinh nhat", "trang tri ky niem", "hoa tuoi", "setup phong"], anchors: ["trang tri"] },
  { phrases: ["thue xe may", "xe may", "xe tay ga", "xe so", "motorbike"], anchors: ["xe may"] },
  { phrases: ["thue xe dap", "xe dap", "dap xe", "xe dap dao bien"], anchors: ["xe dap"] },
  { phrases: ["giuong phu", "them giuong", "extra bed", "ke them giuong", "ke them nem"], anchors: ["giuong phu"] },
  { phrases: ["nhan phong som", "check in som", "checkin som", "tra phong muon", "tra phong tre", "check out muon", "checkout muon", "early check in", "late check out"], anchors: ["nhan phong som", "tra phong muon"] },
  { phrases: ["bua sang noi", "an sang noi", "an sang ho boi", "bua sang ho boi", "floating breakfast"], anchors: ["bua sang noi"] },
  { phrases: ["bua sang", "an sang", "buffet sang", "buffet", "bup phe", "bup be", "breakfast"], anchors: ["buffet an sang", "bua sang", "an sang"] }
];

const BO_REMOVE = String.raw`(?<!di )bo(?! sung\b| bien\b| song\b| ho\b| loc\b| phan\b| doi\b)`;
const NEGATION = new RegExp(
  String.raw`(?:^| )(?:khong can|khong lay|khong muon|khong dung|khong them|khoi|${BO_REMOVE}|huy|xoa|tat|ko can|ko lay|ko)\s+(?:them\s+|phan\s+|muc\s+|dich vu\s+|dat\s+)?$`
);
const QUESTION =
  /(?: co | bao nhieu | gia ).*(?: khong| ko| chua| bao nhieu| nhu the nao| the nao)\s*$| (?:co nhung dich vu|co dich vu gi|co dich vu nao|nhung dich vu nao|dich vu bo sung nao|dich vu di kem nao|danh sach dich vu|doc cac dich vu) /;
const REQUEST_VERB = new RegExp(
  String.raw` (?:them|can|dat|muon|lay|book|kem|order|goi|dang ky|xin|doi|sua|tang|giam|${BO_REMOVE}|xoa|huy) `
);
const EXPLICIT_CLEAR_ALL = new RegExp(
  String.raw` (?:${BO_REMOVE}|huy|khong can|khong lay|khong dung|khong them|khoi|xoa|tat) (?:het|tat ca|toan bo) (?:cac |phan )?(?:dich vu|dv)(?: di kem| them| bo sung| ra| di| nua)? `
);
const GENERIC_CLEAR_SERVICE = new RegExp(
  String.raw` (?:${BO_REMOVE}|huy|khong can|khong lay|khong dung|khong them|khong muon|khoi|xoa|tat) (?:cac |phan |muc )?(?:dich vu|dv)(?: di kem| them| bo sung)?(?: ra| di| nua| nhe| nha)? | (?:dich vu|dv)(?: di kem| bo sung| them)? (?:${BO_REMOVE}|xoa|huy)(?: ra| di| het)? `
);
const NUM_WORD_PAT = String.raw`(?:\d{1,2}|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|muoi)`;
const UNIT = String.raw`(?:suat|xuat|lan|phan|chai|cai|bo|goi|nguoi|chiec|chuyen|luot|ve|buoi|ly|coc|tui|cap|doi)`;
const QTY_BEFORE = new RegExp(String.raw`(${NUM_WORD_PAT})\s+(?:${UNIT}\s+)?(?:dich vu\s+)?$`);
const QTY_AFTER = new RegExp(String.raw`^\s*(?:x\s*|so luong\s*|voi\s*|thanh\s*|sang\s*|len\s*|con\s*)?(${NUM_WORD_PAT})\s+${UNIT}\b|^\s*(?:x\s*|so luong\s*|thanh\s*|len\s*|con\s*)(${NUM_WORD_PAT})\b|^\s+(${NUM_WORD_PAT})(?=\s*(?:$|,|va\b|voi\b))`);

function readQuantity(before: string, after: string): number {
  const prefix = before.slice(-28);
  const pre = prefix.match(QTY_BEFORE);
  const raw = pre?.[1] ?? after.slice(0, 24).match(QTY_AFTER)?.slice(1).find(Boolean);
  if (!raw) return 1;
  const value = /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw] ?? 1;
  return Math.max(1, Math.min(20, value));
}

/** Counts shared word pairs, so "7 chỗ" must be written together to pick the 7-seat transfer. */
function tokenOverlap(text: string, name: string): number {
  const tokens = name.trim().split(" ");
  let score = 0;
  for (let index = 0; index < tokens.length - 1; index += 1) {
    if (text.includes(` ${tokens[index]} ${tokens[index + 1]} `)) score += 1;
  }
  return score;
}

const FUZZY_STOP_TOKENS = new Set([
  "them", "dich", "vu", "dv", "cho", "toi", "minh", "anh", "chi", "em",
  "can", "dat", "muon", "lay", "book", "kem", "goi", "xin", "bo", "sung",
  "xoa", "huy", "khong", "phong", "khach", "san", "ngay", "dem", "nguoi",
  "suat", "xuat", "phan", "lan", "chiec", "cai", "chai", "luot", "buoi",
  "nhanh", "moi", "trong", "tren", "view", "bien", "nha", "hang", "tai",
  "combo", "set", "phu", "som", "tre", "ngan", "nghin", "trieu", "thang",
  "nam", "tuan", "gia", "tam", "khoang", "tu", "den", "vung", "tau", "quoc",
  "trang", "nang", "lat", "hoi", "tho"
]);

function isOneCharEditClose(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (a.length > b.length) i += 1;
      else if (b.length > a.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  if (i < a.length || j < b.length) edits += 1;
  return edits <= 1;
}

function matchSingleServiceSegment(segment: string, catalog: ServiceCatalogItem[]): ServiceRequestMatch {
  const text = normalizeServiceText(segment);
  const rawTrimmed = String(segment || "").trim();
  const isCatalogInquiry =
    (QUESTION.test(text) || rawTrimmed.endsWith("?")) &&
    !REQUEST_VERB.test(text) &&
    !/\bbỏ\b/iu.test(rawTrimmed);
  if (isCatalogInquiry) {
    return { matches: [], removedIds: [], clearAll: false };
  }
  const explicitClearAll = EXPLICIT_CLEAR_ALL.test(text);
  const genericClearService = explicitClearAll || GENERIC_CLEAR_SERVICE.test(text);
  const result: ServiceRequestMatch = { matches: [], removedIds: [], clearAll: explicitClearAll };
  if (!catalog.length) {
    result.clearAll = genericClearService;
    return result;
  }

  const named = catalog.map((item) => ({ item, name: normalizeServiceText(item.tenDichVu) }));
  const found = new Map<number, { quantity: number; negated: boolean }>();

  const record = (candidates: typeof named, index: number, phraseLength: number) => {
    if (!candidates.length) return;
    // Prefer the most specific service the guest described ("đưa đón sân bay 7 chỗ"), else the simplest one.
    const best = [...candidates].sort((a, b) => tokenOverlap(text, b.name) - tokenOverlap(text, a.name) || a.name.length - b.name.length)[0];
    const before = text.slice(0, index);
    const after = text.slice(index + phraseLength);
    const negated = NEGATION.test(before.slice(-28));
    const current = found.get(best.item.id);
    if (!current || (current.negated && !negated)) {
      found.set(best.item.id, { quantity: readQuantity(before, after), negated });
    }
  };

  // 1) The guest typed the service name itself (works for any future service in the catalog).
  //    Longest names first, so "Đưa đón sân bay 7 chỗ" is not also counted as "Đưa đón sân bay".
  const acceptedNames: string[] = [];
  for (const entry of [...named].sort((a, b) => b.name.length - a.name.length)) {
    const index = text.indexOf(entry.name);
    if (entry.name.trim().length < 3 || index < 0 || acceptedNames.some((name) => name.includes(entry.name))) continue;
    acceptedNames.push(entry.name);
    record([entry], index + 1, entry.name.length - 2);
  }

  // 2) Everyday phrasing mapped to the catalog by keyword.
  for (const concept of CONCEPTS) {
    const phrase = concept.phrases.find((item) => text.includes(` ${item} `));
    if (!phrase) continue;
    const candidates = named.filter((entry) => concept.anchors.some((anchor) => entry.name.includes(` ${anchor} `) || entry.name.includes(` ${anchor}`)));
    const alreadyMatched = candidates.some((entry) => found.has(entry.item.id));
    if (!alreadyMatched) record(candidates, text.indexOf(` ${phrase} `) + 1, phrase.length);
  }

  // 3) 1-character typo tolerance ONLY around explicit "dịch vụ" / "dv" clauses ("thêm dịch vụ giặc ủi", "đặt dịch vụ đưa đón sân bây")
  if (/ (?:dich vu|dv) /.test(text)) {
    const matchedCatTokens = new Set<string>();
    for (const id of found.keys()) {
      const mEntry = named.find((e) => e.item.id === id);
      if (mEntry) mEntry.name.trim().split(/\s+/).forEach((t) => matchedCatTokens.add(t));
    }
    const clauseTokens = new Set<string>();
    const dvClauseRe = /\b(?:dich vu|dv)\s+((?:[a-z0-9]+\s*){1,6})/g;
    let dvMatch: RegExpExecArray | null;
    while ((dvMatch = dvClauseRe.exec(text)) !== null) {
      dvMatch[1]
        .trim()
        .split(/\s+/)
        .forEach((t) => {
          if (t) clauseTokens.add(t);
        });
    }
    const msgTokens = [...clauseTokens].filter(
      (t) => t.length >= 4 && !FUZZY_STOP_TOKENS.has(t) && ![...matchedCatTokens].some((mc) => isOneCharEditClose(t, mc))
    );

    for (const entry of named) {
      if (found.has(entry.item.id)) continue;
      const catTokens = entry.name.trim().split(/\s+/).filter(Boolean);
      const distinctiveCat = catTokens.filter((t) => t.length >= 4 && !FUZZY_STOP_TOKENS.has(t));
      if (!distinctiveCat.length) continue;
      let score = 0;
      let firstMatchedToken = "";
      for (const ct of distinctiveCat) {
        const hit = msgTokens.find((mt) => isOneCharEditClose(mt, ct));
        if (hit) {
          score += 2;
          if (!firstMatchedToken) firstMatchedToken = hit;
        }
      }
      // Require >=2 matched distinctive >=4-char tokens OR 1 long (>=6 chars) token OR sole distinctive token
      const singleLongExact = distinctiveCat.some((ct) => ct.length >= 6 && msgTokens.some((mt) => isOneCharEditClose(mt, ct)));
      if ((score >= 4 || singleLongExact || (distinctiveCat.length === 1 && score >= 2)) && firstMatchedToken) {
        const tokenPos = text.indexOf(` ${firstMatchedToken} `) + 1;
        if (tokenPos > 0) {
          record([entry], tokenPos, firstMatchedToken.length);
        }
      }
    }
  }

  for (const [serviceId, value] of found) {
    if (value.negated) result.removedIds.push(serviceId);
    else result.matches.push({ service_id: serviceId, quantity: value.quantity });
  }
  if (found.size === 0 && genericClearService) {
    result.clearAll = true;
  }
  return result;
}

export function isServiceRemovalUtterance(message: string, catalog: ServiceCatalogItem[] = []): boolean {
  const matched = matchServiceRequests(message, catalog);
  return matched.clearAll || (matched.removedIds.length > 0 && matched.matches.length === 0);
}

/** Finds which catalog services a chat message asks for (or cancels), with quantities and self-correction support. */
export function matchServiceRequests(message: string, catalog: ServiceCatalogItem[]): ServiceRequestMatch {
  const segments = splitSelfCorrectionSegments(message);
  if (segments.length <= 1) {
    return matchSingleServiceSegment(segments[0] ?? message, catalog);
  }
  const merged = new Map<number, number>();
  const removed = new Set<number>();
  let clearAll = false;
  for (const seg of segments) {
    const sub = matchSingleServiceSegment(seg, catalog);
    if (sub.clearAll) {
      merged.clear();
      clearAll = true;
    }
    for (const rId of sub.removedIds) {
      merged.delete(rId);
      removed.add(rId);
    }
    for (const item of sub.matches) {
      removed.delete(item.service_id);
      merged.set(item.service_id, item.quantity);
    }
  }
  return {
    matches: [...merged.entries()].map(([service_id, quantity]) => ({ service_id, quantity })),
    removedIds: [...removed],
    clearAll
  };
}

/** Combines what the guest asked earlier in the chat with the newest message. */
export function mergeServiceRequests(previous: ServiceRequestItem[], match: ServiceRequestMatch, catalog: ServiceCatalogItem[]) {
  const activeIds = new Set(catalog.map((item) => Number(item.id)));
  const merged = new Map<number, number>();
  if (!match.clearAll) {
    for (const item of previous) {
      if (activeIds.has(Number(item.service_id))) merged.set(Number(item.service_id), Math.max(1, Math.min(20, Number(item.quantity) || 1)));
    }
  }
  for (const id of match.removedIds) merged.delete(id);
  const added: number[] = [];
  for (const item of match.matches) {
    if (!merged.has(item.service_id) || merged.get(item.service_id) !== item.quantity) added.push(item.service_id);
    merged.set(item.service_id, item.quantity);
  }
  const byId = new Map(catalog.map((item) => [Number(item.id), item]));
  const toResolved = (id: number): ResolvedServiceRequest => ({
    service_id: id,
    quantity: merged.get(id) ?? 1,
    name: byId.get(id)?.tenDichVu ?? "",
    price: Number(byId.get(id)?.giaDichVu || 0)
  });
  return {
    items: [...merged.keys()].map(toResolved),
    added: added.map(toResolved),
    changed: added.length > 0 || match.removedIds.length > 0 || (match.clearAll && previous.length > 0)
  };
}

/** "3:1,50:2" — compact form carried in booking links. */
export function serializeServiceParam(items: ServiceRequestItem[]): string {
  return items.map((item) => `${Number(item.service_id)}:${Math.max(1, Math.min(20, Number(item.quantity) || 1))}`).join(",");
}

export function parseServiceParam(raw: unknown): ServiceRequestItem[] {
  const value = String(Array.isArray(raw) ? raw[0] ?? "" : raw ?? "").slice(0, 200);
  const items = new Map<number, number>();
  for (const part of value.split(",")) {
    const match = part.trim().match(/^(\d{1,9})(?::(\d{1,2}))?$/);
    if (!match) continue;
    const id = Number(match[1]);
    if (id > 0) items.set(id, Math.max(1, Math.min(20, Number(match[2] || 1))));
  }
  return [...items].map(([service_id, quantity]) => ({ service_id, quantity })).slice(0, 20);
}
