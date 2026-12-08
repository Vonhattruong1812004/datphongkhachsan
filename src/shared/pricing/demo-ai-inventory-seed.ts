import { query, withTransaction } from "../../config/database";
import { logger } from "../../config/logger";
import { bookingRegions, normalizeRegion } from "../location/booking-regions";
import { roomImageCatalog } from "../media/room-image-catalog";
import { buildVividRoomDescription } from "./demo-content-polish";
import {
  buildRealisticHotelEmail,
  inferCanonicalLocationFromHotel,
  resolveRealisticHotelName
} from "../utils/realistic-hotel-names";

interface LandmarkSeed {
  slug: string;
  name: string;
  city: string;
  district: string;
  type: string;
  keywords: string;
  lat: number;
  lng: number;
  summary: string;
}

interface FlagshipHubConfig {
  code: string;
  city: string;
  cityVi: string;
  district: string;
  lat: number;
  lng: number;
  primaryView: string;
  secondaryView: string;
  specialtyView: string;
  resortName: string;
  resortAddress: string;
  villaName: string;
  villaAddress: string;
  penthouseName: string;
  penthouseAddress: string;
  heritageName: string;
  heritageStayCode: "HOTEL" | "APARTMENT" | "HOMESTAY";
  heritageAddress: string;
}

interface RoomTemplate {
  suffix: string;
  type: string;
  area: number;
  bed: string;
  view: "primary" | "secondary" | "specialty" | "Hồ bơi" | "Thành phố" | "Vườn";
  price: number;
  guests: number;
  priority: number;
}

const LANDMARK_SEEDS: LandmarkSeed[] = [
  { slug: "ai-bien-my-khe-dn", name: "Biển Mỹ Khê", city: "Da Nang", district: "Son Tra", type: "Biển", keywords: "bien my khe, my khe, bien da nang, sat bien", lat: 16.0598, lng: 108.2458, summary: "Bãi biển cát trắng mịn nổi tiếng bậc nhất Đà Nẵng." },
  { slug: "ai-cau-rong-dn", name: "Cầu Rồng Đà Nẵng", city: "Da Nang", district: "Hai Chau", type: "Danh thắng", keywords: "cau rong, cau rong da nang, song han, ban dao son tra", lat: 16.0611, lng: 108.2275, summary: "Biểu tượng trung tâm bên bờ sông Hàn sôi động về đêm." },
  { slug: "ai-ba-na-hills-dn", name: "Bà Nà Hills", city: "Da Nang", district: "Hoa Vang", type: "Khu du lịch", keywords: "ba na hills, ba na, bana, cau vang", lat: 15.9977, lng: 107.9876, summary: "Quần thể nghỉ dưỡng đỉnh núi Chúa và Cầu Vàng." },
  { slug: "ai-pho-co-hoi-an-qn", name: "Phố cổ Hội An", city: "Quang Nam", district: "Hoi An", type: "Di sản", keywords: "pho co hoi an, hoi an, bien an bang, cua dai, chua cau", lat: 15.8775, lng: 108.3262, summary: "Khu phố cổ đèn lồng bên dòng sông Hoài thơ mộng." },
  { slug: "ai-bien-an-bang-qn", name: "Biển An Bàng Hội An", city: "Quang Nam", district: "Hoi An", type: "Biển", keywords: "bien an bang, cua dai, bien hoi an", lat: 15.9136, lng: 108.3397, summary: "Bãi biển yên bình cách phố cổ Hội An vài phút di chuyển." },
  { slug: "ai-kinh-thanh-hue", name: "Kinh thành Huế", city: "Hue", district: "Thuan Hoa", type: "Di sản", keywords: "kinh thanh hue, dai noi, dai noi hue, lang tu duc, cho dong ba, song huong, hue", lat: 16.4698, lng: 107.5784, summary: "Quần thể di tích Cố đô Huế bên dòng sông Hương." },
  { slug: "ai-bien-tran-phu-nt", name: "Biển Trần Phú Nha Trang", city: "Khanh Hoa", district: "Nha Trang", type: "Biển", keywords: "bien tran phu nha trang, nha trang, tran phu", lat: 12.2388, lng: 109.1967, summary: "Cung đường biển trung tâm vịnh Nha Trang." },
  { slug: "ai-vinwonders-nt", name: "VinWonders Nha Trang", city: "Khanh Hoa", district: "Nha Trang", type: "Khu du lịch", keywords: "vinwonders nha trang, vinwonders, vinpearl", lat: 12.2219, lng: 109.2425, summary: "Tổ hợp giải trí và nghỉ dưỡng biển đảo Hòn Tre." },
  { slug: "ai-da-lat-center", name: "Đà Lạt", city: "Lam Dong", district: "Da Lat", type: "Cao nguyên", keywords: "da lat, ho xuan huong, cho dem da lat, rung thong da lat", lat: 11.9404, lng: 108.4383, summary: "Thành phố ngàn hoa với rừng thông và Hồ Xuân Hương mờ sương." },
  { slug: "ai-duong-dong-pq", name: "Dương Đông Phú Quốc", city: "Kien Giang", district: "Phu Quoc", type: "Biển đảo", keywords: "duong dong phu quoc, phu quoc, duong dong, bai sao, dinh cau", lat: 10.2175, lng: 103.9598, summary: "Trung tâm đảo ngọc Phú Quốc nổi tiếng với hoàng hôn biển Tây." },
  { slug: "ai-ha-tien-kg", name: "Hà Tiên", city: "Kien Giang", district: "Ha Tien", type: "Biển", keywords: "ha tien, mui nai, thach dong, nui da dung", lat: 10.3831, lng: 104.4875, summary: "Phố biển thơ mộng miền Tây Nam Bộ với Mũi Nai và Thạch Động." },
  { slug: "ai-nguyen-hue-hcm", name: "Phố đi bộ Nguyễn Huệ", city: "Ho Chi Minh", district: "Quan 1", type: "Trung tâm", keywords: "pho di bo nguyen hue, nguyen hue, cho ben thanh, sai gon, ho chi minh, hcm", lat: 10.7744, lng: 106.7035, summary: "Trục quảng trường sôi động ngay trái tim Quận 1." },
  { slug: "ai-ho-guom-hn", name: "Hồ Gươm Hà Nội", city: "Ha Noi", district: "Hoan Kiem", type: "Di sản", keywords: "ho guom ha noi, ho guom, pho co ha noi, hoan kiem, lang bac, ho tay", lat: 21.0287, lng: 105.8524, summary: "Hồ Hoàn Kiếm và khu Phố Cổ 36 phố phường Thủ đô." },
  { slug: "ai-vung-tau-beach", name: "Vũng Tàu", city: "Ba Ria - Vung Tau", district: "Vung Tau", type: "Biển", keywords: "vung tau, bai sau, bai truoc, ho tram, long hai", lat: 10.3414, lng: 107.0942, summary: "Phố biển Bãi Sau – Mũi Nghinh Phong gần TP.HCM." },
  { slug: "ai-con-dao-brvt", name: "Côn Đảo", city: "Ba Ria - Vung Tau", district: "Con Dao", type: "Biển đảo", keywords: "con dao, con lon, dam trau, dat doc", lat: 8.6852, lng: 106.6091, summary: "Quần đảo hoang sơ với bãi Đầm Trầu và biển xanh ngọc bích." },
  { slug: "ai-quy-nhon-bd", name: "Quy Nhơn", city: "Binh Dinh", district: "Quy Nhon", type: "Biển", keywords: "quy nhon, eo gio, bai xep, ghenh rang, ky co", lat: 13.7696, lng: 109.2314, summary: "Thành phố biển Quy Nhơn hiền hòa gần Kỳ Co – Eo Gió." },
  { slug: "ai-mui-ne-bt", name: "Mũi Né Phan Thiết", city: "Binh Thuan", district: "Phan Thiet", type: "Biển", keywords: "mui ne phan thiet, phan thiet, mui ne, doi cat, suoi tien", lat: 10.9531, lng: 108.2215, summary: "Thiên đường resort biển và đồi cát vàng Phan Thiết – Mũi Né." },
  { slug: "ai-phu-yen-th", name: "Phú Yên", city: "Phu Yen", district: "Tuy Hoa", type: "Biển", keywords: "phu yen, ganh da dia, vung ro, tuy hoa, mui dien", lat: 13.0955, lng: 109.3209, summary: "Xứ hoa vàng cỏ xanh với tháp Nghinh Phong và Gành Đá Đĩa." },
  { slug: "ai-vinh-ha-long-qn", name: "Vịnh Hạ Long", city: "Quang Ninh", district: "Ha Long", type: "Di sản", keywords: "vinh ha long, ha long, halong, bai chay, tuan chau, sung sot", lat: 20.9558, lng: 107.0465, summary: "Kỳ quan thiên nhiên thế giới với hàng nghìn đảo đá vôi." },
  { slug: "ai-hai-phong-cb", name: "Hải Phòng", city: "Hai Phong", district: "Cat Hai", type: "Biển đảo", keywords: "hai phong, do son, cat ba, dao cat ba, vinh lan ha", lat: 20.7278, lng: 107.0482, summary: "Thành phố hoa phượng đỏ kết nối đảo ngọc Cát Bà và Đồ Sơn." },
  { slug: "ai-trang-an-nb", name: "Tràng An Ninh Bình", city: "Ninh Binh", district: "Hoa Lu", type: "Di sản", keywords: "trang an ninh binh, ninh binh, trang an, tam coc, bich dong, hang mua", lat: 20.2506, lng: 105.9182, summary: "Quần thể danh thắng non nước Tràng An – Tam Cốc – Hang Múa." },
  { slug: "ai-sa-pa-lc", name: "Sa Pa", city: "Lao Cai", district: "Sa Pa", type: "Núi cao", keywords: "sa pa, sapa, fansipan, thung lung muong hoa", lat: 22.3364, lng: 103.8438, summary: "Thị xã trong mây dưới chân đỉnh Fansipan hùng vĩ." },
  { slug: "ai-moc-chau-sl", name: "Mộc Châu", city: "Son La", district: "Moc Chau", type: "Cao nguyên", keywords: "moc chau, doi che moc chau, rung thong ban ang", lat: 20.8442, lng: 104.6419, summary: "Cao nguyên đồi chè xanh mướt và rừng thông Bản Áng." },
  { slug: "ai-ben-ninh-kieu-ct", name: "Bến Ninh Kiều", city: "Can Tho", district: "Ninh Kieu", type: "Sông nước", keywords: "ben ninh kieu, ninh kieu, can tho", lat: 10.0339, lng: 105.7884, summary: "Bến sông Hậu thơ mộng ngay trung tâm Tây Đô Cần Thơ." },
  { slug: "ai-cho-noi-cai-rang-ct", name: "Chợ nổi Cái Răng", city: "Can Tho", district: "Cai Rang", type: "Sông nước", keywords: "cho noi cai rang, cai rang, cho noi", lat: 10.0044, lng: 105.7445, summary: "Nét văn hóa giao thương đặc sắc trên sông miền Tây Nam Bộ." },
  { slug: "ai-nui-ong-cam-ag", name: "Núi Ông Cấm", city: "An Giang", district: "Tinh Bien", type: "Tâm linh", keywords: "nui ong cam, ong cam, nui cam, thien cam son, that son, chua van linh, phat di lac, chau doc", lat: 10.4945, lng: 105.0022, summary: "Nóc nhà Thất Sơn huyền bí với khí hậu mát lành quanh năm." }
];

const FLAGSHIP_HUBS: FlagshipHubConfig[] = [
  {
    code: "DN", city: "Da Nang", cityVi: "Đà Nẵng", district: "Son Tra", lat: 16.0604, lng: 108.2448,
    primaryView: "Biển", secondaryView: "Sông", specialtyView: "Hoàng hôn",
    resortName: "Bento Mỹ Khê Ocean Resort & Spa Đà Nẵng", resortAddress: "198 Võ Nguyên Giáp, Phường Phước Mỹ, Quận Sơn Trà, Đà Nẵng",
    villaName: "Bento Sơn Trà Beachfront Pool Villas", villaAddress: "66 Hoàng Sa, Bán đảo Sơn Trà, Đà Nẵng",
    penthouseName: "Bento Han River & My Khe Sky Penthouse", penthouseAddress: "88 Bạch Đằng, Quận Hải Châu, Đà Nẵng",
    heritageName: "Bento Dragon Bridge Riverside Suites", heritageStayCode: "APARTMENT", heritageAddress: "126 Trần Hưng Đạo, Quận Sơn Trà, Đà Nẵng"
  },
  {
    code: "HCM", city: "Ho Chi Minh", cityVi: "TP. Hồ Chí Minh", district: "Quan 1", lat: 10.7752, lng: 106.7042,
    primaryView: "Thành phố", secondaryView: "Sông", specialtyView: "Hoàng hôn",
    resortName: "Bento Saigon Riverside Sanctuary Resort", resortAddress: "18 Tôn Đức Thắng, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh",
    villaName: "Bento Thảo Điền River Garden Villas", villaAddress: "45 Nguyễn Văn Hưởng, Thảo Điền, TP. Thủ Đức, TP. Hồ Chí Minh",
    penthouseName: "Bento Nguyễn Huệ Skyline Penthouse & VIP Suites", penthouseAddress: "92 Nguyễn Huệ, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh",
    heritageName: "Bento Bến Thành Executive Serviced Apartments", heritageStayCode: "APARTMENT", heritageAddress: "64 Lê Thánh Tôn, Quận 1, TP. Hồ Chí Minh"
  },
  {
    code: "HN", city: "Ha Noi", cityVi: "Hà Nội", district: "Hoan Kiem", lat: 21.0294, lng: 105.8518,
    primaryView: "Hồ", secondaryView: "Phố cổ", specialtyView: "Thành phố",
    resortName: "Bento West Lake Serenity Resort & Spa Hà Nội", resortAddress: "58 Quảng An, Quận Tây Hồ, Hà Nội",
    villaName: "Bento Hồ Tây Lakeside Pool Villas", villaAddress: "26 Từ Hoa, Phường Quảng An, Quận Tây Hồ, Hà Nội",
    penthouseName: "Bento Hoàn Kiếm Panorama Sky Penthouse", penthouseAddress: "38 Lý Thường Kiệt, Quận Hoàn Kiếm, Hà Nội",
    heritageName: "Bento Old Quarter Heritage Boutique Hotel", heritageStayCode: "HOTEL", heritageAddress: "42 Hàng Trống, Phố Cổ, Quận Hoàn Kiếm, Hà Nội"
  },
  {
    code: "KH", city: "Khanh Hoa", cityVi: "Nha Trang", district: "Nha Trang", lat: 12.2392, lng: 109.1964,
    primaryView: "Biển", secondaryView: "Hoàng hôn", specialtyView: "Hồ bơi",
    resortName: "Bento Trần Phú Bayfront Resort & Spa Nha Trang", resortAddress: "86 Trần Phú, Phường Lộc Thọ, TP. Nha Trang, Khánh Hòa",
    villaName: "Bento VinWonders Bay Pool Villas Nha Trang", villaAddress: "12 Phạm Văn Đồng, Bãi Tiên, TP. Nha Trang, Khánh Hòa",
    penthouseName: "Bento Nha Trang Ocean Sky Penthouse", penthouseAddress: "60 Trần Phú, Phường Lộc Thọ, TP. Nha Trang, Khánh Hòa",
    heritageName: "Bento Sea Breeze Executive Apartments Nha Trang", heritageStayCode: "APARTMENT", heritageAddress: "24 Nguyễn Thị Minh Khai, TP. Nha Trang, Khánh Hòa"
  },
  {
    code: "KG", city: "Kien Giang", cityVi: "Phú Quốc", district: "Phu Quoc", lat: 10.2148, lng: 103.9614,
    primaryView: "Biển", secondaryView: "Hoàng hôn", specialtyView: "Hồ bơi",
    resortName: "Bento Phú Quốc Sunset Beach Resort & Spa", resortAddress: "118 Trần Hưng Đạo, Dương Đông, TP. Phú Quốc, Kiên Giang",
    villaName: "Bento Bãi Sao Private Ocean Pool Villas", villaAddress: "Khu biển Bãi Sao, Phường An Thới, TP. Phú Quốc, Kiên Giang",
    penthouseName: "Bento Dương Đông Oceanfront Sky Penthouse", penthouseAddress: "68 Đường 30/4, Dương Đông, TP. Phú Quốc, Kiên Giang",
    heritageName: "Bento Hà Tiên Mũi Nai Coastal Boutique Hotel", heritageStayCode: "HOTEL", heritageAddress: "32 Đường Mũi Nai, TP. Hà Tiên, Kiên Giang"
  },
  {
    code: "LD", city: "Lam Dong", cityVi: "Đà Lạt", district: "Da Lat", lat: 11.9395, lng: 108.4398,
    primaryView: "Rừng thông", secondaryView: "Hồ", specialtyView: "Vườn",
    resortName: "Bento Đà Lạt Pine Forest Resort & Retreat", resortAddress: "28 Trần Nhân Tông, Đồi Thông Tuyền Lâm, TP. Đà Lạt, Lâm Đồng",
    villaName: "Bento Hồ Xuân Hương Heritage Pine Villas", villaAddress: "16 Trần Hưng Đạo, Phường 10, TP. Đà Lạt, Lâm Đồng",
    penthouseName: "Bento Đà Lạt Cloud Valley Sky Penthouse", penthouseAddress: "52 Nguyễn Chí Thanh, Phường 1, TP. Đà Lạt, Lâm Đồng",
    heritageName: "Bento Misty Pine Boutique Homestay Đà Lạt", heritageStayCode: "HOMESTAY", heritageAddress: "39 Đặng Thái Thân, Phường 3, TP. Đà Lạt, Lâm Đồng"
  },
  {
    code: "QNA", city: "Quang Nam", cityVi: "Hội An", district: "Hoi An", lat: 15.8794, lng: 108.3298,
    primaryView: "Phố cổ", secondaryView: "Biển", specialtyView: "Sông",
    resortName: "Bento Hội An An Bàng Beach & River Resort", resortAddress: "88 Lạc Long Quân, Biển An Bàng, TP. Hội An, Quảng Nam",
    villaName: "Bento Hoài River Lantern Pool Villas Hội An", villaAddress: "24 Nguyễn Phúc Chu, Phố cổ Hội An, Quảng Nam",
    penthouseName: "Bento Hội An Ocean & Heritage Sky Penthouse", penthouseAddress: "102 Cửa Đại, TP. Hội An, Quảng Nam",
    heritageName: "Bento Phố Cổ Hội An Boutique Heritage Hotel", heritageStayCode: "HOTEL", heritageAddress: "56 Trần Phú, Phường Minh An, Phố cổ Hội An, Quảng Nam"
  },
  {
    code: "VT", city: "Ba Ria - Vung Tau", cityVi: "Vũng Tàu", district: "Vung Tau", lat: 10.3435, lng: 107.0924,
    primaryView: "Biển", secondaryView: "Hoàng hôn", specialtyView: "Hồ bơi",
    resortName: "Bento Bãi Sau Oceanfront Resort & Spa Vũng Tàu", resortAddress: "156 Thùy Vân, Phường Thắng Tam, TP. Vũng Tàu, Bà Rịa - Vũng Tàu",
    villaName: "Bento Nghinh Phong & Hồ Tràm Pool Villas", villaAddress: "28 Hạ Long, Bãi Trước, TP. Vũng Tàu, Bà Rịa - Vũng Tàu",
    penthouseName: "Bento Vũng Tàu Sunset Sky Penthouse", penthouseAddress: "88 Thùy Vân, Bãi Sau, TP. Vũng Tàu, Bà Rịa - Vũng Tàu",
    heritageName: "Bento Côn Đảo Emerald Bay Boutique Hotel", heritageStayCode: "HOTEL", heritageAddress: "18 Tôn Đức Thắng, Côn Đảo, Bà Rịa - Vũng Tàu"
  },
  {
    code: "HUE", city: "Hue", cityVi: "Huế", district: "Thuan Hoa", lat: 16.4675, lng: 107.5855,
    primaryView: "Sông", secondaryView: "Phố cổ", specialtyView: "Biển",
    resortName: "Bento Hương Giang & Lăng Cô Imperial Resort Huế", resortAddress: "30 Lê Lợi, Bên bờ Sông Hương, TP. Huế",
    villaName: "Bento Kinh Thành Huế Royal Garden Villas", villaAddress: "16 Kim Long, Gần Đại Nội Kinh Thành Huế, TP. Huế",
    penthouseName: "Bento Perfume River Panorama Penthouse Huế", penthouseAddress: "48 Nguyễn Trường Tộ, TP. Huế",
    heritageName: "Bento Đại Nội Heritage Boutique Hotel Huế", heritageStayCode: "HOTEL", heritageAddress: "22 Chu Văn An, Trung tâm TP. Huế"
  },
  {
    code: "QNI", city: "Quang Ninh", cityVi: "Hạ Long", district: "Ha Long", lat: 20.9548, lng: 107.0482,
    primaryView: "Biển", secondaryView: "Hoàng hôn", specialtyView: "Hồ bơi",
    resortName: "Bento Vịnh Hạ Long Marina Bay Resort & Spa", resortAddress: "88 Hạ Long, Phường Bãi Cháy, TP. Hạ Long, Quảng Ninh",
    villaName: "Bento Tuần Châu Heritage Bay Pool Villas", villaAddress: "19 Đảo Tuần Châu, Vịnh Hạ Long, Quảng Ninh",
    penthouseName: "Bento Hạ Long Wonder Bay Sky Penthouse", penthouseAddress: "124 Hoàng Quốc Việt, Bãi Cháy, TP. Hạ Long, Quảng Ninh",
    heritageName: "Bento Hạ Long Harbor Serviced Suites", heritageStayCode: "APARTMENT", heritageAddress: "36 Hậu Cần, Bãi Cháy, TP. Hạ Long, Quảng Ninh"
  },
  {
    code: "LC", city: "Lao Cai", cityVi: "Sa Pa", district: "Sa Pa", lat: 22.3348, lng: 103.8442,
    primaryView: "Rừng thông", secondaryView: "Vườn", specialtyView: "Hồ",
    resortName: "Bento Sa Pa Fansipan Cloud Resort & Spa", resortAddress: "46 Mường Hoa, Thị xã Sa Pa, Lào Cai",
    villaName: "Bento Thung Lũng Mây Mountain Pool Villas Sa Pa", villaAddress: "18 Violet, Thị xã Sa Pa, Lào Cai",
    penthouseName: "Bento Sa Pa Panorama Mist Sky Penthouse", penthouseAddress: "29 Cầu Mây, Trung tâm Thị xã Sa Pa, Lào Cai",
    heritageName: "Bento Bản Cát Cát Pine Homestay Sa Pa", heritageStayCode: "HOMESTAY", heritageAddress: "12 Đường Fansipan, Thị xã Sa Pa, Lào Cai"
  },
  {
    code: "BD", city: "Binh Dinh", cityVi: "Quy Nhơn", district: "Quy Nhon", lat: 13.7688, lng: 109.2295,
    primaryView: "Biển", secondaryView: "Hoàng hôn", specialtyView: "Hồ bơi",
    resortName: "Bento Quy Nhơn Eo Gió Ocean Resort & Spa", resortAddress: "98 An Dương Vương, Bãi biển Quy Nhơn, Bình Định",
    villaName: "Bento Kỳ Co – Bãi Xép Cliffside Pool Villas", villaAddress: "16 Quốc lộ 1D, Ghềnh Ráng – Bãi Xép, TP. Quy Nhơn, Bình Định",
    penthouseName: "Bento Quy Nhơn Sea Panorama Sky Penthouse", penthouseAddress: "62 Xuân Diệu, Ven biển Quy Nhơn, Bình Định",
    heritageName: "Bento Quy Nhơn Coastal Boutique Hotel", heritageStayCode: "HOTEL", heritageAddress: "34 Nguyễn Huệ, TP. Quy Nhơn, Bình Định"
  },
  {
    code: "BTH", city: "Binh Thuan", cityVi: "Mũi Né", district: "Phan Thiet", lat: 10.9522, lng: 108.2188,
    primaryView: "Biển", secondaryView: "Hoàng hôn", specialtyView: "Hồ bơi",
    resortName: "Bento Mũi Né Tropical Beach Resort & Spa", resortAddress: "126 Nguyễn Đình Chiểu, Hàm Tiến – Mũi Né, TP. Phan Thiết, Bình Thuận",
    villaName: "Bento Đồi Cát Mũi Né Ocean Pool Villas", villaAddress: "74 Huỳnh Thúc Kháng, Phường Mũi Né, TP. Phan Thiết, Bình Thuận",
    penthouseName: "Bento Phan Thiết Oceanfront Sky Penthouse", penthouseAddress: "42 Lê Lợi, Bãi biển Đồi Dương, TP. Phan Thiết, Bình Thuận",
    heritageName: "Bento Mũi Né Palm Garden Boutique Hotel", heritageStayCode: "HOTEL", heritageAddress: "88 Nguyễn Đình Chiểu, Mũi Né, Bình Thuận"
  },
  {
    code: "PY", city: "Phu Yen", cityVi: "Phú Yên", district: "Tuy Hoa", lat: 13.0942, lng: 109.3195,
    primaryView: "Biển", secondaryView: "Hoàng hôn", specialtyView: "Hồ bơi",
    resortName: "Bento Tuy Hòa Nghinh Phong Beach Resort Phú Yên", resortAddress: "86 Độc Lập, Ven biển Tuy Hòa, Phú Yên",
    villaName: "Bento Gành Đá Đĩa Coastal Pool Villas Phú Yên", villaAddress: "28 Lê Duẩn, Phường 7, TP. Tuy Hòa, Phú Yên",
    penthouseName: "Bento Phú Yên Sunrise Ocean Sky Penthouse", penthouseAddress: "112 Độc Lập, TP. Tuy Hòa, Phú Yên",
    heritageName: "Bento Hoa Vàng Cỏ Xanh Boutique Hotel Phú Yên", heritageStayCode: "HOTEL", heritageAddress: "46 Hùng Vương, TP. Tuy Hòa, Phú Yên"
  },
  {
    code: "NB", city: "Ninh Binh", cityVi: "Ninh Bình", district: "Hoa Lu", lat: 20.2498, lng: 105.9195,
    primaryView: "Sông", secondaryView: "Hồ", specialtyView: "Vườn",
    resortName: "Bento Tràng An – Tam Cốc Valley Resort & Spa", resortAddress: "Khu sinh thái Tràng An, Hoa Lư, Ninh Bình",
    villaName: "Bento Hang Múa Lotus Lake Pool Villas Ninh Bình", villaAddress: "Thôn Khê Đầu Hạ, Ninh Xuân, Hoa Lư, Ninh Bình",
    penthouseName: "Bento Ninh Bình Heritage Panorama Penthouse", penthouseAddress: "68 Tràng An, TP. Ninh Bình",
    heritageName: "Bento Tam Cốc Riverside Eco Homestay", heritageStayCode: "HOMESTAY", heritageAddress: "Bến thuyền Tam Cốc, Ninh Hải, Hoa Lư, Ninh Bình"
  },
  {
    code: "CT", city: "Can Tho", cityVi: "Cần Thơ", district: "Ninh Kieu", lat: 10.0335, lng: 105.7878,
    primaryView: "Sông", secondaryView: "Chợ nổi", specialtyView: "Vườn",
    resortName: "Bento Bến Ninh Kiều Mekong Riverside Resort", resortAddress: "58 Hai Bà Trưng, Bến Ninh Kiều, Quận Ninh Kiều, TP. Cần Thơ",
    villaName: "Bento Cái Răng Floating Market River Villas", villaAddress: "26 Võ Tánh, Gần Chợ nổi Cái Răng, Quận Cái Răng, TP. Cần Thơ",
    penthouseName: "Bento Tây Đô Hau River Sky Penthouse Cần Thơ", penthouseAddress: "82 Đại lộ Hòa Bình, Quận Ninh Kiều, TP. Cần Thơ",
    heritageName: "Bento Chợ Nổi Mekong Garden Homestay Cần Thơ", heritageStayCode: "HOMESTAY", heritageAddress: "18 Cồn Khương, Quận Ninh Kiều, TP. Cần Thơ"
  },
  {
    code: "HP", city: "Hai Phong", cityVi: "Hải Phòng", district: "Cat Hai", lat: 20.7285, lng: 107.0475,
    primaryView: "Biển", secondaryView: "Hoàng hôn", specialtyView: "Thành phố",
    resortName: "Bento Cát Bà Lan Hạ Bay Resort & Spa Hải Phòng", resortAddress: "Bãi tắm Cát Cò 1, Đảo Cát Bà, Hải Phòng",
    villaName: "Bento Đồ Sơn & Cát Bà Ocean Pool Villas", villaAddress: "Khu 2 Đồ Sơn, TP. Hải Phòng",
    penthouseName: "Bento Hải Phòng Harbor Skyline Penthouse", penthouseAddress: "68 Điện Biên Phủ, Quận Hồng Bàng, TP. Hải Phòng",
    heritageName: "Bento Cát Bà Emerald Bay Boutique Hotel", heritageStayCode: "HOTEL", heritageAddress: "86 Đường 1/4, Thị trấn Cát Bà, Hải Phòng"
  },
  {
    code: "AG", city: "An Giang", cityVi: "An Giang", district: "Chau Doc", lat: 10.4952, lng: 105.0045,
    primaryView: "Sông", secondaryView: "Vườn", specialtyView: "Hồ",
    resortName: "Bento Núi Ông Cấm – Châu Đốc Eco Resort An Giang", resortAddress: "Khu du lịch Núi Cấm, Thị xã Tịnh Biên, An Giang",
    villaName: "Bento Thất Sơn – Trà Sư Sanctuary Pool Villas", villaAddress: "88 Tân Lộ Kiều Lương, Phường Núi Sam, TP. Châu Đốc, An Giang",
    penthouseName: "Bento Long Xuyên Mekong Panorama Penthouse", penthouseAddress: "96 Hai Bà Trưng, TP. Long Xuyên, An Giang",
    heritageName: "Bento Châu Đốc Bassac River Boutique Hotel", heritageStayCode: "HOTEL", heritageAddress: "32 Lê Lợi, Bên bờ sông Hậu, TP. Châu Đốc, An Giang"
  },
  {
    code: "SL", city: "Son La", cityVi: "Mộc Châu", district: "Moc Chau", lat: 20.8435, lng: 104.6428,
    primaryView: "Rừng thông", secondaryView: "Hồ", specialtyView: "Vườn",
    resortName: "Bento Mộc Châu Pine & Tea Hills Resort Sơn La", resortAddress: "Khu rừng thông Bản Áng, Xã Đông Sang, Mộc Châu, Sơn La",
    villaName: "Bento Đồi Chè Trái Tim Valley Pool Villas Mộc Châu", villaAddress: "Tiểu khu Nông Trường, Thị trấn Mộc Châu, Sơn La",
    penthouseName: "Bento Mộc Châu Cloud Plateau Sky Penthouse", penthouseAddress: "68 Trần Huy Liệu, Trung tâm Mộc Châu, Sơn La",
    heritageName: "Bento Bản Áng Pine Lake Homestay Mộc Châu", heritageStayCode: "HOMESTAY", heritageAddress: "Bản Áng 2, Đông Sang, Mộc Châu, Sơn La"
  }
];

const RESORT_TEMPLATES: RoomTemplate[] = [
  { suffix: "R101", type: "Standard", area: 24, bed: "Twin", view: "Vườn", price: 4000, guests: 2, priority: 35 },
  { suffix: "R102", type: "Superior", area: 30, bed: "Queen", view: "Hồ bơi", price: 12000, guests: 2, priority: 55 },
  { suffix: "R201", type: "Deluxe", area: 36, bed: "King", view: "primary", price: 18000, guests: 3, priority: 82 },
  { suffix: "R202", type: "Deluxe", area: 34, bed: "Twin", view: "secondary", price: 16000, guests: 2, priority: 74 },
  { suffix: "R203", type: "Deluxe", area: 38, bed: "Queen", view: "specialty", price: 20000, guests: 3, priority: 78 },
  { suffix: "R204", type: "Deluxe", area: 33, bed: "Twin", view: "primary", price: 14000, guests: 2, priority: 70 },
  { suffix: "R301", type: "Family", area: 48, bed: "Double", view: "primary", price: 22000, guests: 4, priority: 85 },
  { suffix: "R302", type: "Family", area: 58, bed: "Twin", view: "Hồ bơi", price: 24000, guests: 6, priority: 80 },
  { suffix: "R401", type: "Suite", area: 64, bed: "King", view: "primary", price: 26000, guests: 4, priority: 90 },
  { suffix: "R402", type: "Suite", area: 58, bed: "Queen", view: "secondary", price: 24000, guests: 3, priority: 83 },
  { suffix: "R403", type: "Suite", area: 62, bed: "King", view: "specialty", price: 26000, guests: 4, priority: 87 },
  { suffix: "R501", type: "VIP", area: 72, bed: "King", view: "specialty", price: 28000, guests: 4, priority: 92 }
];

const VILLA_TEMPLATES: RoomTemplate[] = [
  { suffix: "V101", type: "Villa", area: 110, bed: "King", view: "primary", price: 28000, guests: 6, priority: 91 },
  { suffix: "V102", type: "Villa", area: 145, bed: "King", view: "Hồ bơi", price: 29000, guests: 8, priority: 94 },
  { suffix: "V103", type: "Villa", area: 175, bed: "Double", view: "specialty", price: 29000, guests: 10, priority: 89 },
  { suffix: "V104", type: "Villa", area: 125, bed: "Twin", view: "primary", price: 26000, guests: 8, priority: 86 },
  { suffix: "V105", type: "Villa", area: 190, bed: "King", view: "primary", price: 30000, guests: 10, priority: 95 },
  { suffix: "V106", type: "Villa", area: 98, bed: "Queen", view: "secondary", price: 24000, guests: 6, priority: 82 },
  { suffix: "V201", type: "Suite", area: 68, bed: "King", view: "secondary", price: 24000, guests: 4, priority: 84 }
];

const PENTHOUSE_TEMPLATES: RoomTemplate[] = [
  { suffix: "P801", type: "Penthouse", area: 120, bed: "King", view: "primary", price: 30000, guests: 4, priority: 95 },
  { suffix: "P802", type: "Penthouse", area: 155, bed: "King", view: "Thành phố", price: 30000, guests: 6, priority: 93 },
  { suffix: "P803", type: "Penthouse", area: 135, bed: "Queen", view: "primary", price: 28000, guests: 6, priority: 90 },
  { suffix: "P804", type: "Penthouse", area: 96, bed: "King", view: "primary", price: 26000, guests: 2, priority: 87 },
  { suffix: "P701", type: "VIP", area: 66, bed: "King", view: "primary", price: 26000, guests: 3, priority: 88 },
  { suffix: "P702", type: "VIP", area: 62, bed: "King", view: "Thành phố", price: 24000, guests: 2, priority: 84 },
  { suffix: "P703", type: "VIP", area: 70, bed: "King", view: "secondary", price: 28000, guests: 4, priority: 89 },
  { suffix: "P601", type: "Studio", area: 32, bed: "Queen", view: "Thành phố", price: 8000, guests: 2, priority: 64 }
];

const HERITAGE_TEMPLATES: RoomTemplate[] = [
  { suffix: "H101", type: "Standard", area: 20, bed: "Single", view: "secondary", price: 2000, guests: 1, priority: 42 },
  { suffix: "H102", type: "Studio", area: 28, bed: "Queen", view: "primary", price: 10000, guests: 2, priority: 68 },
  { suffix: "H201", type: "Superior", area: 30, bed: "Double", view: "secondary", price: 14000, guests: 2, priority: 72 },
  { suffix: "H202", type: "Deluxe", area: 36, bed: "King", view: "primary", price: 18000, guests: 3, priority: 81 },
  { suffix: "H301", type: "Family", area: 52, bed: "Double", view: "secondary", price: 20000, guests: 5, priority: 79 }
];

const REGIONAL_TEMPLATES: Array<Omit<RoomTemplate, "view"> & { view: string }> = [
  { suffix: "G101", type: "Standard", area: 22, bed: "Single", view: "Vườn", price: 4000, guests: 1, priority: 38 },
  { suffix: "G102", type: "Studio", area: 28, bed: "Queen", view: "Thành phố", price: 8000, guests: 2, priority: 58 },
  { suffix: "G201", type: "Superior", area: 30, bed: "Twin", view: "Hồ bơi", price: 12000, guests: 2, priority: 66 },
  { suffix: "G202", type: "Deluxe", area: 36, bed: "King", view: "Thành phố", price: 16000, guests: 3, priority: 78 },
  { suffix: "G301", type: "Family", area: 48, bed: "Double", view: "Hồ bơi", price: 20000, guests: 5, priority: 82 },
  { suffix: "G401", type: "Suite", area: 60, bed: "King", view: "Vườn", price: 24000, guests: 4, priority: 86 },
  { suffix: "G501", type: "Villa", area: 105, bed: "King", view: "Hồ bơi", price: 28000, guests: 6, priority: 88 }
];

function pickImageForRoomType(roomType: string, seedIndex: number): string {
  const matched = roomImageCatalog.filter((item) => item.roomTypes.includes(roomType));
  const pool = matched.length ? matched : roomImageCatalog;
  return `/uploads/phong/${pool[Math.abs(seedIndex) % pool.length].file}`;
}

function resolveView(
  viewToken: RoomTemplate["view"],
  hub: Pick<FlagshipHubConfig, "primaryView" | "secondaryView" | "specialtyView">
): string {
  if (viewToken === "primary") return hub.primaryView;
  if (viewToken === "secondary") return hub.secondaryView;
  if (viewToken === "specialty") return hub.specialtyView;
  return viewToken;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface AiInventorySeedSummary {
  skippedFast: boolean;
  landmarksInserted: number;
  hotelsInserted: number;
  roomsInserted: number;
  landmarkLinksInserted: number;
  vipRoomsRestored: number;
  totalHotels: number;
  totalReadyRooms: number;
}

/**
 * Idempotently enriches hotel, room, and landmark inventory across all 63 provinces
 * (with deep multi-tier coverage in 19 flagship tourist destinations) so AI Concierge
 * & Trợ lý Bento always have rich, varied candidates for scoring, explainability,
 * multi-turn alternatives ("Phòng khác", "Rẻ hơn", "Cao cấp hơn"), and group bookings.
 * Never modifies existing transactions or existing room prices/bookings.
 */
export async function ensureRichAiDemoInventory(forceFullCheck = false): Promise<AiInventorySeedSummary> {
  if (!forceFullCheck) {
    const quick = await query<{ cnt: number; offshore: number }>(`
      SELECT
        COUNT(*) FILTER (WHERE sophong LIKE 'B%-%')::int AS cnt,
        (SELECT COUNT(*)::int FROM khachsan WHERE tinhthanh ILIKE '%Da Nang%' AND kinhdo > 108.2445) AS offshore
      FROM phong
    `).catch(() => ({ rows: [{ cnt: 0, offshore: 1 }] }));
    if ((quick.rows[0]?.cnt ?? 0) >= 880 && (quick.rows[0]?.offshore ?? 0) === 0) {
      const totals = await query<{ hotels: number; ready_rooms: number }>(`
        SELECT
          (SELECT COUNT(*)::int FROM khachsan WHERE trangthai = 'HoatDong') AS hotels,
          (SELECT COUNT(*)::int FROM phong WHERE trangthai = 'Trong' AND COALESCE(NULLIF(tinhtrangphong::text, ''), 'Tot') = 'Tot') AS ready_rooms
      `);
      return {
        skippedFast: true,
        landmarksInserted: 0,
        hotelsInserted: 0,
        roomsInserted: 0,
        landmarkLinksInserted: 0,
        vipRoomsRestored: 0,
        totalHotels: totals.rows[0]?.hotels ?? 0,
        totalReadyRooms: totals.rows[0]?.ready_rooms ?? 0
      };
    }
  }

  return withTransaction(async (client) => {
    const cQuery = <T = Record<string, unknown>>(sql: string, params?: unknown[]) =>
      client.query(sql, params) as Promise<{ rows: T[]; rowCount: number | null }>;
    await cQuery("SELECT pg_advisory_xact_lock(916122026)");

    let landmarksInserted = 0;
    let hotelsInserted = 0;
    let roomsInserted = 0;
    let landmarkLinksInserted = 0;

    // Map accommodation type code -> maloai
    const stayTypesRes = await cQuery<{ maloai: number; ma: string }>(
      `SELECT maloai, UPPER(TRIM(ma)) AS ma FROM loaicosoluutru`
    );
    const stayTypeMap = new Map<string, number>();
    for (const row of stayTypesRes.rows) {
      stayTypeMap.set(row.ma, row.maloai);
    }
    const getStayId = (code: string) => stayTypeMap.get(code) ?? stayTypeMap.get("HOTEL") ?? 1;

    // Match canonical city spelling already used in khachsan if present
    const knownCitiesRes = await cQuery<{ tinhthanh: string }>(
      `SELECT DISTINCT tinhthanh FROM khachsan WHERE COALESCE(tinhthanh, '') <> ''`
    );
    const knownCities = knownCitiesRes.rows.map((r) => r.tinhthanh);
    const resolveCanonicalCity = (rawCity: string) =>
      knownCities.find((item) => normalizeRegion(item) === normalizeRegion(rawCity)) || rawCity;

    // 1. Seed / ensure key tourist landmarks in diadiemdulich
    for (const lm of LANDMARK_SEEDS) {
      const canonicalCity = resolveCanonicalCity(lm.city);
      const existingLm = await cQuery<{ madiadiem: number }>(
        `SELECT madiadiem FROM diadiemdulich WHERE slug = $1 OR (LOWER(tendiadiem) = LOWER($2) AND LOWER(COALESCE(tinhthanh, '')) = LOWER($3)) LIMIT 1`,
        [lm.slug, lm.name, canonicalCity]
      );
      if (existingLm.rows.length === 0) {
        await cQuery(
          `INSERT INTO diadiemdulich
             (tendiadiem, slug, tukhoa, tinhthanh, quanhuyen, diachi, loaihinh, motangan, vido, kinhdo, trangthai, ngaytao)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'HoatDong', NOW())
           ON CONFLICT (slug) DO NOTHING`,
          [
            lm.name,
            lm.slug,
            lm.keywords,
            canonicalCity,
            lm.district,
            `${lm.name}, ${canonicalCity}`,
            lm.type,
            lm.summary,
            lm.lat,
            lm.lng
          ]
        );
        landmarksInserted += 1;
      } else {
        await cQuery(
          `UPDATE diadiemdulich
           SET tukhoa = CASE WHEN COALESCE(tukhoa, '') = '' THEN $2 ELSE tukhoa || ', ' || $2 END
           WHERE madiadiem = $1 AND POSITION($3 IN LOWER(COALESCE(tukhoa, ''))) = 0`,
          [existingLm.rows[0].madiadiem, lm.keywords, lm.keywords.split(",")[0].trim().toLowerCase()]
        );
      }
    }

    // Load existing room numbers and hotel names for O(1) idempotency checks
    const existingRoomsRes = await cQuery<{ sophong: string }>(`SELECT sophong FROM phong`);
    const usedRoomNumbers = new Set(existingRoomsRes.rows.map((r) => String(r.sophong || "").trim().toUpperCase()));

    const existingHotelsRes = await cQuery<{ makhachsan: number; tenkhachsan: string }>(
      `SELECT makhachsan, tenkhachsan FROM khachsan`
    );
    const hotelByName = new Map<string, number>();
    for (const h of existingHotelsRes.rows) {
      hotelByName.set(String(h.tenkhachsan || "").trim().toLowerCase(), h.makhachsan);
    }

    const roomOwnerRes = await cQuery<{ sophong: string; makhachsan: number }>(
      `SELECT UPPER(TRIM(sophong)) AS sophong, makhachsan FROM phong WHERE sophong LIKE 'B%-%'`
    );
    const hotelByRoomCode = new Map<string, number>();
    for (const r of roomOwnerRes.rows) {
      hotelByRoomCode.set(r.sophong, r.makhachsan);
    }

    const ensureHotel = async (params: {
      name: string;
      anchorRoomCode?: string;
      city: string;
      district: string;
      address: string;
      lat: number;
      lng: number;
      phone: string;
      email: string;
      stayCode: string;
    }): Promise<number> => {
      const reconciledLoc = inferCanonicalLocationFromHotel({
        name: params.name,
        city: params.city,
        district: params.district,
        address: params.address
      });
      const finalCity = reconciledLoc.city || params.city;
      const finalDistrict = reconciledLoc.district || params.district;
      const realisticName = resolveRealisticHotelName(params.name, {
        city: finalCity,
        district: finalDistrict
      });
      const finalEmail =
        !params.email || /@bento(?:booking|resort|-hospitality)\.vn$/i.test(params.email)
          ? buildRealisticHotelEmail(realisticName)
          : params.email;
      if (params.anchorRoomCode) {
        const ownerId = hotelByRoomCode.get(params.anchorRoomCode.trim().toUpperCase());
        if (ownerId) {
          hotelByName.set(realisticName.trim().toLowerCase(), ownerId);
          return ownerId;
        }
      }
      const key = realisticName.trim().toLowerCase();
      const legacyKey = params.name.trim().toLowerCase();
      const found = hotelByName.get(key) ?? hotelByName.get(legacyKey);
      if (found) return found;

      const inserted = await cQuery<{ makhachsan: number }>(
        `INSERT INTO khachsan
           (tenkhachsan, tinhthanh, quanhuyen, diachi, vido, kinhdo, sodienthoai, email, trangthai, ngaytao, maloailuutru)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'HoatDong', NOW(), $9)
         RETURNING makhachsan`,
        [
          realisticName,
          finalCity,
          finalDistrict,
          params.address,
          Number(params.lat.toFixed(6)),
          Number(params.lng.toFixed(6)),
          params.phone,
          finalEmail,
          getStayId(params.stayCode)
        ]
      );
      const id = inserted.rows[0].makhachsan;
      hotelByName.set(key, id);
      hotelsInserted += 1;
      return id;
    };

    let imageSeedCounter = 1;
    const ensureRoom = async (params: {
      hotelId: number;
      roomNumber: string;
      type: string;
      area: number;
      bed: string;
      view: string;
      price: number;
      guests: number;
      priority: number;
      stayLabel: string;
      city: string;
      district: string;
      address: string;
    }) => {
      const upperNo = params.roomNumber.trim().toUpperCase();
      if (usedRoomNumbers.has(upperNo)) return;

      const photo = pickImageForRoomType(params.type, imageSeedCounter++);
      const desc = buildVividRoomDescription({
        id: imageSeedCounter * 7,
        soPhong: params.roomNumber,
        loaiPhong: params.type,
        loaiGiuong: params.bed,
        viewPhong: params.view,
        dienTich: params.area,
        soKhachToiDa: params.guests,
        loaiLuuTruTen: params.stayLabel,
        tinhThanh: params.city,
        quanHuyen: params.district
      });

      await client.query(
        `INSERT INTO phong
           (makhachsan, sophong, loaiphong, dientich, loaigiuong, viewphong, gia, trangthai, trangthairealtime, sokhachtoida, ghichu, tinhtrangphong, hinhanh, douutienhienthi, vitri)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'Trong', 'Available', $8, $9, 'Tot', $10, $11, $12)
         ON CONFLICT (sophong) DO NOTHING`,
        [
          params.hotelId,
          params.roomNumber,
          params.type,
          params.area,
          params.bed,
          params.view,
          params.price,
          params.guests,
          desc,
          photo,
          params.priority,
          params.address
        ]
      );
      usedRoomNumbers.add(upperNo);
      roomsInserted += 1;
    };

    // 2. Seed 19 Flagship Tourist Destinations (4 distinct properties & 22 rooms per destination = 418 rooms)
    const flagshipCityKeys = new Set<string>();
    for (const [hubIdx, hub] of FLAGSHIP_HUBS.entries()) {
      const canonicalCity = resolveCanonicalCity(hub.city);
      flagshipCityKeys.add(normalizeRegion(canonicalCity));
      const phonePrefix = `0236${String(3800 + hubIdx * 17).padStart(4, "0")}`;

      const resortId = await ensureHotel({
        name: hub.resortName,
        anchorRoomCode: `B${hub.code}-${RESORT_TEMPLATES[0].suffix}`,
        city: canonicalCity,
        district: hub.district,
        address: hub.resortAddress,
        lat: hub.lat + 0.0012,
        lng: hub.lng + 0.0015,
        phone: `${phonePrefix}01`,
        email: `resort.${hub.code.toLowerCase()}@bento-hospitality.vn`,
        stayCode: "RESORT"
      });
      for (const tpl of RESORT_TEMPLATES) {
        await ensureRoom({
          hotelId: resortId,
          roomNumber: `B${hub.code}-${tpl.suffix}`,
          type: tpl.type,
          area: tpl.area,
          bed: tpl.bed,
          view: resolveView(tpl.view, hub),
          price: tpl.price,
          guests: tpl.guests,
          priority: tpl.priority,
          stayLabel: "Resort",
          city: canonicalCity,
          district: hub.district,
          address: hub.resortAddress
        });
      }

      const villaId = await ensureHotel({
        name: hub.villaName,
        anchorRoomCode: `B${hub.code}-${VILLA_TEMPLATES[0].suffix}`,
        city: canonicalCity,
        district: hub.district,
        address: hub.villaAddress,
        lat: hub.lat - 0.0021,
        lng: hub.lng + 0.0024,
        phone: `${phonePrefix}02`,
        email: `villas.${hub.code.toLowerCase()}@bento-hospitality.vn`,
        stayCode: "VILLA"
      });
      for (const tpl of VILLA_TEMPLATES) {
        await ensureRoom({
          hotelId: villaId,
          roomNumber: `B${hub.code}-${tpl.suffix}`,
          type: tpl.type,
          area: tpl.area,
          bed: tpl.bed,
          view: resolveView(tpl.view, hub),
          price: tpl.price,
          guests: tpl.guests,
          priority: tpl.priority,
          stayLabel: "Villa",
          city: canonicalCity,
          district: hub.district,
          address: hub.villaAddress
        });
      }

      const penthouseId = await ensureHotel({
        name: hub.penthouseName,
        anchorRoomCode: `B${hub.code}-${PENTHOUSE_TEMPLATES[0].suffix}`,
        city: canonicalCity,
        district: hub.district,
        address: hub.penthouseAddress,
        lat: hub.lat + 0.0007,
        lng: hub.lng - 0.0011,
        phone: `${phonePrefix}03`,
        email: `penthouse.${hub.code.toLowerCase()}@bento-hospitality.vn`,
        stayCode: "PENTHOUSE"
      });
      for (const tpl of PENTHOUSE_TEMPLATES) {
        await ensureRoom({
          hotelId: penthouseId,
          roomNumber: `B${hub.code}-${tpl.suffix}`,
          type: tpl.type,
          area: tpl.area,
          bed: tpl.bed,
          view: resolveView(tpl.view, hub),
          price: tpl.price,
          guests: tpl.guests,
          priority: tpl.priority,
          stayLabel: "Penthouse",
          city: canonicalCity,
          district: hub.district,
          address: hub.penthouseAddress
        });
      }

      const heritageId = await ensureHotel({
        name: hub.heritageName,
        anchorRoomCode: `B${hub.code}-${HERITAGE_TEMPLATES[0].suffix}`,
        city: canonicalCity,
        district: hub.district,
        address: hub.heritageAddress,
        lat: hub.lat - 0.0009,
        lng: hub.lng - 0.0008,
        phone: `${phonePrefix}04`,
        email: `heritage.${hub.code.toLowerCase()}@bento-hospitality.vn`,
        stayCode: hub.heritageStayCode
      });
      const heritageStayLabel =
        hub.heritageStayCode === "APARTMENT"
          ? "Căn hộ dịch vụ"
          : hub.heritageStayCode === "HOMESTAY"
            ? "Homestay"
            : "Hotel";
      for (const tpl of HERITAGE_TEMPLATES) {
        await ensureRoom({
          hotelId: heritageId,
          roomNumber: `B${hub.code}-${tpl.suffix}`,
          type: tpl.type,
          area: tpl.area,
          bed: tpl.bed,
          view: resolveView(tpl.view, hub),
          price: tpl.price,
          guests: tpl.guests,
          priority: tpl.priority,
          stayLabel: heritageStayLabel,
          city: canonicalCity,
          district: hub.district,
          address: hub.heritageAddress
        });
      }
    }

    // 3. Seed all remaining 44 provinces across Vietnam (1 Resort & Suites property + 7 rooms per province = 308 rooms)
    for (const [regIdx, regionName] of bookingRegions.entries()) {
      const canonicalCity = resolveCanonicalCity(regionName);
      if (flagshipCityKeys.has(normalizeRegion(canonicalCity))) continue;

      const regCode = `RG${String(regIdx + 1).padStart(2, "0")}`;
      // Pull existing city coordinates from an existing hotel in that province if available
      const coordRow = await cQuery<{ vido: string | null; kinhdo: string | null; quanhuyen: string | null; diachi: string | null }>(
        `SELECT vido::text, kinhdo::text, quanhuyen, diachi
         FROM khachsan
         WHERE LOWER(tinhthanh) = LOWER($1) AND vido IS NOT NULL AND kinhdo IS NOT NULL
         LIMIT 1`,
        [canonicalCity]
      );
      const baseLat = Number(coordRow.rows[0]?.vido || 16.05);
      const baseLng = Number(coordRow.rows[0]?.kinhdo || 108.2);
      const district = coordRow.rows[0]?.quanhuyen || canonicalCity;
      const address = `Đại lộ Trung tâm, ${district}, ${canonicalCity}`;

      const regResortId = await ensureHotel({
        name: `Bento ${canonicalCity} Grand Resort & Suites`,
        anchorRoomCode: `B${regCode}-${REGIONAL_TEMPLATES[0].suffix}`,
        city: canonicalCity,
        district,
        address,
        lat: baseLat + 0.0018,
        lng: baseLng - 0.0016,
        phone: `0243${String(5100 + regIdx).padStart(4, "0")}88`,
        email: `grand.${regCode.toLowerCase()}@bento-hospitality.vn`,
        stayCode: "RESORT"
      });

      for (const tpl of REGIONAL_TEMPLATES) {
        await ensureRoom({
          hotelId: regResortId,
          roomNumber: `B${regCode}-${tpl.suffix}`,
          type: tpl.type,
          area: tpl.area,
          bed: tpl.bed,
          view: tpl.view,
          price: tpl.price,
          guests: tpl.guests,
          priority: tpl.priority,
          stayLabel: "Resort",
          city: canonicalCity,
          district,
          address
        });
      }
    }

    // 4. Restore any non-transacted VIP/Suite rooms stuck in non-Tot state if they have NO active CheckedIn/Booked stay
    const restoredVip = await client.query(
      `UPDATE phong p
       SET trangthai = 'Trong',
           trangthairealtime = 'Available',
           tinhtrangphong = 'Tot'
       WHERE p.loaiphong = 'VIP'
         AND (p.trangthai <> 'Trong' OR COALESCE(NULLIF(p.tinhtrangphong::text, ''), 'Tot') <> 'Tot')
         AND NOT EXISTS (
           SELECT 1
           FROM chitietgiaodich ct
           JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
           WHERE ct.maphong = p.maphong
             AND ct.trangthai IN ('Booked', 'CheckedIn')
             AND gd.trangthai IN ('Booked', 'Stayed')
         )`
    );
    const vipRoomsRestored = restoredVip.rowCount ?? 0;

    // 5. Sanitize any offshore / river / lake / stacked hotel coordinates so every map pin sits accurately on land streets
    await cQuery(`
      UPDATE khachsan
      SET
        vido = CASE
          -- Ha Noi: Ho Guom water -> Hang Trong / Ly Thuong Kiet land; Tay Ho -> Quang An peninsula land
          WHEN makhachsan = 144 THEN 21.0289
          WHEN tenkhachsan ILIKE '%West Lake%' OR tenkhachsan ILIKE '%Westlake%' OR tenkhachsan ILIKE '%Hồ Tây%' THEN 21.0642
          -- Ho Chi Minh: Thao Dien Villas -> real Thao Dien land; Q1 riverfront -> Ton Duc Thang land
          WHEN tenkhachsan ILIKE '%Thảo Điền%' THEN 10.8118
          WHEN tinhthanh ILIKE '%Ho Chi Minh%' AND kinhdo > 106.7052 AND vido BETWEEN 10.770 AND 10.782 THEN vido
          -- Da Lat: Ho Xuan Huong water -> Tuyen Lam pine hill / Tran Hung Dao street land
          WHEN tenkhachsan ILIKE '%Pine Forest%' THEN 11.9038
          WHEN tenkhachsan ILIKE '%Hồ Xuân Hương%' THEN 11.9385
          -- Hue: Perfume River channel -> Le Loi / Kim Long / Nguyen Truong To / Chu Van An land
          WHEN tenkhachsan ILIKE '%Hương Giang%' THEN 16.4648
          WHEN tenkhachsan ILIKE '%Kinh Thành Huế%' THEN 16.4654
          WHEN tenkhachsan ILIKE '%Perfume River%' THEN 16.4628
          WHEN tenkhachsan ILIKE '%Đại Nội%' THEN 16.4662
          -- Can Tho: Hau River water -> Hai Ba Trung / Cai Rang land
          WHEN tenkhachsan ILIKE '%Cái Răng%' THEN 10.0056
          -- Con Dao & Ha Tien dedicated coordinates
          WHEN tenkhachsan ILIKE '%Côn Đảo%' THEN 8.6858
          WHEN tenkhachsan ILIKE '%Hà Tiên%' AND vido < 10.30 THEN 10.3808
          -- Quang Ninh: Tuan Chau & Cam Pha water -> Tuan Chau / Bai Chay land
          WHEN tenkhachsan ILIKE '%Tuần Châu%' THEN 20.9315
          WHEN makhachsan = 122 THEN 20.9595
          -- Hai Phong: Do Son vs Cat Ba land
          WHEN tenkhachsan ILIKE '%Đồ Sơn%' THEN 20.7035
          WHEN tinhthanh ILIKE '%Hai Phong%' AND vido BETWEEN 20.720 AND 20.735 THEN 20.7284
          -- Binh Thuan Mui Ne coastal strip land
          WHEN tinhthanh ILIKE '%Binh Thuan%' AND vido < 10.9518 AND kinhdo > 108.215 THEN 10.9536
          ELSE vido
        END,
        kinhdo = CASE
          WHEN makhachsan = 144 THEN 105.8504
          WHEN tenkhachsan ILIKE '%West Lake%' OR tenkhachsan ILIKE '%Westlake%' THEN 105.8246
          WHEN tenkhachsan ILIKE '%Hồ Tây%' THEN 105.8268
          WHEN tenkhachsan ILIKE '%Thảo Điền%' THEN 106.7315
          WHEN tinhthanh ILIKE '%Ho Chi Minh%' AND kinhdo > 106.7052 AND vido BETWEEN 10.770 AND 10.782 THEN 106.7048
          WHEN tenkhachsan ILIKE '%Pine Forest%' THEN 108.4328
          WHEN tenkhachsan ILIKE '%Hồ Xuân Hương%' THEN 108.4446
          WHEN tenkhachsan ILIKE '%Hương Giang%' THEN 107.5868
          WHEN tenkhachsan ILIKE '%Kinh Thành Huế%' THEN 107.5718
          WHEN tenkhachsan ILIKE '%Perfume River%' THEN 107.5882
          WHEN tenkhachsan ILIKE '%Đại Nội%' THEN 107.5924
          WHEN tenkhachsan ILIKE '%Cái Răng%' THEN 105.7464
          WHEN tinhthanh ILIKE '%Can Tho%' AND kinhdo > 105.7876 THEN 105.7868 - ((makhachsan % 4) * 0.0005)
          WHEN tenkhachsan ILIKE '%Côn Đảo%' THEN 106.6082
          WHEN tenkhachsan ILIKE '%Hà Tiên%' AND kinhdo < 104.20 THEN 104.4848
          WHEN tenkhachsan ILIKE '%Tuần Châu%' THEN 106.9885
          WHEN makhachsan = 122 THEN 107.0462
          WHEN tinhthanh ILIKE '%Quang Ninh%' AND vido BETWEEN 20.950 AND 20.960 AND kinhdo > 107.0485 THEN 107.0458 - ((makhachsan % 3) * 0.0006)
          WHEN tenkhachsan ILIKE '%Đồ Sơn%' THEN 106.7912
          WHEN tinhthanh ILIKE '%Hai Phong%' AND vido BETWEEN 20.720 AND 20.735 AND kinhdo > 107.0472 THEN 107.0462 - ((makhachsan % 3) * 0.0005)
          -- East-coast beachfront cities: clamp longitude west of surf line onto Vo Nguyen Giap / Tran Phu / Thuy Van / An Duong Vuong / Doc Lap avenues
          WHEN tinhthanh ILIKE '%Da Nang%' AND vido BETWEEN 16.030 AND 16.090 AND kinhdo > 108.2443 THEN 108.2439 - ((makhachsan % 5) * 0.0004)
          WHEN tinhthanh ILIKE '%Khanh Hoa%' AND vido BETWEEN 12.210 AND 12.260 AND kinhdo > 109.1961 THEN 109.1956 - ((makhachsan % 5) * 0.0004)
          WHEN tinhthanh ILIKE '%Binh Dinh%' AND vido BETWEEN 13.755 AND 13.785 AND kinhdo > 109.2282 THEN 109.2275 - ((makhachsan % 4) * 0.0005)
          WHEN tinhthanh ILIKE '%Phu Yen%' AND vido BETWEEN 13.080 AND 13.110 AND kinhdo > 109.3186 THEN 109.3178 - ((makhachsan % 4) * 0.0005)
          WHEN tinhthanh ILIKE '%Vung Tau%' AND vido BETWEEN 10.330 AND 10.355 AND kinhdo > 107.0916 THEN 107.0908 - ((makhachsan % 4) * 0.0005)
          ELSE kinhdo
        END
    `);

    // Spread any remaining exact-duplicate coordinate pairs slightly so markers never stack invisibly
    await cQuery(`
      WITH ranked AS (
        SELECT makhachsan,
               ROW_NUMBER() OVER (PARTITION BY ROUND(vido::numeric, 5), ROUND(kinhdo::numeric, 5) ORDER BY makhachsan) AS rn
        FROM khachsan
        WHERE vido IS NOT NULL AND kinhdo IS NOT NULL
      )
      UPDATE khachsan ks
      SET vido = ks.vido + ((ranked.rn - 1) * 0.0007),
          kinhdo = ks.kinhdo - ((ranked.rn - 1) * 0.0007)
      FROM ranked
      WHERE ks.makhachsan = ranked.makhachsan AND ranked.rn > 1
    `);

    // 6. Link hotels in each city to their city's landmarks in khachsan_diadiem so AI proximity & landmark search work everywhere
    const allCityLandmarks = await cQuery<{
      madiadiem: number;
      tinhthanh: string;
      vido: string | null;
      kinhdo: string | null;
    }>(
      `SELECT madiadiem, tinhthanh, vido::text, kinhdo::text
       FROM diadiemdulich
       WHERE COALESCE(NULLIF(trangthai, ''), 'HoatDong') = 'HoatDong'
         AND COALESCE(tinhthanh, '') <> ''`
    );

    const allActiveHotels = await cQuery<{
      makhachsan: number;
      tinhthanh: string;
      vido: string | null;
      kinhdo: string | null;
    }>(
      `SELECT makhachsan, tinhthanh, vido::text, kinhdo::text
       FROM khachsan
       WHERE trangthai = 'HoatDong'
         AND COALESCE(tinhthanh, '') <> ''`
    );

    const existingLinksRes = await cQuery<{ makhachsan: number; madiadiem: number }>(
      `SELECT makhachsan, madiadiem FROM khachsan_diadiem`
    );
    const existingLinkSet = new Set(existingLinksRes.rows.map((r) => `${r.makhachsan}:${r.madiadiem}`));

    const landmarksByCity = new Map<string, typeof allCityLandmarks.rows>();
    for (const lm of allCityLandmarks.rows) {
      const k = normalizeRegion(lm.tinhthanh);
      const list = landmarksByCity.get(k) || [];
      list.push(lm);
      landmarksByCity.set(k, list);
    }

    const linkHotelIds: number[] = [];
    const linkPlaceIds: number[] = [];
    const linkDistances: number[] = [];
    const linkMinutes: number[] = [];

    for (const h of allActiveHotels.rows) {
      const cityLandmarks = landmarksByCity.get(normalizeRegion(h.tinhthanh));
      if (!cityLandmarks?.length) continue;
      const hLat = Number(h.vido);
      const hLng = Number(h.kinhdo);

      for (const [lmIdx, lm] of cityLandmarks.entries()) {
        const pairKey = `${h.makhachsan}:${lm.madiadiem}`;
        if (existingLinkSet.has(pairKey)) continue;

        const lmLat = Number(lm.vido);
        const lmLng = Number(lm.kinhdo);
        let distKm =
          Number.isFinite(hLat) && Number.isFinite(hLng) && Number.isFinite(lmLat) && Number.isFinite(lmLng) && hLat !== 0 && lmLat !== 0
            ? haversineKm(hLat, hLng, lmLat, lmLng)
            : 0.6 + ((h.makhachsan + lmIdx) % 7) * 0.45;
        // Clamp extreme province-wide distances (e.g. Ha Tien to Phu Quoc island) so only genuinely nearby hotels link (< 25 km)
        if (distKm > 25) continue;
        distKm = Number(Math.max(0.25, distKm).toFixed(2));
        const travelMin = Math.max(3, Math.round(distKm * 3.2));

        linkHotelIds.push(h.makhachsan);
        linkPlaceIds.push(lm.madiadiem);
        linkDistances.push(distKm);
        linkMinutes.push(travelMin);
        existingLinkSet.add(pairKey);
      }
    }

    if (linkHotelIds.length > 0) {
      const insertedLinks = await client.query(
        `INSERT INTO khachsan_diadiem (makhachsan, madiadiem, khoangcachkm, thoigiandichuyenphut, ghichu, ngaytao)
         SELECT u.makhachsan, u.madiadiem, u.khoangcachkm, u.phut, 'Kết nối thuận tiện từ cơ sở lưu trú', NOW()
         FROM UNNEST($1::int[], $2::int[], $3::numeric[], $4::int[])
           AS u(makhachsan, madiadiem, khoangcachkm, phut)
         ON CONFLICT (makhachsan, madiadiem) DO NOTHING`,
        [linkHotelIds, linkPlaceIds, linkDistances, linkMinutes]
      );
      landmarkLinksInserted = insertedLinks.rowCount ?? 0;
    }

    const totals = await cQuery<{ hotels: number; ready_rooms: number }>(`
      SELECT
        (SELECT COUNT(*)::int FROM khachsan WHERE trangthai = 'HoatDong') AS hotels,
        (SELECT COUNT(*)::int FROM phong WHERE trangthai = 'Trong' AND COALESCE(NULLIF(tinhtrangphong::text, ''), 'Tot') = 'Tot') AS ready_rooms
    `);

    const summary: AiInventorySeedSummary = {
      skippedFast: false,
      landmarksInserted,
      hotelsInserted,
      roomsInserted,
      landmarkLinksInserted,
      vipRoomsRestored,
      totalHotels: totals.rows[0]?.hotels ?? 0,
      totalReadyRooms: totals.rows[0]?.ready_rooms ?? 0
    };

    if (roomsInserted > 0 || hotelsInserted > 0 || landmarkLinksInserted > 0) {
      logger.info(summary, "Enriched AI demo hotel, room, and landmark inventory.");
    }
    return summary;
  });
}
