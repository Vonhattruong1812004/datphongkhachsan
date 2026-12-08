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
  { phrases: ["dua don", "don san bay", "ra san bay", "xe san bay", "xe don", "xe don tan noi", "airport", "dua ra san bay", "xe dua don"], anchors: ["dua don"] },
  { phrases: ["spa", "xong hoi", "tri lieu spa"], anchors: ["spa"] },
  { phrases: ["massage", "mat xa", "mat sa", "xoa bop", "co vai gay"], anchors: ["massage"] },
  { phrases: ["giat ui", "giat la", "giat do", "ui do", "giat say", "laundry"], anchors: ["giat"] },
  { phrases: ["don phong", "ve sinh phong", "lau phong", "don dep phong"], anchors: ["don phong"] },
  { phrases: ["khan tam", "them khan", "khan moi", "doi khan"], anchors: ["khan"] },
  { phrases: ["nuoc uong", "nuoc suoi", "nuoc dong chai", "nuoc loc", "chai nuoc"], anchors: ["nuoc uong"] },
  { phrases: ["hanh ly", "gui do", "giu do", "ky gui", "luggage"], anchors: ["hanh ly"] },
  { phrases: ["thuc an nhanh", "do an nhanh", "an vat", "mi ly", "fast food"], anchors: ["thuc an nhanh"] },
  { phrases: ["an toi", "bua toi", "hai san", "bbq", "bbq hai san", "tiec nuong", "do nuong"], anchors: ["hai san", "bbq", "an uong", "thuc an nhanh"] },
  { phrases: ["an uong", "do an", "bua an", "phuc vu an uong", "phuc vu tai phong", "am thuc", "nha hang", "mon an"], anchors: ["an uong", "thuc an nhanh", "bua sang", "tra chieu"] },
  { phrases: ["thay chan", "chan moi", "doi chan", "them chan"], anchors: ["chan"] },
  { phrases: ["tra chieu", "afternoon tea", "set tra"], anchors: ["tra chieu"] },
  { phrases: ["trang tri phong", "trang tri", "trang tri sinh nhat", "trang tri ky niem", "hoa tuoi"], anchors: ["trang tri"] },
  { phrases: ["thue xe may", "xe may", "xe tay ga", "motorbike"], anchors: ["xe may"] },
  { phrases: ["thue xe dap", "xe dap", "dap xe"], anchors: ["xe dap"] },
  { phrases: ["giuong phu", "them giuong", "extra bed", "ke them nem"], anchors: ["giuong phu"] },
  { phrases: ["nhan phong som", "check in som", "checkin som", "tra phong muon", "tra phong tre", "check out muon", "checkout muon"], anchors: ["nhan phong som", "tra phong muon"] },
  { phrases: ["bua sang", "an sang", "buffet sang", "buffet", "bup phe", "bup be", "breakfast", "floating breakfast"], anchors: ["buffet an sang", "bua sang", "an sang"] }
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
