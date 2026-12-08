import { formatVietnameseLocation } from "./vi-location";

/**
 * Canonical mapping from legacy synthetic "Bento ..." hotel names (and first-pass mismatched names)
 * to realistic, geographically authentic hotels, resorts, villas, penthouses, and homestays across Vietnam.
 * Note: The booking platform brand itself remains "Bento Booking", while all listed partner
 * accommodations carry realistic hospitality brand names.
 */
export const EXACT_REALISTIC_HOTEL_MAP: Record<string, string> = {
  // Core 12 properties (makhachsan 1..12)
  "bento resort cơ sở 1": "Furama Resort Đà Nẵng",
  "bento resort co so 1": "Furama Resort Đà Nẵng",
  "bento resort da nang": "InterContinental Danang Sun Peninsula Resort",
  "bento resort đà nẵng": "InterContinental Danang Sun Peninsula Resort",
  "bento resort nha trang": "Amiana Resort Nha Trang",
  "bento resort da lat": "Ana Mandara Villas Dalat Resort & Spa",
  "bento resort đà lạt": "Ana Mandara Villas Dalat Resort & Spa",
  "bento resort phu quoc": "JW Marriott Phu Quoc Emerald Bay Resort",
  "bento resort phú quốc": "JW Marriott Phu Quoc Emerald Bay Resort",
  "bento boutique sai gon": "Rex Hotel Sài Gòn",
  "bento boutique sài gòn": "Rex Hotel Sài Gòn",
  "bento riverside can tho": "Ninh Kiều Riverside Hotel Cần Thơ",
  "bento riverside cần thơ": "Ninh Kiều Riverside Hotel Cần Thơ",
  "bento pine resort da lat": "Dalat Edensee Lake Resort & Spa",
  "bento pine resort đà lạt": "Dalat Edensee Lake Resort & Spa",
  "bento ocean resort da nang": "TIA Wellness Ocean Resort Đà Nẵng",
  "bento ocean resort đà nẵng": "TIA Wellness Ocean Resort Đà Nẵng",
  "bento sky penthouse sai gon": "Park Hyatt Saigon Sky Penthouse",
  "bento sky penthouse sài gòn": "Park Hyatt Saigon Sky Penthouse",
  "bento river homestay can tho": "Mekong Rustic Homestay Cần Thơ",
  "bento river homestay cần thơ": "Mekong Rustic Homestay Cần Thơ",
  "bento garden homestay hoi an": "An Bàng Garden Homestay Hội An",
  "bento garden homestay hội an": "An Bàng Garden Homestay Hội An",

  // Legacy tour departure hotel names (goidulich.diemkhoihanh)
  "bento da nang beach hotel": "Furama Resort Đà Nẵng",
  "bento da nang riverside hotel": "Novotel Danang Premier Han River",
  "bento nha trang bay hotel": "Amiana Resort Nha Trang",
  "bento da lat garden villa": "Ana Mandara Villas Dalat Resort & Spa",
  "bento phu quoc island resort": "JW Marriott Phu Quoc Emerald Bay Resort",

  // Specialty properties (102, 149..158)
  "bento ho chi minh serviced apartment": "Sherwood Residence Sài Gòn",
  "bento vung tau beach hotel": "Malibu Beach Hotel Vũng Tàu",
  "bento vũng tàu beach hotel": "Malibu Beach Hotel Vũng Tàu",
  "bento ho tram ocean resort": "The Grand Hồ Tràm Strip Resort",
  "bento hồ tràm ocean resort": "The Grand Hồ Tràm Strip Resort",
  "bento long hai homestay": "An Hoa Residence & Homestay Long Hải",
  "bento long hải homestay": "An Hoa Residence & Homestay Long Hải",
  "bento marina penthouse vung tau": "Marina Bay Vũng Tàu Resort & Penthouse",
  "bento marina penthouse vũng tàu": "Marina Bay Vũng Tàu Resort & Penthouse",
  "bento rach gia transit hotel": "Khách sạn Hòa Bình Rạch Giá",
  "bento rạch giá transit hotel": "Khách sạn Hòa Bình Rạch Giá",
  "khách sạn sài gòn – rạch giá": "Khách sạn Hòa Bình Rạch Giá",
  "khách sạn sài gòn - rạch giá": "Khách sạn Hòa Bình Rạch Giá",
  "bento ha tien local homestay": "Đông Hồ Garden Homestay Hà Tiên",
  "bento hà tiên local homestay": "Đông Hồ Garden Homestay Hà Tiên",
  "bento phu quoc duong dong hotel": "Salinda Resort & Hotel Dương Đông Phú Quốc",
  "bento phú quốc dương đông hotel": "Salinda Resort & Hotel Dương Đông Phú Quốc",
  "bento mui nai beach resort": "Mũi Nai Beach Resort Hà Tiên",
  "bento mũi nai beach resort": "Mũi Nai Beach Resort Hà Tiên",
  "bento ha tien seaview hotel": "River Hotel Hà Tiên Seaview",
  "bento hà tiên seaview hotel": "River Hotel Hà Tiên Seaview",
  "bento bai sao phu quoc resort": "Premier Residences Bãi Sao Phú Quốc",
  "bento bãi sao phú quốc resort": "Premier Residences Bãi Sao Phú Quốc",

  // Discovery Stay properties
  "bento hung yen discovery stay": "Khách sạn Phố Hiến Hưng Yên",
  "bento bac ninh discovery stay": "Khách sạn Kinh Bắc Từ Sơn, Bắc Ninh",
  "khách sạn kinh bắc từ sơn – bắc ninh": "Khách sạn Kinh Bắc Từ Sơn, Bắc Ninh",
  "bento tay ninh discovery stay": "Meliá Vinpearl Hotel Tây Ninh",
  "bento ha noi discovery stay": "Khách sạn Văn Miếu Boutique Hà Nội",

  // 19 Flagship Tourist Hubs × 4 properties (76 flagship properties)
  // 1. Đà Nẵng
  "bento mỹ khê ocean resort & spa đà nẵng": "Hyatt Regency Danang Resort & Spa",
  "bento sơn trà beachfront pool villas": "Premier Village Danang Resort & Villas",
  "bento han river & my khe sky penthouse": "Novotel Danang Premier Han River",
  "bento dragon bridge riverside suites": "Sala Danang Beach & Riverside Suites",
  // 2. TP. Hồ Chí Minh
  "bento saigon riverside sanctuary resort": "An Lâm Retreats Saigon River",
  "bento thảo điền river garden villas": "Villa Song Saigon Thảo Điền",
  "bento nguyễn huệ skyline penthouse & vip suites": "The Reverie Saigon Nguyễn Huệ",
  "bento bến thành executive serviced apartments": "Somerset Chancellor Court Bến Thành",
  // 3. Hà Nội
  "bento west lake serenity resort & spa hà nội": "InterContinental Hanoi Westlake",
  "bento hồ tây lakeside pool villas": "Sheraton Hanoi Hồ Tây Villas",
  "bento hoàn kiếm panorama sky penthouse": "Apricot Hotel Hoàn Kiếm Hà Nội",
  "bento old quarter heritage boutique hotel": "Sofitel Legend Metropole Hà Nội",
  // 4. Khánh Hòa - Nha Trang
  "bento trần phú bayfront resort & spa nha trang": "Vinpearl Resort & Spa Nha Trang Bay",
  "bento vinwonders bay pool villas nha trang": "Gran Meliá Nha Trang Pool Villas",
  "bento nha trang ocean sky penthouse": "Sheraton Nha Trang Hotel & Penthouse",
  "bento sea breeze executive apartments nha trang": "Citadines Bayfront Nha Trang",
  // 5. Kiên Giang - Phú Quốc & Hà Tiên
  "bento phú quốc sunset beach resort & spa": "Regent Phu Quoc Beach Resort & Spa",
  "bento bãi sao private ocean pool villas": "New World Phu Quoc Bãi Sao Villas",
  "bento dương đông oceanfront sky penthouse": "Seashells Phu Quoc Hotel & Spa",
  "bento hà tiên mũi nai coastal boutique hotel": "Khách sạn Hải Phượng Mũi Nai Hà Tiên",
  // 6. Lâm Đồng - Đà Lạt
  "bento đà lạt pine forest resort & retreat": "Terracotta Hotel & Pine Forest Resort Đà Lạt",
  "bento hồ xuân hương heritage pine villas": "Mercure Dalat Resort Hồ Xuân Hương",
  "bento đà lạt cloud valley sky penthouse": "Hôtel Colline Đà Lạt Center",
  "bento misty pine boutique homestay đà lạt": "Đợi Một Người Pine Homestay Đà Lạt",
  // 7. Quảng Nam - Hội An
  "bento hội an an bàng beach & river resort": "Anantara Hoi An River & Beach Resort",
  "bento hoài river lantern pool villas hội an": "Four Seasons The Nam Hai Hội An",
  "bento hội an ocean & heritage sky penthouse": "Victoria Hội An Beach Resort & Penthouse",
  "bento phố cổ hội an boutique heritage hotel": "La Siesta Hoi An Resort & Spa",
  // 8. Bà Rịa - Vũng Tàu & Côn Đảo
  "bento bãi sau oceanfront resort & spa vũng tàu": "The Imperial Hotel & Beach Resort Vũng Tàu",
  "bento nghinh phong & hồ tràm pool villas": "Mercure Vũng Tàu Nghinh Phong Villas",
  "meliá hồ tràm & nghinh phong villas": "Mercure Vũng Tàu Nghinh Phong Villas",
  "bento vũng tàu sunset sky penthouse": "Pullman Vũng Tàu Ocean Penthouse",
  "bento côn đảo emerald bay boutique hotel": "Six Senses Côn Đảo Resort",
  // 9. Huế
  "bento hương giang & lăng cô imperial resort huế": "Banyan Tree Lăng Cô & Hương Giang Resort Huế",
  "bento kinh thành huế royal garden villas": "Ancient Hue Garden Houses – Kinh Thành Huế",
  "bento perfume river panorama penthouse huế": "Silk Path Grand Hue Hotel & Perfume River",
  "bento đại nội heritage boutique hotel huế": "Azerai La Résidence Đại Nội Huế",
  // 10. Quảng Ninh - Hạ Long
  "bento vịnh hạ long marina bay resort & spa": "Vinpearl Resort & Spa Hạ Long",
  "bento tuần châu heritage bay pool villas": "Premier Village Ha Long & Tuần Châu Villas",
  "bento hạ long wonder bay sky penthouse": "Citadines Marina Hạ Long",
  "bento hạ long harbor serviced suites": "À La Carte Hạ Long Bay Suites",
  // 11. Lào Cai - Sa Pa
  "bento sa pa fansipan cloud resort & spa": "Topas Ecolodge Sa Pa Resort",
  "bento thung lũng mây mountain pool villas sa pa": "Ville De Mont Mountain Resort Sa Pa",
  "bento sa pa panorama mist sky penthouse": "Hôtel de la Coupole - MGallery Sa Pa",
  "bento bản cát cát pine homestay sa pa": "Eco Palms House Bản Cát Cát Sa Pa",
  // 12. Bình Định - Quy Nhơn
  "bento quy nhơn eo gió ocean resort & spa": "FLC Luxury Resort Quy Nhơn – Eo Gió",
  "bento kỳ co – bãi xép cliffside pool villas": "Anantara Quy Nhon Cliffside Villas",
  "bento quy nhơn sea panorama sky penthouse": "Anya Premier Hotel Quy Nhơn",
  "bento quy nhơn coastal boutique hotel": "Fleur De Lys Hotel Quy Nhơn",
  // 13. Bình Thuận - Mũi Né
  "bento mũi né tropical beach resort & spa": "The Anam Mũi Né Beach Resort",
  "bento đồi cát mũi né ocean pool villas": "Anantara Mũi Né Resort & Villas",
  "bento phan thiết oceanfront sky penthouse": "Centara Mirage Resort Mũi Né",
  "bento mũi né palm garden boutique hotel": "Pandanus Resort & Boutique Mũi Né",
  // 14. Phú Yên
  "bento tuy hòa nghinh phong beach resort phú yên": "Rosa Alba Resort & Villas Tuy Hòa",
  "bento gành đá đĩa coastal pool villas phú yên": "Zannier Hotels Bãi San Hô Phú Yên",
  "bento phú yên sunrise ocean sky penthouse": "Sala Grand Tuy Hòa Hotel",
  "bento hoa vàng cỏ xanh boutique hotel phú yên": "Stelia Beach Resort Phú Yên",
  // 15. Ninh Bình
  "bento tràng an – tam cốc valley resort & spa": "Emeralda Resort Ninh Bình – Tràng An",
  "bento hang múa lotus lake pool villas ninh bình": "Jiva Hoa Lư Retreat & Hang Múa Villas",
  "bento ninh bình heritage panorama penthouse": "Ninh Bình Legend Hotel & Conventions",
  "bento tam cốc riverside eco homestay": "Tam Cốc Garden Resort & Homestay",
  // 16. Cần Thơ
  "bento bến ninh kiều mekong riverside resort": "Azerai Cần Thơ Resort",
  "bento cái răng floating market river villas": "Victoria Cần Thơ & Cái Răng Villas",
  "bento tây đô hau river sky penthouse cần thơ": "Sheraton Cần Thơ Hotel",
  "bento chợ nổi mekong garden homestay cần thơ": "Nguyễn Shack Mekong Homestay Cần Thơ",
  // 17. Hải Phòng - Cát Bà & Đồ Sơn
  "bento cát bà lan hạ bay resort & spa hải phòng": "Flamingo Cát Bà Beach Resort",
  "bento đồ sơn & cát bà ocean pool villas": "Hòn Dấu Resort & Villas Đồ Sơn",
  "hôtel perle d'orient cát bà & đồ sơn villas": "Hòn Dấu Resort & Villas Đồ Sơn",
  "bento hải phòng harbor skyline penthouse": "Mercure Hải Phòng Hotel",
  "bento cát bà emerald bay boutique hotel": "Hôtel Perle d'Orient Cát Bà - MGallery",
  "pullman hải phòng grand hotel": "Hôtel Perle d'Orient Cát Bà - MGallery",
  // 18. An Giang
  "bento núi ông cấm – châu đốc eco resort an giang": "Victoria Núi Sam Lodge Châu Đốc",
  "bento thất sơn – trà sư sanctuary pool villas": "Sang Như Ngọc Resort Thất Sơn An Giang",
  "bento long xuyên mekong panorama penthouse": "Khách sạn Đông Xuyên Long Xuyên",
  "bento châu đốc bassac river boutique hotel": "Victoria Châu Đốc Hotel",
  // 19. Sơn La - Mộc Châu
  "bento mộc châu pine & tea hills resort sơn la": "Mộc Châu Island Mountain Park & Resort",
  "bento đồi chè trái tim valley pool villas mộc châu": "Phoenix Mộc Châu Pine Resort",
  "bento mộc châu cloud plateau sky penthouse": "Mường Thanh Holiday Mộc Châu Hotel",
  "bento bản áng pine lake homestay mộc châu": "Mama's House Bản Áng Homestay Mộc Châu"
};

const EXTRA_DISTRICT_VI_MAP: Record<string, string> = {
  "tra on": "Trà Ôn",
  "chu pah": "Chư Păh",
  "uong bi": "Uông Bí",
  "u minh": "U Minh",
  "nam dan": "Nam Đàn",
  "na hang": "Na Hang",
  "tu son": "Từ Sơn",
  "gia vien": "Gia Viễn",
  "tinh bien": "Tịnh Biên",
  "ba thuoc": "Bá Thước",
  "hoa thanh": "Hòa Thành",
  "tam nong": "Tam Nông",
  "bac ha": "Bắc Hà",
  "lac duong": "Lạc Dương",
  "trung khanh": "Trùng Khánh",
  "bac yen": "Bắc Yên",
  "son tinh": "Sơn Tịnh",
  "dai tu": "Đại Từ",
  "ngoc hien": "Ngọc Hiển",
  "loc binh": "Lục Bình",
  "son duong": "Sơn Dương",
  "vinh linh": "Vĩnh Linh",
  "dinh hoa": "Định Hóa",
  "buon don": "Buôn Đôn",
  "dong da": "Đống Đa",
  "phu loc": "Phú Lộc",
  "tan phu": "Tân Phú",
  "can loc": "Can Lộc",
  "thuan thanh": "Thuận Thành",
  "van lam": "Văn Lâm",
  "tam duong": "Tam Đường",
  "lak": "Hồ Lắk",
  "long ho": "Long Hồ",
  "cam xuyen": "Cẩm Xuyên",
  "ha quang": "Hà Quảng",
  "tan son": "Tân Sơn",
  "cat hai": "Cát Hải",
  "do son": "Đồ Sơn",
  "hong bang": "Hồng Bàng",
  "hai chau": "Hải Châu",
  "ngu hanh son": "Ngũ Hành Sơn",
  "thu duc": "Thủ Đức",
  "tay ho": "Tây Hồ",
  "con dao": "Côn Đảo",
  "cai rang": "Cái Răng",
  "ha tien": "Hà Tiên",
  "rach gia": "Rạch Giá",
  "long xuyen": "Long Xuyên",
  "chau doc": "Châu Đốc",
  "thuan hoa": "Thuận Hóa"
};

export function foldHotelAscii(raw: string | null | undefined): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function hashString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i += 1) {
    h = (h * 31 + str.charCodeAt(i)) >>> 0;
  }
  return h;
}

function formatPlaceVi(raw: string | null | undefined): string {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  const lower = foldHotelAscii(clean);
  if (EXTRA_DISTRICT_VI_MAP[lower]) return EXTRA_DISTRICT_VI_MAP[lower];
  return formatVietnameseLocation(clean) || clean;
}

const GRAND_RESORT_BRANDS = [
  (place: string) => `Mường Thanh Luxury ${place} Resort & Suites`,
  (place: string) => `Vinpearl Discovery ${place} Resort`,
  (place: string) => `FLC Grand Hotel & Resort ${place}`,
  (place: string) => `TTC Resort Premium ${place}`
];

const BOUTIQUE_HOTEL_BRANDS = [
  (place: string) => `SOJO Hotel ${place}`,
  (place: string) => `Mandala Hotel & Suites ${place}`,
  (place: string) => `TTC Hotel ${place}`,
  (place: string) => `Khách sạn Hoa Sen Boutique ${place}`
];

const CENTRAL_HOTEL_BRANDS = [
  (place: string) => `Khách sạn Mường Thanh Grand ${place}`,
  (place: string) => `Khách sạn Hòa Bình ${place}`,
  (place: string) => `Khách sạn Hoàng Gia ${place}`,
  (place: string) => `Khách sạn Đông Dương ${place}`
];

const GARDEN_HOMESTAY_BRANDS = [
  (place: string) => `An Nhiên Garden Homestay ${place}`,
  (place: string) => `Làng Xanh Garden Homestay ${place}`,
  (place: string) => `Mộc Nhiên Garden Homestay ${place}`,
  (place: string) => `Nhà Vườn Bình Yên Homestay ${place}`
];

/**
 * Checks whether an existing DB hotel name still needs polishing
 * (legacy "Bento ...", cross-city "Khách sạn Sài Gòn – ...", double en-dashes, or remapped first-pass names).
 */
export function needsHotelNamePolish(rawName: string | null | undefined, city?: string | null): boolean {
  const trimmed = String(rawName ?? "").trim();
  if (!trimmed) return true;
  if (/\bbento\b/i.test(trimmed)) return true;
  const exactKey = trimmed.toLowerCase().replace(/\s+/g, " ");
  if (EXACT_REALISTIC_HOTEL_MAP[exactKey] && EXACT_REALISTIC_HOTEL_MAP[exactKey] !== trimmed) {
    return true;
  }
  if (/^Khách sạn Sài Gòn\s*[–-]/i.test(trimmed)) {
    return true;
  }
  if (/–.*–/.test(trimmed)) {
    return true;
  }
  if (/sài gòn|saigon/i.test(trimmed) && city && foldHotelAscii(city) !== "ho chi minh") {
    return true;
  }
  return false;
}

/**
 * Converts any synthetic "Bento ..." hotel name (or mismatched first-pass hotel name)
 * into a realistic, Vietnamese-accented hotel / resort / villa / homestay name.
 */
export function resolveRealisticHotelName(
  rawName: string | null | undefined,
  options?: { city?: string | null; district?: string | null; hotelId?: number }
): string {
  const trimmed = String(rawName ?? "").trim().replace(/^Bento\s+Demo\s+/i, "Bento ");
  if (!trimmed) return "Khách sạn Trung tâm";

  const exactKey = trimmed.toLowerCase().replace(/\s+/g, " ");
  if (EXACT_REALISTIC_HOTEL_MAP[exactKey]) {
    return EXACT_REALISTIC_HOTEL_MAP[exactKey];
  }

  // Upgrade first-pass "Khách sạn Sài Gòn – <Place>" to avoid cross-city "Sài Gòn" search pollution
  const sgDashMatch = trimmed.match(/^Khách sạn Sài Gòn\s*[–-]\s*(.+)$/i);
  if (sgDashMatch) {
    const cityFold = foldHotelAscii(options?.city);
    const tailFold = foldHotelAscii(sgDashMatch[1]);
    if (cityFold === "ho chi minh" || tailFold.includes("ho chi minh") || tailFold.includes("quan 1")) {
      return "Khách sạn Bông Sen Sài Gòn";
    }
    const cleanPlace = sgDashMatch[1].replace(/\s*[–-]\s*/g, ", ").trim();
    return `Khách sạn Hòa Bình ${cleanPlace}`;
  }

  // Normalize any remaining double en-dashes ("A – B" inside "Khu nghỉ dưỡng Sinh thái A – B")
  if (!/\bbento\b/i.test(trimmed)) {
    if (/^(?:Khu nghỉ dưỡng Sinh thái|Homestay Bản Làng|Khách sạn (?:Mường Thanh Grand|Hoàng Gia|Đông Dương|Hòa Bình))\s+.+\s*–\s*.+$/i.test(trimmed)) {
      return trimmed.replace(/\s*–\s*/g, ", ");
    }
    return trimmed;
  }

  const cityVi = formatPlaceVi(options?.city);
  const districtVi = formatPlaceVi(options?.district);
  const distinctDistrict =
    districtVi && cityVi && districtVi.toLowerCase() !== cityVi.toLowerCase() ? districtVi : "";
  const seed = options?.hotelId ?? hashString(exactKey);

  // 1. "Bento <City> Grand Resort & Suites"
  const grandM = trimmed.match(/^Bento\s+(.+?)\s+Grand\s+Resort\s*&\s*Suites$/i);
  if (grandM) {
    const place = cityVi || formatPlaceVi(grandM[1]);
    return GRAND_RESORT_BRANDS[seed % GRAND_RESORT_BRANDS.length](place);
  }

  // 2. "Bento <City> Boutique Hotel"
  const boutiqueM = trimmed.match(/^Bento\s+(.+?)\s+Boutique\s+Hotel$/i);
  if (boutiqueM) {
    const place = cityVi || formatPlaceVi(boutiqueM[1]);
    return BOUTIQUE_HOTEL_BRANDS[seed % BOUTIQUE_HOTEL_BRANDS.length](place);
  }

  // 3. "Bento <City> Garden Homestay" or "Bento Cozy Homestay <City>"
  const gardenM =
    trimmed.match(/^Bento\s+(.+?)\s+Garden\s+Homestay$/i) ||
    trimmed.match(/^Bento\s+Cozy\s+Homestay\s+(.+)$/i);
  if (gardenM) {
    const place = cityVi || formatPlaceVi(gardenM[1]);
    return GARDEN_HOMESTAY_BRANDS[seed % GARDEN_HOMESTAY_BRANDS.length](place);
  }

  // 4. "Bento <City> Central Hotel" or "Bento Central Hotel <City>"
  const centralM =
    trimmed.match(/^Bento\s+(.+?)\s+Central\s+Hotel$/i) ||
    trimmed.match(/^Bento\s+Central\s+Hotel\s+(.+)$/i);
  if (centralM) {
    const baseCity = cityVi || formatPlaceVi(centralM[1]);
    const place = distinctDistrict ? `${distinctDistrict}, ${baseCity}` : baseCity;
    return CENTRAL_HOTEL_BRANDS[seed % CENTRAL_HOTEL_BRANDS.length](place);
  }

  // 5. "Bento <City> Discovery Resort"
  const discResortM = trimmed.match(/^Bento\s+(.+?)\s+Discovery\s+Resort$/i);
  if (discResortM) {
    const baseCity = cityVi || formatPlaceVi(discResortM[1]);
    const place = distinctDistrict ? `${distinctDistrict}, ${baseCity}` : baseCity;
    return `Khu nghỉ dưỡng Sinh thái ${place}`;
  }

  // 6. "Bento <City> Local Homestay"
  const localHomeM = trimmed.match(/^Bento\s+(.+?)\s+Local\s+Homestay$/i);
  if (localHomeM) {
    const baseCity = cityVi || formatPlaceVi(localHomeM[1]);
    const place = distinctDistrict ? `${distinctDistrict}, ${baseCity}` : baseCity;
    return `Homestay Bản Làng ${place}`;
  }

  // 7. Generic fallback for any remaining "Bento ..." string
  const withoutBento = trimmed.replace(/\bBento\s*/gi, "").trim();
  if (/resort/i.test(withoutBento)) {
    return `Khu nghỉ dưỡng Ánh Dương ${withoutBento}`;
  }
  if (/homestay/i.test(withoutBento)) {
    return `An Nhiên ${withoutBento}`;
  }
  if (/villa/i.test(withoutBento)) {
    return `Biệt thự Nghỉ dưỡng ${withoutBento}`;
  }
  return `Khách sạn Hoàng Gia ${withoutBento}`;
}

/**
 * Generates an authentic hospitality contact email from a realistic hotel name
 * (replacing synthetic @bentobooking.vn / @bentoresort.vn / @bento-hospitality.vn domains).
 */
export function buildRealisticHotelEmail(hotelName: string, hotelId?: number): string {
  const slugWords = foldHotelAscii(hotelName)
    .split(" ")
    .filter((w) => w && !["and", "the", "of", "la", "de", "d"].includes(w));
  const coreSlug = slugWords.slice(0, 4).join("-") || "khach-san";
  const suffix = hotelId ? `-${hotelId}` : "";
  const domain = `${coreSlug}${coreSlug.length < 8 && suffix ? suffix : ""}.vn`.replace(/--+/g, "-");
  return `reservation@${domain}`;
}

/**
 * Reconciles province (`tinhthanh`) and district (`quanhuyen`) from hotel address and name
 * so properties in Phú Quốc, Hội An, Thảo Điền, Tây Hồ, Côn Đảo, Hà Tiên, Đồ Sơn, Cát Bà,
 * Cái Răng, Long Xuyên, etc. never hold mismatched province/district metadata.
 */
export function inferCanonicalLocationFromHotel(input: {
  name?: string | null;
  city?: string | null;
  district?: string | null;
  address?: string | null;
}): { city: string | null; district: string | null } {
  let city = input.city ? String(input.city).trim() : null;
  let district = input.district ? String(input.district).trim() : null;

  const addrFold = foldHotelAscii(input.address);
  const nameFold = foldHotelAscii(input.name);
  const combined = `${addrFold} | ${nameFold}`;

  // 1. Province + district fixes for cross-province mix-ups
  if (/\b(phu quoc|duong dong|bai sao|an thoi)\b/.test(combined)) {
    city = "Kien Giang";
    district = "Phu Quoc";
  } else if (/\b(ha tien|mui nai)\b/.test(combined)) {
    city = "Kien Giang";
    district = "Ha Tien";
  } else if (/\brach gia\b/.test(combined)) {
    city = "Kien Giang";
    district = "Rach Gia";
  } else if (/\b(hoi an|cam chau|an bang|cua dai)\b/.test(combined)) {
    city = "Quang Nam";
    district = "Hoi An";
  }

  // 2. Intra-province district reconciliation from street/ward/district address
  const cityFold = foldHotelAscii(city);
  if (cityFold === "ho chi minh") {
    if (/\b(thao dien|thu duc)\b/.test(addrFold)) district = "Thu Duc";
    else if (/\b(quan 1|ben nghe|ben thanh|nguyen hue|le thanh ton|ton duc thang)\b/.test(addrFold)) district = "Quan 1";
    else if (/\bquan 3\b/.test(addrFold)) district = "Quan 3";
  } else if (cityFold === "ha noi") {
    if (/\b(tay ho|quang an|tu hoa|ho tay)\b/.test(addrFold)) district = "Tay Ho";
    else if (/\b(hoan kiem|hang trong|hang bong|ly thuong kiet|pho co)\b/.test(addrFold)) district = "Hoan Kiem";
    else if (/\b(dong da|van mieu)\b/.test(addrFold)) district = "Dong Da";
  } else if (cityFold === "da nang") {
    if (/\bhai chau\b/.test(addrFold)) district = "Hai Chau";
    else if (/\bngu hanh son\b/.test(addrFold)) district = "Ngu Hanh Son";
    else if (/\bson tra\b/.test(addrFold)) district = "Son Tra";
  } else if (cityFold === "ba ria vung tau") {
    if (/\bcon dao\b/.test(combined)) district = "Con Dao";
    else if (/\b(ho tram|xuyen moc)\b/.test(addrFold)) district = "Xuyen Moc";
    else if (/\b(long hai|long dien)\b/.test(addrFold)) district = "Long Dien";
    else if (/\b(vung tau|thuy van|bai truoc|bai sau|ha long)\b/.test(addrFold)) district = "Vung Tau";
  } else if (cityFold === "can tho") {
    if (/\bcai rang\b/.test(addrFold)) district = "Cai Rang";
    else if (/\bninh kieu\b/.test(addrFold)) district = "Ninh Kieu";
  } else if (cityFold === "hai phong") {
    if (/\bdo son\b/.test(addrFold)) district = "Do Son";
    else if (/\b(cat ba|cat co|cat hai)\b/.test(addrFold)) district = "Cat Hai";
    else if (/\bhong bang\b/.test(addrFold)) district = "Hong Bang";
  } else if (cityFold === "an giang") {
    if (/\blong xuyen\b/.test(addrFold)) district = "Long Xuyen";
    else if (/\b(tinh bien|nui cam)\b/.test(addrFold)) district = "Tinh Bien";
    else if (/\b(chau doc|nui sam)\b/.test(addrFold)) district = "Chau Doc";
  }

  return { city, district };
}

export interface KnownHotelEntry {
  name: string;
  city: string;
  brandSignatures: string[];
}

/**
 * Curated brand signatures for flagship & specialty hotels so AI Concierge (chat & voice)
 * accurately resolves natural hotel requests ("Tìm phòng ở Rex Hotel Sài Gòn", "Furama Đà Nẵng",
 * "Villa Song Thảo Điền", "Sofitel Metropole", "Mường Thanh Bắc Ninh") without false positives
 * on generic destination or stay-type queries.
 */
export const CURATED_HOTEL_DIRECTORY: KnownHotelEntry[] = [
  // Đà Nẵng
  { name: "Furama Resort Đà Nẵng", city: "Da Nang", brandSignatures: ["furama"] },
  { name: "InterContinental Danang Sun Peninsula Resort", city: "Da Nang", brandSignatures: ["intercontinental danang", "intercontinental da nang", "sun peninsula"] },
  { name: "TIA Wellness Ocean Resort Đà Nẵng", city: "Da Nang", brandSignatures: ["tia wellness"] },
  { name: "Hyatt Regency Danang Resort & Spa", city: "Da Nang", brandSignatures: ["hyatt regency"] },
  { name: "Premier Village Danang Resort & Villas", city: "Da Nang", brandSignatures: ["premier village danang", "premier village da nang"] },
  { name: "Novotel Danang Premier Han River", city: "Da Nang", brandSignatures: ["novotel danang", "novotel da nang", "novotel han river", "novotel"] },
  { name: "Sala Danang Beach & Riverside Suites", city: "Da Nang", brandSignatures: ["sala danang", "sala da nang"] },

  // TP. Hồ Chí Minh
  { name: "Rex Hotel Sài Gòn", city: "Ho Chi Minh", brandSignatures: ["rex hotel", "khach san rex", "rex sai gon", "rex saigon"] },
  { name: "Park Hyatt Saigon Sky Penthouse", city: "Ho Chi Minh", brandSignatures: ["park hyatt"] },
  { name: "Sherwood Residence Sài Gòn", city: "Ho Chi Minh", brandSignatures: ["sherwood"] },
  { name: "An Lâm Retreats Saigon River", city: "Ho Chi Minh", brandSignatures: ["an lam"] },
  { name: "Villa Song Saigon Thảo Điền", city: "Ho Chi Minh", brandSignatures: ["villa song"] },
  { name: "The Reverie Saigon Nguyễn Huệ", city: "Ho Chi Minh", brandSignatures: ["the reverie", "reverie saigon", "reverie"] },
  { name: "Somerset Chancellor Court Bến Thành", city: "Ho Chi Minh", brandSignatures: ["somerset", "chancellor court"] },
  { name: "Khách sạn Bông Sen Sài Gòn", city: "Ho Chi Minh", brandSignatures: ["khach san bong sen", "bong sen sai gon"] },

  // Hà Nội
  { name: "InterContinental Hanoi Westlake", city: "Ha Noi", brandSignatures: ["intercontinental hanoi", "intercontinental ha noi", "intercontinental westlake"] },
  { name: "Sheraton Hanoi Hồ Tây Villas", city: "Ha Noi", brandSignatures: ["sheraton hanoi", "sheraton ha noi", "sheraton ho tay"] },
  { name: "Apricot Hotel Hoàn Kiếm Hà Nội", city: "Ha Noi", brandSignatures: ["apricot hotel", "khach san apricot"] },
  { name: "Sofitel Legend Metropole Hà Nội", city: "Ha Noi", brandSignatures: ["sofitel", "metropole"] },
  { name: "Khách sạn Văn Miếu Boutique Hà Nội", city: "Ha Noi", brandSignatures: ["van mieu boutique", "khach san van mieu"] },

  // Khánh Hòa - Nha Trang
  { name: "Amiana Resort Nha Trang", city: "Khanh Hoa", brandSignatures: ["amiana"] },
  { name: "Vinpearl Resort & Spa Nha Trang Bay", city: "Khanh Hoa", brandSignatures: ["vinpearl resort nha trang", "vinpearl nha trang"] },
  { name: "Gran Meliá Nha Trang Pool Villas", city: "Khanh Hoa", brandSignatures: ["gran melia"] },
  { name: "Sheraton Nha Trang Hotel & Penthouse", city: "Khanh Hoa", brandSignatures: ["sheraton nha trang"] },
  { name: "Citadines Bayfront Nha Trang", city: "Khanh Hoa", brandSignatures: ["citadines bayfront", "citadines nha trang"] },

  // Kiên Giang - Phú Quốc, Hà Tiên, Rạch Giá
  { name: "JW Marriott Phu Quoc Emerald Bay Resort", city: "Kien Giang", brandSignatures: ["jw marriott", "marriott phu quoc", "emerald bay"] },
  { name: "Salinda Resort & Hotel Dương Đông Phú Quốc", city: "Kien Giang", brandSignatures: ["salinda"] },
  { name: "Premier Residences Bãi Sao Phú Quốc", city: "Kien Giang", brandSignatures: ["premier residences"] },
  { name: "Regent Phu Quoc Beach Resort & Spa", city: "Kien Giang", brandSignatures: ["regent phu quoc"] },
  { name: "New World Phu Quoc Bãi Sao Villas", city: "Kien Giang", brandSignatures: ["new world phu quoc"] },
  { name: "Seashells Phu Quoc Hotel & Spa", city: "Kien Giang", brandSignatures: ["seashells"] },
  { name: "Khách sạn Hải Phượng Mũi Nai Hà Tiên", city: "Kien Giang", brandSignatures: ["khach san hai phuong", "hai phuong mui nai"] },
  { name: "Đông Hồ Garden Homestay Hà Tiên", city: "Kien Giang", brandSignatures: ["dong ho garden"] },
  { name: "Mũi Nai Beach Resort Hà Tiên", city: "Kien Giang", brandSignatures: ["mui nai beach resort"] },
  { name: "River Hotel Hà Tiên Seaview", city: "Kien Giang", brandSignatures: ["river hotel ha tien"] },
  { name: "Khách sạn Hòa Bình Rạch Giá", city: "Kien Giang", brandSignatures: ["hoa binh rach gia"] },

  // Lâm Đồng - Đà Lạt
  { name: "Ana Mandara Villas Dalat Resort & Spa", city: "Lam Dong", brandSignatures: ["ana mandara"] },
  { name: "Dalat Edensee Lake Resort & Spa", city: "Lam Dong", brandSignatures: ["dalat edensee", "edensee"] },
  { name: "Terracotta Hotel & Pine Forest Resort Đà Lạt", city: "Lam Dong", brandSignatures: ["terracotta"] },
  { name: "Mercure Dalat Resort Hồ Xuân Hương", city: "Lam Dong", brandSignatures: ["mercure dalat", "mercure da lat"] },
  { name: "Hôtel Colline Đà Lạt Center", city: "Lam Dong", brandSignatures: ["hotel colline", "khach san colline", "colline da lat"] },
  { name: "Đợi Một Người Pine Homestay Đà Lạt", city: "Lam Dong", brandSignatures: ["doi mot nguoi"] },

  // Quảng Nam - Hội An
  { name: "An Bàng Garden Homestay Hội An", city: "Quang Nam", brandSignatures: ["an bang garden"] },
  { name: "Anantara Hoi An River & Beach Resort", city: "Quang Nam", brandSignatures: ["anantara hoi an"] },
  { name: "Four Seasons The Nam Hai Hội An", city: "Quang Nam", brandSignatures: ["four seasons", "the nam hai", "nam hai hoi an"] },
  { name: "Victoria Hội An Beach Resort & Penthouse", city: "Quang Nam", brandSignatures: ["victoria hoi an"] },
  { name: "La Siesta Hoi An Resort & Spa", city: "Quang Nam", brandSignatures: ["la siesta"] },

  // Bà Rịa - Vũng Tàu & Côn Đảo
  { name: "Malibu Beach Hotel Vũng Tàu", city: "Ba Ria - Vung Tau", brandSignatures: ["malibu beach", "malibu vung tau", "khach san malibu"] },
  { name: "The Grand Hồ Tràm Strip Resort", city: "Ba Ria - Vung Tau", brandSignatures: ["the grand ho tram", "grand ho tram"] },
  { name: "An Hoa Residence & Homestay Long Hải", city: "Ba Ria - Vung Tau", brandSignatures: ["an hoa residence"] },
  { name: "Marina Bay Vũng Tàu Resort & Penthouse", city: "Ba Ria - Vung Tau", brandSignatures: ["marina bay vung tau"] },
  { name: "The Imperial Hotel & Beach Resort Vũng Tàu", city: "Ba Ria - Vung Tau", brandSignatures: ["the imperial", "imperial vung tau", "khach san imperial"] },
  { name: "Mercure Vũng Tàu Nghinh Phong Villas", city: "Ba Ria - Vung Tau", brandSignatures: ["mercure vung tau"] },
  { name: "Pullman Vũng Tàu Ocean Penthouse", city: "Ba Ria - Vung Tau", brandSignatures: ["pullman vung tau"] },
  { name: "Six Senses Côn Đảo Resort", city: "Ba Ria - Vung Tau", brandSignatures: ["six senses"] },

  // Huế
  { name: "Banyan Tree Lăng Cô & Hương Giang Resort Huế", city: "Hue", brandSignatures: ["banyan tree"] },
  { name: "Ancient Hue Garden Houses – Kinh Thành Huế", city: "Hue", brandSignatures: ["ancient hue"] },
  { name: "Silk Path Grand Hue Hotel & Perfume River", city: "Hue", brandSignatures: ["silk path"] },
  { name: "Azerai La Résidence Đại Nội Huế", city: "Hue", brandSignatures: ["azerai la residence", "azerai hue", "la residence hue"] },

  // Quảng Ninh - Hạ Long
  { name: "Vinpearl Resort & Spa Hạ Long", city: "Quang Ninh", brandSignatures: ["vinpearl resort ha long", "vinpearl ha long"] },
  { name: "Premier Village Ha Long & Tuần Châu Villas", city: "Quang Ninh", brandSignatures: ["premier village ha long"] },
  { name: "Citadines Marina Hạ Long", city: "Quang Ninh", brandSignatures: ["citadines marina", "citadines ha long"] },
  { name: "À La Carte Hạ Long Bay Suites", city: "Quang Ninh", brandSignatures: ["a la carte"] },

  // Lào Cai - Sa Pa
  { name: "Topas Ecolodge Sa Pa Resort", city: "Lao Cai", brandSignatures: ["topas ecolodge", "topas sapa", "topas sa pa"] },
  { name: "Ville De Mont Mountain Resort Sa Pa", city: "Lao Cai", brandSignatures: ["ville de mont"] },
  { name: "Hôtel de la Coupole - MGallery Sa Pa", city: "Lao Cai", brandSignatures: ["la coupole", "de la coupole", "mgallery sa pa", "mgallery sapa"] },
  { name: "Eco Palms House Bản Cát Cát Sa Pa", city: "Lao Cai", brandSignatures: ["eco palms"] },

  // Bình Định - Quy Nhơn
  { name: "FLC Luxury Resort Quy Nhơn – Eo Gió", city: "Binh Dinh", brandSignatures: ["flc quy nhon", "flc luxury quy nhon"] },
  { name: "Anantara Quy Nhon Cliffside Villas", city: "Binh Dinh", brandSignatures: ["anantara quy nhon"] },
  { name: "Anya Premier Hotel Quy Nhơn", city: "Binh Dinh", brandSignatures: ["anya premier"] },
  { name: "Fleur De Lys Hotel Quy Nhơn", city: "Binh Dinh", brandSignatures: ["fleur de lys"] },

  // Bình Thuận - Mũi Né
  { name: "The Anam Mũi Né Beach Resort", city: "Binh Thuan", brandSignatures: ["the anam", "anam mui ne"] },
  { name: "Anantara Mũi Né Resort & Villas", city: "Binh Thuan", brandSignatures: ["anantara mui ne"] },
  { name: "Centara Mirage Resort Mũi Né", city: "Binh Thuan", brandSignatures: ["centara mirage", "centara mui ne"] },
  { name: "Pandanus Resort & Boutique Mũi Né", city: "Binh Thuan", brandSignatures: ["pandanus"] },

  // Phú Yên
  { name: "Rosa Alba Resort & Villas Tuy Hòa", city: "Phu Yen", brandSignatures: ["rosa alba"] },
  { name: "Zannier Hotels Bãi San Hô Phú Yên", city: "Phu Yen", brandSignatures: ["zannier", "bai san ho"] },
  { name: "Sala Grand Tuy Hòa Hotel", city: "Phu Yen", brandSignatures: ["sala grand"] },
  { name: "Stelia Beach Resort Phú Yên", city: "Phu Yen", brandSignatures: ["stelia"] },

  // Ninh Bình
  { name: "Emeralda Resort Ninh Bình – Tràng An", city: "Ninh Binh", brandSignatures: ["emeralda"] },
  { name: "Jiva Hoa Lư Retreat & Hang Múa Villas", city: "Ninh Binh", brandSignatures: ["jiva hoa lu"] },
  { name: "Ninh Bình Legend Hotel & Conventions", city: "Ninh Binh", brandSignatures: ["ninh binh legend"] },
  { name: "Tam Cốc Garden Resort & Homestay", city: "Ninh Binh", brandSignatures: ["tam coc garden"] },

  // Cần Thơ
  { name: "Ninh Kiều Riverside Hotel Cần Thơ", city: "Can Tho", brandSignatures: ["ninh kieu riverside"] },
  { name: "Mekong Rustic Homestay Cần Thơ", city: "Can Tho", brandSignatures: ["mekong rustic"] },
  { name: "Azerai Cần Thơ Resort", city: "Can Tho", brandSignatures: ["azerai can tho"] },
  { name: "Victoria Cần Thơ & Cái Răng Villas", city: "Can Tho", brandSignatures: ["victoria can tho"] },
  { name: "Sheraton Cần Thơ Hotel", city: "Can Tho", brandSignatures: ["sheraton can tho"] },
  { name: "Nguyễn Shack Mekong Homestay Cần Thơ", city: "Can Tho", brandSignatures: ["nguyen shack"] },

  // Hải Phòng - Cát Bà & Đồ Sơn
  { name: "Flamingo Cát Bà Beach Resort", city: "Hai Phong", brandSignatures: ["flamingo cat ba", "flamingo"] },
  { name: "Hòn Dấu Resort & Villas Đồ Sơn", city: "Hai Phong", brandSignatures: ["hon dau resort"] },
  { name: "Mercure Hải Phòng Hotel", city: "Hai Phong", brandSignatures: ["mercure hai phong"] },
  { name: "Hôtel Perle d'Orient Cát Bà - MGallery", city: "Hai Phong", brandSignatures: ["perle d orient", "mgallery cat ba"] },

  // An Giang
  { name: "Victoria Núi Sam Lodge Châu Đốc", city: "An Giang", brandSignatures: ["victoria nui sam"] },
  { name: "Sang Như Ngọc Resort Thất Sơn An Giang", city: "An Giang", brandSignatures: ["sang nhu ngoc"] },
  { name: "Khách sạn Đông Xuyên Long Xuyên", city: "An Giang", brandSignatures: ["khach san dong xuyen", "dong xuyen long xuyen"] },
  { name: "Victoria Châu Đốc Hotel", city: "An Giang", brandSignatures: ["victoria chau doc"] },

  // Sơn La - Mộc Châu
  { name: "Mộc Châu Island Mountain Park & Resort", city: "Son La", brandSignatures: ["moc chau island"] },
  { name: "Phoenix Mộc Châu Pine Resort", city: "Son La", brandSignatures: ["phoenix moc chau"] },
  { name: "Mường Thanh Holiday Mộc Châu Hotel", city: "Son La", brandSignatures: ["muong thanh holiday moc chau", "muong thanh moc chau"] },
  { name: "Mama's House Bản Áng Homestay Mộc Châu", city: "Son La", brandSignatures: ["mamas house", "mama s house"] },

  // Discovery Stays
  { name: "Khách sạn Phố Hiến Hưng Yên", city: "Hung Yen", brandSignatures: ["khach san pho hien", "pho hien hung yen"] },
  { name: "Khách sạn Kinh Bắc Từ Sơn, Bắc Ninh", city: "Bac Ninh", brandSignatures: ["khach san kinh bac", "kinh bac tu son"] },
  { name: "Meliá Vinpearl Hotel Tây Ninh", city: "Tay Ninh", brandSignatures: ["melia vinpearl tay ninh", "melia tay ninh", "vinpearl tay ninh"] }
];

const MULTI_CITY_CHAIN_BRANDS: Array<{ pattern: RegExp; canonicalBrand: string }> = [
  { pattern: /\bmuong thanh(?:\s+(?:luxury|grand|holiday))?\b/, canonicalBrand: "Mường Thanh" },
  { pattern: /\bsojo(?:\s+hotel)?\b/, canonicalBrand: "SOJO Hotel" },
  { pattern: /\bmandala(?:\s+hotel)?\b/, canonicalBrand: "Mandala Hotel" },
  { pattern: /\bflc(?:\s+(?:grand|luxury))?\b/, canonicalBrand: "FLC" },
  { pattern: /\bttc(?:\s+(?:hotel|resort))?\b/, canonicalBrand: "TTC" },
  { pattern: /\bhoa sen boutique\b/, canonicalBrand: "Hoa Sen Boutique" },
  { pattern: /\bkhach san hoa binh\b/, canonicalBrand: "Khách sạn Hòa Bình" },
  { pattern: /\bkhach san hoang gia\b/, canonicalBrand: "Khách sạn Hoàng Gia" },
  { pattern: /\bkhach san dong duong\b/, canonicalBrand: "Khách sạn Đông Dương" },
  { pattern: /\ban nhien garden\b/, canonicalBrand: "An Nhiên Garden Homestay" },
  { pattern: /\blang xanh garden\b/, canonicalBrand: "Làng Xanh Garden Homestay" },
  { pattern: /\bmoc nhien garden\b/, canonicalBrand: "Mộc Nhiên Garden Homestay" },
  { pattern: /\bnha vuon binh yen\b/, canonicalBrand: "Nhà Vườn Bình Yên Homestay" },
  { pattern: /\bvinpearl discovery\b/, canonicalBrand: "Vinpearl Discovery" },
  { pattern: /\bsheraton\b/, canonicalBrand: "Sheraton" },
  { pattern: /\bintercontinental\b/, canonicalBrand: "InterContinental" },
  { pattern: /\bmercure\b/, canonicalBrand: "Mercure" },
  { pattern: /\bcitadines\b/, canonicalBrand: "Citadines" },
  { pattern: /\banantara\b/, canonicalBrand: "Anantara" },
  { pattern: /\bazerai\b/, canonicalBrand: "Azerai" },
  { pattern: /\bpullman\b/, canonicalBrand: "Pullman" },
  { pattern: /\bmelia\b/, canonicalBrand: "Meliá" }
];

export interface MatchedHotelResult {
  hotelName: string;
  city: string | null;
  matchedPhrases: string[];
}

/**
 * Matches an explicit hotel or hospitality brand mentioned inside a natural Vietnamese
 * chat or voice message. Returns the canonical `hotelName` (and `city` when uniquely identified),
 * plus `matchedPhrases` so the caller can shield words inside the proper hotel name
 * (e.g. "Villa" in "Villa Song", "Penthouse" in "Park Hyatt Saigon Sky Penthouse")
 * from falsely forcing room-tier filters.
 */
export function matchRealisticHotelInText(
  rawMessage: string,
  dynamicHotels?: Array<{ name: string; city: string | null }>
): MatchedHotelResult | null {
  const foldedMsg = ` ${foldHotelAscii(rawMessage)} `;
  if (foldedMsg.trim().length < 3) return null;

  // 1. Exact full-name match against dynamic DB hotels (if provided) and curated directory
  const allExactCandidates: Array<{ name: string; city: string | null; folded: string }> = [];
  if (dynamicHotels?.length) {
    for (const h of dynamicHotels) {
      const f = foldHotelAscii(h.name);
      if (f.split(" ").length >= 3) {
        allExactCandidates.push({ name: h.name, city: h.city, folded: f });
      }
    }
  }
  for (const h of CURATED_HOTEL_DIRECTORY) {
    const f = foldHotelAscii(h.name);
    allExactCandidates.push({ name: h.name, city: h.city, folded: f });
  }
  allExactCandidates.sort((a, b) => b.folded.length - a.folded.length);

  for (const cand of allExactCandidates) {
    if (foldedMsg.includes(` ${cand.folded} `)) {
      return {
        hotelName: cand.name,
        city: cand.city,
        matchedPhrases: [cand.folded]
      };
    }
  }

  // 2. Curated brand-signature match (prioritizing longer / more specific brand+city signatures first)
  const signatureCandidates: Array<{ sig: string; entry: KnownHotelEntry }> = [];
  for (const entry of CURATED_HOTEL_DIRECTORY) {
    for (const sig of entry.brandSignatures) {
      const cleanSig = foldHotelAscii(sig);
      if (cleanSig) signatureCandidates.push({ sig: cleanSig, entry });
    }
  }
  signatureCandidates.sort((a, b) => b.sig.length - a.sig.length);

  for (const { sig, entry } of signatureCandidates) {
    if (foldedMsg.includes(` ${sig} `)) {
      return {
        hotelName: entry.name,
        city: entry.city,
        matchedPhrases: [foldHotelAscii(entry.name), sig]
      };
    }
  }

  // 3. Multi-city chain brand match (e.g. "Mường Thanh Luxury Bắc Ninh", "SOJO Hotel Thái Bình", or bare "khách sạn Mường Thanh")
  for (const chain of MULTI_CITY_CHAIN_BRANDS) {
    const m = foldedMsg.match(chain.pattern);
    if (!m) continue;
    const brandFold = foldHotelAscii(chain.canonicalBrand);
    if (dynamicHotels?.length) {
      // Check if any DB hotel of this chain also has its city mentioned in the message
      for (const h of dynamicHotels) {
        const hFold = foldHotelAscii(h.name);
        const cFold = foldHotelAscii(h.city);
        if (hFold.includes(brandFold) && cFold && foldedMsg.includes(` ${cFold} `)) {
          return {
            hotelName: h.name,
            city: h.city,
            matchedPhrases: [hFold, m[0].trim()]
          };
        }
      }
    }
    return {
      hotelName: chain.canonicalBrand,
      city: null,
      matchedPhrases: [m[0].trim()]
    };
  }

  return null;
}
