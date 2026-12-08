import { resolveRealisticHotelName } from "./realistic-hotel-names";

const PROVINCE_AND_PLACE_MAP: Record<string, string> = {
  "an giang": "An Giang",
  "ba ria - vung tau": "Bà Rịa - Vũng Tàu",
  "ba ria vung tau": "Bà Rịa - Vũng Tàu",
  "vung tau": "Vũng Tàu",
  "xuyen moc": "Xuyên Mộc",
  "con dao": "Côn Đảo",
  "bac giang": "Bắc Giang",
  "bac kan": "Bắc Kạn",
  "bac lieu": "Bạc Liêu",
  "bac ninh": "Bắc Ninh",
  "ben tre": "Bến Tre",
  "binh dinh": "Bình Định",
  "quy nhon": "Quy Nhơn",
  "binh duong": "Bình Dương",
  "binh phuoc": "Bình Phước",
  "binh thuan": "Bình Thuận",
  "mui ne": "Mũi Né",
  "phan thiet": "Phan Thiết",
  "ca mau": "Cà Mau",
  "can tho": "Cần Thơ",
  "ninh kieu": "Ninh Kiều",
  "cai rang": "Cái Răng",
  "cao bang": "Cao Bằng",
  "da nang": "Đà Nẵng",
  "ngu hanh son": "Ngũ Hành Sơn",
  "son tra": "Sơn Trà",
  "hai chau": "Hải Châu",
  "hoa vang": "Hòa Vang",
  "hoa ninh": "Hòa Ninh",
  "thanh khe": "Thanh Khê",
  "lien chieu": "Liên Chiểu",
  "cam le": "Cẩm Lệ",
  "ba na": "Bà Nà",
  "dak lak": "Đắk Lắk",
  "buon ma thuot": "Buôn Ma Thuột",
  "dak nong": "Đắk Nông",
  "dien bien": "Điện Biên",
  "dong nai": "Đồng Nai",
  "dong thap": "Đồng Tháp",
  "gia lai": "Gia Lai",
  "pleiku": "Pleiku",
  "ha giang": "Hà Giang",
  "ha nam": "Hà Nam",
  "ha noi": "Hà Nội",
  "hoan kiem": "Hoàn Kiếm",
  "tay ho": "Tây Hồ",
  "ba dinh": "Ba Đình",
  "cau giay": "Cầu Giấy",
  "dong da": "Đống Đa",
  "hai ba trung": "Hai Bà Trưng",
  "ha tinh": "Hà Tĩnh",
  "hai duong": "Hải Dương",
  "hai phong": "Hải Phòng",
  "cat ba": "Cát Bà",
  "do son": "Đồ Sơn",
  "hau giang": "Hậu Giang",
  "hoa binh": "Hòa Bình",
  "mai chau": "Mai Châu",
  "ho chi minh": "TP. Hồ Chí Minh",
  "tp ho chi minh": "TP. Hồ Chí Minh",
  "tp. ho chi minh": "TP. Hồ Chí Minh",
  "sai gon": "TP. Hồ Chí Minh",
  "quan 1": "Quận 1",
  "quan 2": "Quận 2",
  "quan 3": "Quận 3",
  "quan 4": "Quận 4",
  "quan 5": "Quận 5",
  "quan 7": "Quận 7",
  "binh thanh": "Bình Thạnh",
  "phu nhuan": "Phú Nhuận",
  "thao dien": "Thảo Điền",
  "thu duc": "Thủ Đức",
  "hung yen": "Hưng Yên",
  "khanh hoa": "Khánh Hòa",
  "nha trang": "Nha Trang",
  "cam ranh": "Cam Ranh",
  "ninh van": "Ninh Vân",
  "kien giang": "Kiên Giang",
  "phu quoc": "Phú Quốc",
  "ha tien": "Hà Tiên",
  "duong dong": "Dương Đông",
  "an thoi": "An Thới",
  "rach gia": "Rạch Giá",
  "kon tum": "Kon Tum",
  "mang den": "Măng Đen",
  "lai chau": "Lai Châu",
  "lam dong": "Lâm Đồng",
  "da lat": "Đà Lạt",
  "bao loc": "Bảo Lộc",
  "lang son": "Lạng Sơn",
  "lao cai": "Lào Cai",
  "sa pa": "Sa Pa",
  "sapa": "Sa Pa",
  "long an": "Long An",
  "nam dinh": "Nam Định",
  "nghe an": "Nghệ An",
  "vinh": "TP. Vinh",
  "cua lo": "Cửa Lò",
  "ninh binh": "Ninh Bình",
  "trang an": "Tràng An",
  "tam coc": "Tam Cốc",
  "hoa lu": "Hoa Lư",
  "ninh thuan": "Ninh Thuận",
  "vinh hy": "Vĩnh Hy",
  "phan rang": "Phan Rang",
  "phu tho": "Phú Thọ",
  "phu yen": "Phú Yên",
  "tuy hoa": "Tuy Hòa",
  "quang binh": "Quảng Bình",
  "dong hoi": "Đồng Hới",
  "phong nha": "Phong Nha",
  "quang nam": "Quảng Nam",
  "hoi an": "Hội An",
  "cam an": "Cẩm An",
  "cam chau": "Cẩm Châu",
  "tam ky": "Tam Kỳ",
  "quang ngai": "Quảng Ngãi",
  "ly son": "Lý Sơn",
  "quang ninh": "Quảng Ninh",
  "ha long": "Hạ Long",
  "bai chay": "Bãi Cháy",
  "tuan chau": "Tuần Châu",
  "yen tu": "Yên Tử",
  "quang tri": "Quảng Trị",
  "soc trang": "Sóc Trăng",
  "son la": "Sơn La",
  "moc chau": "Mộc Châu",
  "tay ninh": "Tây Ninh",
  "thai binh": "Thái Bình",
  "thai nguyen": "Thái Nguyên",
  "thanh hoa": "Thanh Hóa",
  "sam son": "Sầm Sơn",
  "pu luong": "Pù Luông",
  "thua thien hue": "Thừa Thiên Huế",
  "hue": "Huế",
  "lang co": "Lăng Cô",
  "tien giang": "Tiền Giang",
  "my tho": "Mỹ Tho",
  "tra vinh": "Trà Vinh",
  "tuyen quang": "Tuyên Quang",
  "vinh long": "Vĩnh Long",
  "vinh phuc": "Vĩnh Phúc",
  "tam dao": "Tam Đảo",
  "dai lai": "Đại Lải",
  "yen bai": "Yên Bái",
  "mu cang chai": "Mù Cang Chải",
  "long xuyen": "Long Xuyên",
  "chau doc": "Châu Đốc",
  "thu dau mot": "Thủ Dầu Một",
  "dong xoai": "Đồng Xoài",
  "gia nghia": "Gia Nghĩa",
  "dien bien phu": "Điện Biên Phủ",
  "bien hoa": "Biên Hòa",
  "cao lanh": "Cao Lãnh",
  "sa dec": "Sa Đéc",
  "phu ly": "Phủ Lý",
  "hong bang": "Hồng Bàng",
  "vi thanh": "Vị Thanh",
  "tan an": "Tân An",
  "viet tri": "Việt Trì",
  "dong ha": "Đông Hà",
  "long dien": "Long Điền",
  "long hai": "Long Hải",
  "ho tram": "Hồ Tràm"
};

const PHRASE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bDuong Vo Nguyen Giap\b/gi, "Đường Võ Nguyên Giáp"],
  [/\bVo Nguyen Giap\b/gi, "Võ Nguyên Giáp"],
  [/\bDuong Tran Phu\b/gi, "Đường Trần Phú"],
  [/\bTran Phu\b/gi, "Trần Phú"],
  [/\bDuong Nguyen Hue\b/gi, "Đường Nguyễn Huệ"],
  [/\bNguyen Hue\b/gi, "Nguyễn Huệ"],
  [/\bDuong Pham Van Dong\b/gi, "Đường Phạm Văn Đồng"],
  [/\bPham Van Dong\b/gi, "Phạm Văn Đồng"],
  [/\bDuong Hoang Sa\b/gi, "Đường Hoàng Sa"],
  [/\bHoang Sa\b/gi, "Hoàng Sa"],
  [/\bDuong Truong Sa\b/gi, "Đường Trường Sa"],
  [/\bTruong Sa\b/gi, "Trường Sa"],
  [/\bDuong Hung Vuong\b/gi, "Đường Hùng Vương"],
  [/\bHung Vuong\b/gi, "Hùng Vương"],
  [/\bDuong Le Loi\b/gi, "Đường Lê Lợi"],
  [/\bLe Loi\b/gi, "Lê Lợi"],
  [/\bDuong Hai Ba Trung\b/gi, "Đường Hai Bà Trưng"],
  [/\bDuong Thuy Van\b/gi, "Đường Thùy Vân"],
  [/\bThuy Van\b/gi, "Thùy Vân"],
  [/\bHoang Hoa Tham\b/gi, "Hoàng Hoa Thám"],
  [/\bBai Truoc\b/gi, "Bãi Trước"],
  [/\bBai Sau\b/gi, "Bãi Sau"],
  [/\bBen Ninh Kieu\b/gi, "Bến Ninh Kiều"],
  [/\bDia chi tam thoi\b/gi, "Khu trung tâm điểm đến"],
  [/\bBa Ria\s*-\s*Vung Tau\b/gi, "Bà Rịa - Vũng Tàu"],
  [/\bThua Thien Hue\b/gi, "Thừa Thiên Huế"],
  [/\bTP\.?\s*Ho Chi Minh\b/gi, "TP. Hồ Chí Minh"],
  [/\bHo Chi Minh\b/gi, "TP. Hồ Chí Minh"],
  [/\bNgu Hanh Son\b/gi, "Ngũ Hành Sơn"],
  [/\bHoa Vang\b/gi, "Hòa Vang"],
  [/\bHoa Ninh\b/gi, "Hòa Ninh"],
  [/\bSon Tra\b/gi, "Sơn Trà"],
  [/\bHai Chau\b/gi, "Hải Châu"],
  [/\bThanh Khe\b/gi, "Thanh Khê"],
  [/\bLien Chieu\b/gi, "Liên Chiểu"],
  [/\bNinh Kieu\b/gi, "Ninh Kiều"],
  [/\bCai Rang\b/gi, "Cái Răng"],
  [/\bDuong Dong\b/gi, "Dương Đông"],
  [/\bPhu Quoc\b/gi, "Phú Quốc"],
  [/\bHa Tien\b/gi, "Hà Tiên"],
  [/\bNha Trang\b/gi, "Nha Trang"],
  [/\bCam Ranh\b/gi, "Cam Ranh"],
  [/\bHoi An\b/gi, "Hội An"],
  [/\bHa Long\b/gi, "Hạ Long"],
  [/\bBai Chay\b/gi, "Bãi Cháy"],
  [/\bDa Lat\b/gi, "Đà Lạt"],
  [/\bSa Pa\b/gi, "Sa Pa"],
  [/\bVung Tau\b/gi, "Vũng Tàu"],
  [/\bXuyen Moc\b/gi, "Xuyên Mộc"],
  [/\bMui Ne\b/gi, "Mũi Né"],
  [/\bPhan Thiet\b/gi, "Phan Thiết"],
  [/\bQuy Nhon\b/gi, "Quy Nhơn"],
  [/\bCat Ba\b/gi, "Cát Bà"],
  [/\bTam Dao\b/gi, "Tam Đảo"],
  [/\bMoc Chau\b/gi, "Mộc Châu"],
  [/\bTrang An\b/gi, "Tràng An"],
  [/\bPhong Nha\b/gi, "Phong Nha"],
  [/\bDa Nang\b/gi, "Đà Nẵng"],
  [/\bCan Tho\b/gi, "Cần Thơ"],
  [/\bKien Giang\b/gi, "Kiên Giang"],
  [/\bKhanh Hoa\b/gi, "Khánh Hòa"],
  [/\bQuang Nam\b/gi, "Quảng Nam"],
  [/\bQuang Ninh\b/gi, "Quảng Ninh"],
  [/\bQuang Binh\b/gi, "Quảng Bình"],
  [/\bQuang Ngai\b/gi, "Quảng Ngãi"],
  [/\bQuang Tri\b/gi, "Quảng Trị"],
  [/\bLam Dong\b/gi, "Lâm Đồng"],
  [/\bLao Cai\b/gi, "Lào Cai"],
  [/\bHa Noi\b/gi, "Hà Nội"],
  [/\bHai Phong\b/gi, "Hải Phòng"],
  [/\bNinh Binh\b/gi, "Ninh Bình"],
  [/\bNinh Thuan\b/gi, "Ninh Thuận"],
  [/\bBinh Thuan\b/gi, "Bình Thuận"],
  [/\bBinh Dinh\b/gi, "Bình Định"],
  [/\bBinh Duong\b/gi, "Bình Dương"],
  [/\bBinh Phuoc\b/gi, "Bình Phước"],
  [/\bPhu Yen\b/gi, "Phú Yên"],
  [/\bPhu Tho\b/gi, "Phú Thọ"],
  [/\bBac Ninh\b/gi, "Bắc Ninh"],
  [/\bBac Giang\b/gi, "Bắc Giang"],
  [/\bBac Kan\b/gi, "Bắc Kạn"],
  [/\bBac Lieu\b/gi, "Bạc Liêu"],
  [/\bCa Mau\b/gi, "Cà Mau"],
  [/\bBen Tre\b/gi, "Bến Tre"],
  [/\bSoc Trang\b/gi, "Sóc Trăng"],
  [/\bTra Vinh\b/gi, "Trà Vinh"],
  [/\bVinh Long\b/gi, "Vĩnh Long"],
  [/\bVinh Phuc\b/gi, "Vĩnh Phúc"],
  [/\bTien Giang\b/gi, "Tiền Giang"],
  [/\bHau Giang\b/gi, "Hậu Giang"],
  [/\bDong Thap\b/gi, "Đồng Tháp"],
  [/\bDong Nai\b/gi, "Đồng Nai"],
  [/\bTay Ninh\b/gi, "Tây Ninh"],
  [/\bDak Lak\b/gi, "Đắk Lắk"],
  [/\bDak Nong\b/gi, "Đắk Nông"],
  [/\bHa Giang\b/gi, "Hà Giang"],
  [/\bCao Bang\b/gi, "Cao Bằng"],
  [/\bLang Son\b/gi, "Lạng Sơn"],
  [/\bTuyen Quang\b/gi, "Tuyên Quang"],
  [/\bThai Nguyen\b/gi, "Thái Nguyên"],
  [/\bThai Binh\b/gi, "Thái Bình"],
  [/\bNam Dinh\b/gi, "Nam Định"],
  [/\bHa Nam\b/gi, "Hà Nam"],
  [/\bHung Yen\b/gi, "Hưng Yên"],
  [/\bHai Duong\b/gi, "Hải Dương"],
  [/\bHoa Binh\b/gi, "Hòa Bình"],
  [/\bSon La\b/gi, "Sơn La"],
  [/\bDien Bien\b/gi, "Điện Biên"],
  [/\bLai Chau\b/gi, "Lai Châu"],
  [/\bYen Bai\b/gi, "Yên Bái"],
  [/\bThanh Hoa\b/gi, "Thanh Hóa"],
  [/\bNghe An\b/gi, "Nghệ An"],
  [/\bHa Tinh\b/gi, "Hà Tĩnh"],
  [/\bSai Gon\b/gi, "Sài Gòn"],
  [/\bLong Hai\b/gi, "Long Hải"],
  [/\bCon Dao\b/gi, "Côn Đảo"]
];

function stripAccentsLower(input: string): string {
  return String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function formatVietnameseLocation(raw: string | null | undefined): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const direct = PROVINCE_AND_PLACE_MAP[stripAccentsLower(trimmed)];
  if (direct) return direct;

  let formatted = trimmed;
  for (const [pattern, replacement] of PHRASE_REPLACEMENTS) {
    formatted = formatted.replace(pattern, replacement);
  }
  return formatted;
}

export function formatVietnameseHotelName(raw: string | null | undefined): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  let formatted = resolveRealisticHotelName(trimmed);
  for (const [pattern, replacement] of PHRASE_REPLACEMENTS) {
    formatted = formatted.replace(pattern, replacement);
  }
  return formatted;
}

export function formatVietnameseAddress(
  diaChi: string | null | undefined,
  tinhThanh?: string | null | undefined
): string {
  const rawAddress = String(diaChi ?? "")
    .replace(/^Dữ liệu demo tại\s+([^;]+);\s*chưa xác minh địa chỉ thực tế$/i, "Khu trung tâm $1")
    .trim();
  const cityFormatted = formatVietnameseLocation(tinhThanh);

  if (!rawAddress) {
    return cityFormatted || "Địa chỉ đang được cập nhật";
  }

  const parts = rawAddress
    .split(",")
    .map((segment) => formatVietnameseLocation(segment.trim()))
    .filter(Boolean);

  if (cityFormatted) {
    const cityKey = stripAccentsLower(cityFormatted);
    const alreadyHasCity = parts.some((part) => stripAccentsLower(part).includes(cityKey));
    if (!alreadyHasCity) {
      parts.push(cityFormatted);
    }
  }

  const deduped: string[] = [];
  for (const part of parts) {
    const key = stripAccentsLower(part);
    if (!deduped.some((existing) => stripAccentsLower(existing) === key)) {
      deduped.push(part);
    }
  }

  return deduped.join(", ");
}

const STAY_TYPE_MAP: Record<string, string> = {
  hotel: "Khách sạn",
  resort: "Khu nghỉ dưỡng (Resort)",
  homestay: "Nhà nghỉ Homestay",
  penthouse: "Căn hộ tầng cao",
  villa: "Biệt thự (Villa)",
  apartment: "Căn hộ dịch vụ",
  "can ho dich vu": "Căn hộ dịch vụ"
};

export function formatVietnameseStayType(raw: string | null | undefined): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "Khách sạn";
  return STAY_TYPE_MAP[stripAccentsLower(trimmed)] || trimmed;
}

const BED_SHORT_MAP: Record<string, string> = {
  single: "1 giường đơn",
  don: "Giường đơn",
  twin: "2 giường đơn",
  double: "1 giường đôi",
  doi: "Giường đôi",
  queen: "Giường đôi lớn",
  king: "Giường đôi cỡ lớn"
};

const BED_OPTION_MAP: Record<string, string> = {
  single: "1 giường đơn (Single)",
  don: "Giường đơn",
  twin: "2 giường đơn (Twin)",
  double: "1 giường đôi (Double)",
  doi: "Giường đôi",
  queen: "Giường đôi lớn (Queen)",
  king: "Giường đôi cỡ lớn (King)"
};

export function formatVietnameseBedType(raw: string | null | undefined, forSelectOption = false): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const key = stripAccentsLower(trimmed);
  return (forSelectOption ? BED_OPTION_MAP[key] : BED_SHORT_MAP[key]) || trimmed;
}

const VIEW_MAP: Record<string, string> = {
  skyline: "Toàn cảnh thành phố",
  "dia phuong": "Cảnh phố phường",
  bien: "Hướng biển",
  song: "Hướng sông",
  ho: "Hướng hồ",
  "ho boi": "Hướng hồ bơi",
  "pho co": "Hướng phố cổ",
  "san vuon": "Hướng sân vườn",
  vuon: "Hướng vườn",
  "rung thong": "Hướng rừng thông",
  "cho noi": "Hướng chợ nổi",
  "hoang hon": "Hướng ngắm hoàng hôn",
  "thanh pho": "Hướng thành phố",
  "trung tam": "Hướng trung tâm"
};

export function formatVietnameseViewType(raw: string | null | undefined, withDirectionPrefix = true): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const key = stripAccentsLower(trimmed);
  const mapped = VIEW_MAP[key];
  if (mapped) {
    return withDirectionPrefix ? mapped : mapped.replace(/^Hướng\s+/i, "");
  }
  return withDirectionPrefix ? `Hướng ${trimmed.toLowerCase()}` : trimmed;
}

const ROOM_TYPE_SHORT_MAP: Record<string, string> = {
  standard: "Phòng tiêu chuẩn",
  superior: "Phòng rộng thoáng",
  deluxe: "Phòng cao cấp",
  family: "Phòng gia đình",
  suite: "Phòng hạng sang",
  studio: "Căn hộ khép kín",
  vip: "Phòng VIP",
  villa: "Biệt thự riêng",
  homestay: "Phòng Homestay",
  penthouse: "Căn hộ tầng cao"
};

const ROOM_TYPE_OPTION_MAP: Record<string, string> = {
  standard: "Phòng tiêu chuẩn (Standard)",
  superior: "Phòng rộng thoáng (Superior)",
  deluxe: "Phòng cao cấp (Deluxe)",
  family: "Phòng gia đình (Family)",
  suite: "Phòng hạng sang (Suite)",
  studio: "Căn hộ khép kín (Studio)",
  vip: "Phòng VIP",
  villa: "Biệt thự riêng (Villa)",
  homestay: "Phòng Homestay",
  penthouse: "Căn hộ tầng cao (Penthouse)"
};

export function formatVietnameseRoomType(raw: string | null | undefined, forSelectOption = false): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const key = stripAccentsLower(trimmed);
  return (forSelectOption ? ROOM_TYPE_OPTION_MAP[key] : ROOM_TYPE_SHORT_MAP[key]) || trimmed;
}

