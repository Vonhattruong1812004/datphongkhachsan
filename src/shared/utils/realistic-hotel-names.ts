import { formatVietnameseLocation } from "./vi-location";

/**
 * Canonical mapping from legacy synthetic "Bento ..." hotel names to realistic,
 * geographically authentic hotels, resorts, villas, penthouses, and homestays across Vietnam.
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
  "bento rach gia transit hotel": "Khách sạn Sài Gòn – Rạch Giá",
  "bento rạch giá transit hotel": "Khách sạn Sài Gòn – Rạch Giá",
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
  "bento bac ninh discovery stay": "Khách sạn Kinh Bắc Từ Sơn – Bắc Ninh",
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
  "bento nghinh phong & hồ tràm pool villas": "Meliá Hồ Tràm & Nghinh Phong Villas",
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
  // 17. Hải Phòng - Cát Bà
  "bento cát bà lan hạ bay resort & spa hải phòng": "Flamingo Cát Bà Beach Resort",
  "bento đồ sơn & cát bà ocean pool villas": "Hôtel Perle d'Orient Cát Bà & Đồ Sơn Villas",
  "bento hải phòng harbor skyline penthouse": "Mercure Hải Phòng Hotel",
  "bento cát bà emerald bay boutique hotel": "Pullman Hải Phòng Grand Hotel",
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
  "thuan hoa": "Thuận Hóa"
};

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
  const lower = clean
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .trim();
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
  (place: string) => `Khách sạn Sài Gòn – ${place}`,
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
 * Converts any synthetic "Bento ..." hotel name (or already-realistic hotel name)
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

  // If it already doesn't contain "Bento", keep its real name (with Vietnamese place accents polished)
  if (!/\bbento\b/i.test(trimmed)) {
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
    const place = distinctDistrict ? `${distinctDistrict} – ${baseCity}` : baseCity;
    return CENTRAL_HOTEL_BRANDS[seed % CENTRAL_HOTEL_BRANDS.length](place);
  }

  // 5. "Bento <City> Discovery Resort"
  const discResortM = trimmed.match(/^Bento\s+(.+?)\s+Discovery\s+Resort$/i);
  if (discResortM) {
    const baseCity = cityVi || formatPlaceVi(discResortM[1]);
    const place = distinctDistrict ? `${distinctDistrict} – ${baseCity}` : baseCity;
    return `Khu nghỉ dưỡng Sinh thái ${place}`;
  }

  // 6. "Bento <City> Local Homestay"
  const localHomeM = trimmed.match(/^Bento\s+(.+?)\s+Local\s+Homestay$/i);
  if (localHomeM) {
    const baseCity = cityVi || formatPlaceVi(localHomeM[1]);
    const place = distinctDistrict ? `${distinctDistrict} – ${baseCity}` : baseCity;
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
