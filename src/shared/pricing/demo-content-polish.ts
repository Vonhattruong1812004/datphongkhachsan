import { logger } from "../../config/logger";
import { query } from "../../config/database";
import {
  formatVietnameseBedType,
  formatVietnameseLocation,
  formatVietnameseRoomType,
  formatVietnameseStayType,
  formatVietnameseViewType
} from "../utils/vi-location";
import {
  buildRealisticHotelEmail,
  inferCanonicalLocationFromHotel,
  needsHotelNamePolish,
  resolveRealisticHotelName
} from "../utils/realistic-hotel-names";

interface ProvinceProfile {
  cityVi: string;
  districtAscii: string;
  hotelStreet: string;
  homestayStreet: string;
  lat: number;
  lng: number;
  localFlavor: string;
}

const PROVINCE_PROFILES: Record<string, ProvinceProfile> = {
  "an giang": {
    cityVi: "An Giang",
    districtAscii: "Long Xuyen",
    hotelStreet: "68 Hai Bà Trưng, Phường Mỹ Long, TP. Long Xuyên, An Giang",
    homestayStreet: "24 Nguyễn Trãi, Phường Châu Phú B, TP. Châu Đốc, An Giang",
    lat: 10.3864,
    lng: 105.4352,
    localFlavor: "khám phá miền Bảy Núi, rừng tràm Trà Sư và thưởng thức ẩm thực miền Tây sông nước"
  },
  "ba ria - vung tau": {
    cityVi: "Bà Rịa - Vũng Tàu",
    districtAscii: "Vung Tau",
    hotelStreet: "128 Thùy Vân, Phường Thắng Tam, TP. Vũng Tàu, Bà Rịa - Vũng Tàu",
    homestayStreet: "86 Hoàng Hoa Thám, Phường 2, TP. Vũng Tàu, Bà Rịa - Vũng Tàu",
    lat: 10.3468,
    lng: 107.0848,
    localFlavor: "dạo biển Bãi Sau lộng gió, ngắm hoàng hôn mũi Nghinh Phong và thưởng thức hải sản tươi sống"
  },
  "bac giang": {
    cityVi: "Bắc Giang",
    districtAscii: "Bac Giang",
    hotelStreet: "52 Hoàng Văn Thụ, Phường Ngô Quyền, TP. Bắc Giang",
    homestayStreet: "19 Nguyễn Thị Lưu, Phường Trần Phú, TP. Bắc Giang",
    lat: 21.2731,
    lng: 106.1946,
    localFlavor: "di chuyển công tác thuận lợi tại trung tâm thành phố và ghé thăm làng cổ Thổ Hà, chùa Vĩnh Nghiêm"
  },
  "bac kan": {
    cityVi: "Bắc Kạn",
    districtAscii: "Bac Kan",
    hotelStreet: "36 Trường Chinh, Phường Phùng Chí Kiên, TP. Bắc Kạn",
    homestayStreet: "15 Bản Pác Ngòi, Khu du lịch Hồ Ba Bể, Bắc Kạn",
    lat: 22.1470,
    lng: 105.8348,
    localFlavor: "tận hưởng không khí trong lành miền sơn cước và hành trình khám phá danh thắng Hồ Ba Bể"
  },
  "bac lieu": {
    cityVi: "Bạc Liêu",
    districtAscii: "Bac Lieu",
    hotelStreet: "48 Trần Phú, Phường 7, TP. Bạc Liêu",
    homestayStreet: "22 Cao Văn Lầu, Phường 5, TP. Bạc Liêu",
    lat: 9.2941,
    lng: 105.7278,
    localFlavor: "tham quan nhà Công tử Bạc Liêu, cánh đồng điện gió ven biển và nghe đờn ca tài tử Nam Bộ"
  },
  "bac ninh": {
    cityVi: "Bắc Ninh",
    districtAscii: "Bac Ninh",
    hotelStreet: "84 Lý Thái Tổ, Phường Đại Phúc, TP. Bắc Ninh",
    homestayStreet: "29 Lê Văn Thịnh, Phường Suối Hoa, TP. Bắc Ninh",
    lat: 21.1861,
    lng: 106.0763,
    localFlavor: "trải nghiệm không gian văn hóa Kinh Bắc, làn điệu Quan họ và kết nối nhanh các khu trung tâm"
  },
  "ben tre": {
    cityVi: "Bến Tre",
    districtAscii: "Ben Tre",
    hotelStreet: "75 Đồng Khởi, Phường Phú Khương, TP. Bến Tre",
    homestayStreet: "18 Ấp Phú Hào, Xã Phú Hưng, TP. Bến Tre",
    lat: 10.2434,
    lng: 106.3756,
    localFlavor: "len lỏi dưới rặng dừa xanh mát, đi xuồng ba lá trên sông và thưởng thức kẹo dừa, trái cây miệt vườn"
  },
  "binh dinh": {
    cityVi: "Bình Định",
    districtAscii: "Quy Nhon",
    hotelStreet: "68 An Dương Vương, Phường Nguyễn Văn Cừ, TP. Quy Nhơn, Bình Định",
    homestayStreet: "22 Nguyễn Huệ, Phường Lê Lợi, TP. Quy Nhơn, Bình Định",
    lat: 13.7695,
    lng: 109.2265,
    localFlavor: "tắm biển Quy Nhơn trong vắt, ghé Eo Gió – Kỳ Co và thưởng thức bún chả cá, hải sản phố biển"
  },
  "binh duong": {
    cityVi: "Bình Dương",
    districtAscii: "Thu Dau Mot",
    hotelStreet: "116 Đại lộ Bình Dương, Phường Phú Hòa, TP. Thủ Dầu Một, Bình Dương",
    homestayStreet: "34 Bạch Đằng, Phường Phú Cường, TP. Thủ Dầu Một, Bình Dương",
    lat: 10.9805,
    lng: 106.6519,
    localFlavor: "dạo mát ven sông Sài Gòn về chiều, thuận tiện lịch trình công tác và nghỉ ngơi cuối tuần"
  },
  "binh phuoc": {
    cityVi: "Bình Phước",
    districtAscii: "Dong Xoai",
    hotelStreet: "62 Phú Riềng Đỏ, Phường Tân Bình, TP. Đồng Xoài, Bình Phước",
    homestayStreet: "25 Hùng Vương, Phường Tân Xuân, TP. Đồng Xoài, Bình Phước",
    lat: 11.5350,
    lng: 106.8933,
    localFlavor: "nghỉ chân thư thái giữa trung tâm Đồng Xoài và khám phá rừng quốc gia Bù Gia Mập xanh mát"
  },
  "binh thuan": {
    cityVi: "Bình Thuận",
    districtAscii: "Phan Thiet",
    hotelStreet: "112 Nguyễn Đình Chiểu, Phường Hàm Tiến, TP. Phan Thiết, Bình Thuận",
    homestayStreet: "54 Huỳnh Thúc Kháng, Mũi Né, TP. Phan Thiết, Bình Thuận",
    lat: 10.9508,
    lng: 108.2025,
    localFlavor: "đón nắng vàng biển xanh Mũi Né, trượt cát Đồi Hồng và thưởng thức hải sản làng chài buổi sớm"
  },
  "ca mau": {
    cityVi: "Cà Mau",
    districtAscii: "Ca Mau",
    hotelStreet: "58 Phan Ngọc Hiển, Phường 5, TP. Cà Mau",
    homestayStreet: "21 Ngô Quyền, Phường 9, TP. Cà Mau",
    lat: 9.1768,
    lng: 105.1524,
    localFlavor: "hành trình về vùng đất cực Nam Tổ quốc, khám phá rừng ngập mặn U Minh và đặc sản cua Cà Mau"
  },
  "can tho": {
    cityVi: "Cần Thơ",
    districtAscii: "Ninh Kieu",
    hotelStreet: "46 Hai Bà Trưng, Bến Ninh Kiều, Quận Ninh Kiều, TP. Cần Thơ",
    homestayStreet: "28 Nguyễn Văn Cừ, Quận Ninh Kiều, TP. Cần Thơ",
    lat: 10.0342,
    lng: 105.7875,
    localFlavor: "đi thuyền thăm chợ nổi Cái Răng lúc bình minh, dạo mát Bến Ninh Kiều và thưởng thức ẩm thực Tây Đô"
  },
  "cao bang": {
    cityVi: "Cao Bằng",
    districtAscii: "Cao Bang",
    hotelStreet: "54 Kim Đồng, Phường Hợp Giang, TP. Cao Bằng",
    homestayStreet: "16 Phố Cũ, Phường Hợp Giang, TP. Cao Bằng",
    lat: 22.6657,
    lng: 106.2579,
    localFlavor: "dạo phố đi bộ Kim Đồng ven sông Bằng và khởi hành đi thác Bản Giốc, suối Lê-nin hùng vĩ"
  },
  "da nang": {
    cityVi: "Đà Nẵng",
    districtAscii: "Son Tra",
    hotelStreet: "168 Võ Nguyên Giáp, Phường Phước Mỹ, Quận Sơn Trà, TP. Đà Nẵng",
    homestayStreet: "42 An Thượng 2, Phường Mỹ An, Quận Ngũ Hành Sơn, TP. Đà Nẵng",
    lat: 16.0592,
    lng: 108.2435,
    localFlavor: "tắm biển Mỹ Khê, ngắm Cầu Rồng phun lửa cuối tuần và kết nối thuận tiện lên Bà Nà Hills, Hội An"
  },
  "dak lak": {
    cityVi: "Đắk Lắk",
    districtAscii: "Buon Ma Thuot",
    hotelStreet: "72 Nguyễn Tất Thành, Phường Tân An, TP. Buôn Ma Thuột, Đắk Lắk",
    homestayStreet: "28 Phan Chu Trinh, Phường Thắng Lợi, TP. Buôn Ma Thuột, Đắk Lắk",
    lat: 12.6797,
    lng: 108.0447,
    localFlavor: "thưởng thức hương vị cà phê thủ phủ Tây Nguyên, ghé Bảo tàng Thế giới Cà phê và cụm thác Dray Nur"
  },
  "dak nong": {
    cityVi: "Đắk Nông",
    districtAscii: "Gia Nghia",
    hotelStreet: "44 Đường 23 Tháng 3, Phường Nghĩa Thành, TP. Gia Nghĩa, Đắk Nông",
    homestayStreet: "18 Tôn Đức Thắng, Phường Nghĩa Tân, TP. Gia Nghĩa, Đắk Nông",
    lat: 12.0042,
    lng: 107.6907,
    localFlavor: "hít thở bầu không khí cao nguyên mát lành và khám phá hồ Tà Đùng được mệnh danh vịnh Hạ Long Tây Nguyên"
  },
  "dien bien": {
    cityVi: "Điện Biên",
    districtAscii: "Dien Bien Phu",
    hotelStreet: "82 Võ Nguyên Giáp, Phường Mường Thanh, TP. Điện Biên Phủ",
    homestayStreet: "24 Nguyễn Chí Thanh, Phường Tân Thanh, TP. Điện Biên Phủ",
    lat: 21.3860,
    lng: 103.0169,
    localFlavor: "tham quan cụm di tích lịch sử Điện Biên Phủ, cánh đồng Mường Thanh và trải nghiệm ẩm thực Thái Tây Bắc"
  },
  "dong nai": {
    cityVi: "Đồng Nai",
    districtAscii: "Bien Hoa",
    hotelStreet: "96 Hà Huy Giáp, Phường Quyết Thắng, TP. Biên Hòa, Đồng Nai",
    homestayStreet: "31 Nguyễn Ái Quốc, Phường Tân Tiến, TP. Biên Hòa, Đồng Nai",
    lat: 10.9574,
    lng: 106.8427,
    localFlavor: "thuận tiện công tác tại trung tâm Biên Hòa, dạo mát ven sông Đồng Nai và nghỉ dưỡng xanh cuối tuần"
  },
  "dong thap": {
    cityVi: "Đồng Tháp",
    districtAscii: "Cao Lanh",
    hotelStreet: "52 Nguyễn Huệ, Phường 2, TP. Cao Lãnh, Đồng Tháp",
    homestayStreet: "19 Làng hoa Tân Quy Đông, TP. Sa Đéc, Đồng Tháp",
    lat: 10.4593,
    lng: 105.6329,
    localFlavor: "ghé thăm làng hoa Sa Đéc rực rỡ, khu sinh thái Gáo Giồng và thưởng thức hương sen Đồng Tháp Mười"
  },
  "gia lai": {
    cityVi: "Gia Lai",
    districtAscii: "Pleiku",
    hotelStreet: "64 Hùng Vương, Phường Hội Thương, TP. Pleiku, Gia Lai",
    homestayStreet: "23 Phạm Văn Đồng, Phường Hoa Lư, TP. Pleiku, Gia Lai",
    lat: 13.9833,
    lng: 108.0000,
    localFlavor: "ngắm Biển Hồ T'Nưng trong xanh, hàng thông trăm tuổi và thưởng thức phở khô hai tô phố núi Pleiku"
  },
  "ha giang": {
    cityVi: "Hà Giang",
    districtAscii: "Ha Giang",
    hotelStreet: "66 Nguyễn Trãi, Phường Nguyễn Trãi, TP. Hà Giang",
    homestayStreet: "15 Thôn Tha, Xã Phương Độ, TP. Hà Giang",
    lat: 22.8233,
    lng: 104.9836,
    localFlavor: "nghỉ ngơi nạp năng lượng bên dòng sông Lô trước hành trình chinh phục cao nguyên đá Đồng Văn – Mã Pí Lèng"
  },
  "ha nam": {
    cityVi: "Hà Nam",
    districtAscii: "Phu Ly",
    hotelStreet: "58 Biên Hòa, Phường Minh Khai, TP. Phủ Lý, Hà Nam",
    homestayStreet: "22 Thị trấn Ba Sao, Khu du lịch Tam Chúc, Hà Nam",
    lat: 20.5411,
    lng: 105.9139,
    localFlavor: "hành hương quần thể danh thắng chùa Tam Chúc thanh tịnh và thưởng thức bánh cuốn chả nướng Phủ Lý"
  },
  "ha noi": {
    cityVi: "Hà Nội",
    districtAscii: "Hoan Kiem",
    hotelStreet: "36 Hàng Bông, Quận Hoàn Kiếm, TP. Hà Nội",
    homestayStreet: "24 Quảng An, Ven Hồ Tây, Quận Tây Hồ, TP. Hà Nội",
    lat: 21.0285,
    lng: 105.8522,
    localFlavor: "tản bộ quanh Hồ Gươm – Phố Cổ 36 phố phường, thưởng thức cà phê trứng và nét đẹp ẩm thực Thủ đô"
  },
  "ha tinh": {
    cityVi: "Hà Tĩnh",
    districtAscii: "Ha Tinh",
    hotelStreet: "72 Trần Phú, Phường Trần Phú, TP. Hà Tĩnh",
    homestayStreet: "18 Phan Đình Phùng, Phường Nam Hà, TP. Hà Tĩnh",
    lat: 18.3428,
    lng: 105.9057,
    localFlavor: "dừng chân thư thái giữa trung tâm thành phố, kết nối nhanh ra biển Thiên Cầm và kẹo cu đơ đặc sản"
  },
  "hai duong": {
    cityVi: "Hải Dương",
    districtAscii: "Hai Duong",
    hotelStreet: "68 Đại lộ Hồ Chí Minh, Phường Nguyễn Trãi, TP. Hải Dương",
    homestayStreet: "24 Bạch Đằng, Phường Trần Phú, TP. Hải Dương",
    lat: 20.9373,
    lng: 106.3146,
    localFlavor: "dạo hồ Bạch Đằng thoáng mát giữa lòng thành phố và tham quan khu di tích Côn Sơn – Kiếp Bạc"
  },
  "hai phong": {
    cityVi: "Hải Phòng",
    districtAscii: "Hong Bang",
    hotelStreet: "45 Điện Biên Phủ, Quận Hồng Bàng, TP. Hải Phòng",
    homestayStreet: "28 Đường Một Tháng Tư, Thị trấn Cát Bà, TP. Hải Phòng",
    lat: 20.8565,
    lng: 106.6838,
    localFlavor: "khám phá food-tour đất Cảng trứ danh và kết nối thuận lợi ra đảo Cát Bà – vịnh Lan Hạ"
  },
  "hau giang": {
    cityVi: "Hậu Giang",
    districtAscii: "Vi Thanh",
    hotelStreet: "52 Trần Hưng Đạo, Phường 5, TP. Vị Thanh, Hậu Giang",
    homestayStreet: "19 Kênh Xà No, Phường 1, TP. Vị Thanh, Hậu Giang",
    lat: 9.7845,
    lng: 105.4701,
    localFlavor: "dạo mát bên dòng kênh Xà No yên ả và khám phá khu bảo tồn thiên nhiên Lung Ngọc Hoàng"
  },
  "hoa binh": {
    cityVi: "Hòa Bình",
    districtAscii: "Mai Chau",
    hotelStreet: "56 Cù Chính Lan, Phường Phương Lâm, TP. Hòa Bình",
    homestayStreet: "12 Bản Lác, Xã Chiềng Châu, Huyện Mai Châu, Hòa Bình",
    lat: 20.8133,
    lng: 105.3383,
    localFlavor: "hòa mình vào thung lũng Mai Châu xanh mướt mùa lúa và tận hưởng không khí nghỉ dưỡng gần Hà Nội"
  },
  "ho chi minh": {
    cityVi: "TP. Hồ Chí Minh",
    districtAscii: "Quan 1",
    hotelStreet: "88 Lê Thánh Tôn, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh",
    homestayStreet: "32 Xuân Thủy, Thảo Điền, TP. Thủ Đức, TP. Hồ Chí Minh",
    lat: 10.7769,
    lng: 106.7009,
    localFlavor: "dạo phố đi bộ Nguyễn Huệ, chợ Bến Thành sầm uất và trải nghiệm nhịp sống ẩm thực – giải trí Sài Gòn"
  },
  "hue": {
    cityVi: "Huế",
    districtAscii: "Hue",
    hotelStreet: "38 Lê Lợi, Phường Phú Hội, TP. Huế",
    homestayStreet: "16 Phạm Ngũ Lão, Phường Phú Hội, TP. Huế",
    lat: 16.4637,
    lng: 107.5909,
    localFlavor: "tản bộ bên dòng sông Hương thơ mộng, thăm Đại Nội cổ kính và thưởng thức ẩm thực cung đình xứ Huế"
  },
  "hung yen": {
    cityVi: "Hưng Yên",
    districtAscii: "Hung Yen",
    hotelStreet: "48 Điện Biên, Phường Lê Lợi, TP. Hưng Yên",
    homestayStreet: "20 Trưng Trắc, Khu hồ Bán Nguyệt, TP. Hưng Yên",
    lat: 20.6464,
    lng: 106.0511,
    localFlavor: "dạo quanh hồ Bán Nguyệt thanh bình, thăm quần thể di tích Phố Hiến cổ kính và thưởng thức nhãn lồng"
  },
  "khanh hoa": {
    cityVi: "Khánh Hòa",
    districtAscii: "Nha Trang",
    hotelStreet: "78 Trần Phú, Phường Lộc Thọ, TP. Nha Trang, Khánh Hòa",
    homestayStreet: "24 Nguyễn Thị Minh Khai, Phường Lộc Thọ, TP. Nha Trang, Khánh Hòa",
    lat: 12.2395,
    lng: 109.1942,
    localFlavor: "bước chân ra bãi biển Trần Phú xanh ngắt, đi tour đảo vịnh Nha Trang và thưởng thức hải sản đêm"
  },
  "kien giang": {
    cityVi: "Kiên Giang",
    districtAscii: "Phu Quoc",
    hotelStreet: "98 Trần Hưng Đạo, Phường Dương Đông, TP. Phú Quốc, Kiên Giang",
    homestayStreet: "36 Nguyễn Trung Trực, Phường Dương Đông, TP. Phú Quốc, Kiên Giang",
    lat: 10.2118,
    lng: 103.9642,
    localFlavor: "ngắm hoàng hôn rực rỡ trên đảo ngọc Phú Quốc, dạo chợ đêm Dương Đông và lặn ngắm san hô quần đảo An Thới"
  },
  "kon tum": {
    cityVi: "Kon Tum",
    districtAscii: "Kon Tum",
    hotelStreet: "54 Trần Hưng Đạo, Phường Thắng Lợi, TP. Kon Tum",
    homestayStreet: "18 Đường Võ Nguyên Giáp, Thị trấn Măng Đen, Huyện Kon Plông, Kon Tum",
    lat: 14.3497,
    lng: 108.0076,
    localFlavor: "chiêm ngưỡng Nhà thờ Gỗ trăm tuổi, cầu treo Kon Klor và tận hưởng rừng thông Măng Đen se lạnh"
  },
  "lai chau": {
    cityVi: "Lai Châu",
    districtAscii: "Lai Chau",
    hotelStreet: "60 Đại lộ Lê Lợi, Phường Tân Phong, TP. Lai Châu",
    homestayStreet: "14 Bản Sin Suối Hồ, Huyện Phong Thổ, Lai Châu",
    lat: 22.3964,
    lng: 103.4582,
    localFlavor: "săn mây trên đèo Ô Quy Hồ hùng vĩ và trải nghiệm bản làng Tây Bắc nguyên sơ, mến khách"
  },
  "lam dong": {
    cityVi: "Lâm Đồng",
    districtAscii: "Da Lat",
    hotelStreet: "42 Nguyễn Chí Thanh, Phường 1, TP. Đà Lạt, Lâm Đồng",
    homestayStreet: "26 Triệu Việt Vương, Phường 4, TP. Đà Lạt, Lâm Đồng",
    lat: 11.9404,
    lng: 108.4583,
    localFlavor: "tận hưởng tiết trời se lạnh phố núi Đà Lạt, dạo Hồ Xuân Hương và nhâm nhi cà phê giữa đồi thông mờ sương"
  },
  "lang son": {
    cityVi: "Lạng Sơn",
    districtAscii: "Lang Son",
    hotelStreet: "66 Trần Đăng Ninh, Phường Hoàng Văn Thụ, TP. Lạng Sơn",
    homestayStreet: "21 Lê Lợi, Phường Vĩnh Trại, TP. Lạng Sơn",
    lat: 21.8537,
    lng: 106.7615,
    localFlavor: "tham quan động Tam Thanh – nàng Tô Thị, dạo chợ Đông Kinh và thưởng thức vịt quay lá móc mật đặc sản"
  },
  "lao cai": {
    cityVi: "Lào Cai",
    districtAscii: "Sa Pa",
    hotelStreet: "38 Cầu Mây, Phường Sa Pa, Thị xã Sa Pa, Lào Cai",
    homestayStreet: "19 Mường Hoa, Thị xã Sa Pa, Lào Cai",
    lat: 22.3364,
    lng: 103.8438,
    localFlavor: "ngắm biển mây thung lũng Mường Hoa, chinh phục đỉnh Fansipan và thưởng thức đồ nướng phố sương mù Sa Pa"
  },
  "long an": {
    cityVi: "Long An",
    districtAscii: "Tan An",
    hotelStreet: "58 Hùng Vương, Phường 2, TP. Tân An, Long An",
    homestayStreet: "22 Trương Định, Phường 1, TP. Tân An, Long An",
    lat: 10.5359,
    lng: 106.4137,
    localFlavor: "nghỉ chân thuận tiện cửa ngõ miền Tây và khám phá làng nổi Tân Lập giữa rừng tràm xanh mướt"
  },
  "nam dinh": {
    cityVi: "Nam Định",
    districtAscii: "Nam Dinh",
    hotelStreet: "64 Trần Hưng Đạo, Phường Bà Triệu, TP. Nam Định",
    homestayStreet: "20 Vị Xuyên, Khu hồ Vị Xuyên, TP. Nam Định",
    lat: 20.4388,
    lng: 106.1621,
    localFlavor: "dạo quanh hồ Vị Xuyên rợp bóng cây, thăm đền Trần cổ kính và thưởng thức phở bò gia truyền Thành Nam"
  },
  "nghe an": {
    cityVi: "Nghệ An",
    districtAscii: "Vinh",
    hotelStreet: "88 Quang Trung, Phường Quang Trung, TP. Vinh, Nghệ An",
    homestayStreet: "42 Đường Bình Minh, Thị xã Cửa Lò, Nghệ An",
    lat: 18.6796,
    lng: 105.6813,
    localFlavor: "về thăm quê Bác Làng Sen, tắm biển Cửa Lò sóng êm và thưởng thức súp lươn xứ Nghệ đậm đà"
  },
  "ninh binh": {
    cityVi: "Ninh Bình",
    districtAscii: "Hoa Lu",
    hotelStreet: "46 Tràng An, Phường Tân Thành, TP. Ninh Bình",
    homestayStreet: "18 Bến thuyền Tam Cốc, Xã Ninh Hải, Hoa Lư, Ninh Bình",
    lat: 20.2506,
    lng: 105.9745,
    localFlavor: "ngồi thuyền ngắm non nước Tràng An – Tam Cốc mùa lúa chín và chinh phục đỉnh Hang Múa ngoạn mục"
  },
  "ninh thuan": {
    cityVi: "Ninh Thuận",
    districtAscii: "Phan Rang",
    hotelStreet: "88 Yên Ninh, Biển Bình Sơn, TP. Phan Rang - Tháp Chàm, Ninh Thuận",
    homestayStreet: "32 Đường Mười Sáu Tháng Tư, TP. Phan Rang - Tháp Chàm, Ninh Thuận",
    lat: 11.5648,
    lng: 109.0112,
    localFlavor: "khám phá cung đường biển Vĩnh Hy tuyệt đẹp, vườn nho trĩu quả và tháp Chăm Po Klong Garai cổ kính"
  },
  "phu tho": {
    cityVi: "Phú Thọ",
    districtAscii: "Viet Tri",
    hotelStreet: "92 Hùng Vương, Phường Gia Cẩm, TP. Việt Trì, Phú Thọ",
    homestayStreet: "25 Nguyễn Tất Thành, Khu công viên Văn Lang, TP. Việt Trì, Phú Thọ",
    lat: 21.3227,
    lng: 105.4020,
    localFlavor: "hành hương về Khu di tích lịch sử Đền Hùng linh thiêng và dạo mát quanh hồ công viên Văn Lang"
  },
  "phu yen": {
    cityVi: "Phú Yên",
    districtAscii: "Tuy Hoa",
    hotelStreet: "56 Độc Lập, Phường 7, TP. Tuy Hòa, Phú Yên",
    homestayStreet: "29 Hùng Vương, Phường 6, TP. Tuy Hòa, Phú Yên",
    lat: 13.0912,
    lng: 109.3135,
    localFlavor: "chiêm ngưỡng Ghềnh Đá Đĩa kỳ vĩ, tháp Nghinh Phong ven biển và vẻ đẹp hoa vàng trên cỏ xanh"
  },
  "quang binh": {
    cityVi: "Quảng Bình",
    districtAscii: "Dong Hoi",
    hotelStreet: "48 Trương Pháp, Biển Nhật Lệ, TP. Đồng Hới, Quảng Bình",
    homestayStreet: "19 Thị trấn Phong Nha, Huyện Bố Trạch, Quảng Bình",
    lat: 17.4712,
    lng: 106.6225,
    localFlavor: "tắm biển Nhật Lệ cát trắng mịn và khám phá kỳ quan thiên nhiên động Phong Nha – Thiên Đường"
  },
  "quang nam": {
    cityVi: "Quảng Nam",
    districtAscii: "Hoi An",
    hotelStreet: "62 Hai Bà Trưng, Phường Cẩm Phô, TP. Hội An, Quảng Nam",
    homestayStreet: "24 Cửa Đại, Phường Cẩm Châu, TP. Hội An, Quảng Nam",
    lat: 15.8798,
    lng: 108.3275,
    localFlavor: "dạo phố cổ Hội An lung linh đèn lồng bên sông Hoài, đạp xe qua cánh đồng lúa và tắm biển An Bàng"
  },
  "quang ngai": {
    cityVi: "Quảng Ngãi",
    districtAscii: "Quang Ngai",
    hotelStreet: "95 Hùng Vương, Phường Trần Phú, TP. Quảng Ngãi",
    homestayStreet: "28 Quang Trung, Phường Lê Hồng Phong, TP. Quảng Ngãi",
    lat: 15.1214,
    lng: 108.8044,
    localFlavor: "tắm biển Mỹ Khê Quảng Ngãi yên bình và thuận tiện ra cảng Sa Kỳ đi đảo Lý Sơn"
  },
  "quang ninh": {
    cityVi: "Quảng Ninh",
    districtAscii: "Ha Long",
    hotelStreet: "82 Đường Hạ Long, Phường Bãi Cháy, TP. Hạ Long, Quảng Ninh",
    homestayStreet: "26 Anh Đào, Phường Bãi Cháy, TP. Hạ Long, Quảng Ninh",
    lat: 20.9588,
    lng: 107.0468,
    localFlavor: "chiêm ngưỡng kỳ quan Vịnh Hạ Long, dạo biển Bãi Cháy sôi động và thưởng thức chả mực giã tay"
  },
  "quang tri": {
    cityVi: "Quảng Trị",
    districtAscii: "Dong Ha",
    hotelStreet: "54 Hùng Vương, Phường 1, TP. Đông Hà, Quảng Trị",
    homestayStreet: "21 Lê Duẩn, Phường Đông Lễ, TP. Đông Hà, Quảng Trị",
    lat: 16.8163,
    lng: 107.1003,
    localFlavor: "kết nối thuận tiện các điểm di tích lịch sử Thành cổ Quảng Trị, cầu Hiền Lương và biển Cửa Việt"
  },
  "soc trang": {
    cityVi: "Sóc Trăng",
    districtAscii: "Soc Trang",
    hotelStreet: "60 Phú Lợi, Phường 2, TP. Sóc Trăng",
    homestayStreet: "22 Lê Lợi, Phường 6, TP. Sóc Trăng",
    lat: 9.6025,
    lng: 105.9739,
    localFlavor: "chiêm ngưỡng kiến trúc chùa Som Rong, chùa Dơi độc đáo và thưởng thức bún nước lèo, bánh pía Sóc Trăng"
  },
  "son la": {
    cityVi: "Sơn La",
    districtAscii: "Moc Chau",
    hotelStreet: "52 Trường Chinh, Phường Quyết Thắng, TP. Sơn La",
    homestayStreet: "16 Tiểu khu Bản Ôn, Đồi chè Mộc Châu, Sơn La",
    lat: 20.8442,
    lng: 104.6395,
    localFlavor: "dạo bước giữa đồi chè trái tim xanh mướt, mùa hoa mận trắng và khí hậu cao nguyên Mộc Châu mát lành"
  },
  "tay ninh": {
    cityVi: "Tây Ninh",
    districtAscii: "Tay Ninh",
    hotelStreet: "76 Đường 30 Tháng 4, Phường 3, TP. Tây Ninh",
    homestayStreet: "24 Bời Lời, Đường lên Núi Bà Đen, TP. Tây Ninh",
    lat: 11.3100,
    lng: 106.0983,
    localFlavor: "đi cáp treo săn mây trên đỉnh Núi Bà Đen – nóc nhà Nam Bộ và thưởng thức bánh tráng phơi sương đặc sản"
  },
  "thai binh": {
    cityVi: "Thái Bình",
    districtAscii: "Thai Binh",
    hotelStreet: "68 Lý Bôn, Phường Đề Thám, TP. Thái Bình",
    homestayStreet: "22 Lê Quý Đôn, Phường Kỳ Bá, TP. Thái Bình",
    lat: 20.4463,
    lng: 106.3366,
    localFlavor: "nghỉ ngơi yên tĩnh giữa trung tâm thành phố, ghé thăm chùa Keo cổ kính và biển cồn Đen nguyên sơ"
  },
  "thai nguyen": {
    cityVi: "Thái Nguyên",
    districtAscii: "Thai Nguyen",
    hotelStreet: "74 Lương Ngọc Quyến, Phường Hoàng Văn Thụ, TP. Thái Nguyên",
    homestayStreet: "19 Đường ven Hồ Núi Cốc, Huyện Đại Từ, Thái Nguyên",
    lat: 21.5942,
    lng: 105.8482,
    localFlavor: "thưởng thức hương trà Tân Cương đệ nhất danh trà và du ngoạn thắng cảnh Hồ Núi Cốc thơ mộng"
  },
  "thanh hoa": {
    cityVi: "Thanh Hóa",
    districtAscii: "Sam Son",
    hotelStreet: "66 Hồ Xuân Hương, Phường Bắc Sơn, TP. Sầm Sơn, Thanh Hóa",
    homestayStreet: "35 Đại lộ Lê Lợi, Phường Lam Sơn, TP. Thanh Hóa",
    lat: 19.7445,
    lng: 105.9012,
    localFlavor: "hòa mình vào bãi biển Sầm Sơn nhộn nhịp hoặc thư giãn giữa thiên nhiên ruộng bậc thang Pù Luông"
  },
  "tien giang": {
    cityVi: "Tiền Giang",
    districtAscii: "My Tho",
    hotelStreet: "54 Đường 30 Tháng 4, Phường 1, TP. Mỹ Tho, Tiền Giang",
    homestayStreet: "16 Cồn Thới Sơn, TP. Mỹ Tho, Tiền Giang",
    lat: 10.3540,
    lng: 106.3636,
    localFlavor: "du thuyền sông Tiền ngắm bốn cù lao Long – Lân – Quy – Phụng và thưởng thức hủ tiếu Mỹ Tho trứ danh"
  },
  "tra vinh": {
    cityVi: "Trà Vinh",
    districtAscii: "Tra Vinh",
    hotelStreet: "58 Điện Biên Phủ, Phường 6, TP. Trà Vinh",
    homestayStreet: "21 Nguyễn Thị Minh Khai, Khu Ao Bà Om, TP. Trà Vinh",
    lat: 9.9347,
    lng: 106.3453,
    localFlavor: "tản bộ dưới những hàng cây cổ thụ rợp mát quanh thắng cảnh Ao Bà Om và khám phá văn hóa Khmer đặc sắc"
  },
  "tuyen quang": {
    cityVi: "Tuyên Quang",
    districtAscii: "Tuyen Quang",
    hotelStreet: "62 Bình Thuận, Phường Tân Quang, TP. Tuyên Quang",
    homestayStreet: "15 Khu du lịch sinh thái Na Hang, Tuyên Quang",
    lat: 21.8236,
    lng: 105.2142,
    localFlavor: "dạo mát bên bờ sông Lô hiền hòa và khám phá hồ sinh thái Na Hang – Lâm Bình non nước hữu tình"
  },
  "vinh long": {
    cityVi: "Vĩnh Long",
    districtAscii: "Vinh Long",
    hotelStreet: "48 Phạm Thái Bường, Phường 4, TP. Vĩnh Long",
    homestayStreet: "18 Cù lao An Bình, Huyện Long Hồ, Vĩnh Long",
    lat: 10.2537,
    lng: 105.9722,
    localFlavor: "trải nghiệm không gian miệt vườn cù lao An Bình trĩu quả và nhịp sống hiền hòa bên dòng Cổ Chiên"
  },
  "vinh phuc": {
    cityVi: "Vĩnh Phúc",
    districtAscii: "Tam Dao",
    hotelStreet: "56 Mê Linh, Phường Liên Bảo, TP. Vĩnh Yên, Vĩnh Phúc",
    homestayStreet: "22 Khu 1, Thị trấn Tam Đảo, Huyện Tam Đảo, Vĩnh Phúc",
    lat: 21.4565,
    lng: 105.6442,
    localFlavor: "tận hưởng khí hậu bốn mùa trong một ngày nơi thị trấn mờ sương Tam Đảo hoặc nghỉ dưỡng bên hồ Đại Lải"
  },
  "yen bai": {
    cityVi: "Yên Bái",
    districtAscii: "Yen Bai",
    hotelStreet: "64 Điện Biên, Phường Đồng Tâm, TP. Yên Bái",
    homestayStreet: "14 Bản Thái, Huyện Mù Cang Chải, Yên Bái",
    lat: 21.7168,
    lng: 104.8986,
    localFlavor: "ngắm kiệt tác ruộng bậc thang Mù Cang Chải, tắm khoáng nóng Trạm Tấu và du ngoạn hồ Thác Bà"
  }
};

function normalizeKey(value: string | null | undefined): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/^tp\.?\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isSyntheticRoomNote(raw: string | null | undefined): boolean {
  const text = String(raw || "").trim();
  if (!text) return true;
  if (
    /^DEMO_/i.test(text) ||
    /giả lập để kiểm thử/i.test(text) ||
    /chưa xác minh/i.test(text) ||
    /không giao dịch thực tế/i.test(text) ||
    /^Phòng mẫu\b/i.test(text) ||
    /^Phòng HCM seed\b/i.test(text) ||
    /^Phòng test\b/i.test(text)
  ) {
    return true;
  }
  return text.length < 45;
}

export interface RoomCopyInput {
  id?: number | null;
  soPhong?: string | null;
  loaiPhong?: string | null;
  loaiGiuong?: string | null;
  viewPhong?: string | null;
  dienTich?: number | string | null;
  soKhachToiDa?: number | string | null;
  loaiLuuTruTen?: string | null;
  tinhThanh?: string | null;
  quanHuyen?: string | null;
}

export function buildVividRoomDescription(input: RoomCopyInput): string {
  const seed = Math.abs(Number(input.id || 0)) || String(input.soPhong || "1").length;
  const area = Number(input.dienTich || 0);
  const guests = Math.max(1, Number(input.soKhachToiDa || 2));
  const roomTypeRaw = normalizeKey(input.loaiPhong);
  const stayRaw = normalizeKey(input.loaiLuuTruTen);
  const viewRaw = normalizeKey(input.viewPhong);
  const cityKey = normalizeKey(input.tinhThanh);
  const profile = PROVINCE_PROFILES[cityKey];

  const cityLabel = profile?.cityVi || formatVietnameseLocation(input.tinhThanh) || "điểm đến";
  const districtLabel = formatVietnameseLocation(input.quanHuyen);
  const placePhrase =
    districtLabel && normalizeKey(districtLabel) !== normalizeKey(cityLabel)
      ? `${districtLabel}, ${cityLabel}`
      : cityLabel;

  const roomLabel = formatVietnameseRoomType(input.loaiPhong) || "Phòng nghỉ";
  const bedLabel = (formatVietnameseBedType(input.loaiGiuong) || "giường nệm êm ái").toLowerCase();
  const stayLabel = formatVietnameseStayType(input.loaiLuuTruTen);
  const areaPhrase = area > 0 ? `rộng ${area.toLocaleString("vi-VN")} m²` : "bố trí thoáng rộng";

  let viewScene = "cửa sổ lớn đón ánh sáng tự nhiên và làn gió mát lành suốt cả ngày";
  if (viewRaw.includes("bien")) {
    viewScene = "tầm nhìn hướng biển thoáng đãng, đón trọn làn gió mát rượi và ánh nắng ban mai";
  } else if (viewRaw.includes("vuon") || viewRaw.includes("san vuon")) {
    viewScene = "khung cửa mở ra khoảng sân vườn xanh mát, yên bình tách biệt khỏi nhịp phố ồn ào";
  } else if (viewRaw.includes("rung thong")) {
    viewScene = "ban công nhìn ra đồi thông xanh rì, tận hưởng bầu không khí trong lành đặc trưng phố núi";
  } else if (viewRaw.includes("song") || viewRaw.includes("cho noi")) {
    viewScene = "góc nhìn hướng dòng sông hiền hòa, thoáng gió và thư thái mỗi buổi sớm chiều";
  } else if (viewRaw.includes("ho boi")) {
    viewScene = "tầm nhìn hướng hồ bơi trong xanh ngay khuôn viên nội khu ngập tràn sức sống";
  } else if (viewRaw.includes("ho")) {
    viewScene = "khung cảnh mặt hồ phẳng lặng, mang lại cảm giác thư thái ngay khi kéo rèm cửa";
  } else if (viewRaw.includes("pho co")) {
    viewScene = "ban công nhìn xuống những mái ngói và nhịp sống phố cổ trầm mặc, đầy chất thơ";
  } else if (viewRaw.includes("hoang hon")) {
    viewScene = "tầm nhìn thoáng rộng lý tưởng để chiêm ngưỡng khoảnh khắc hoàng hôn buông xuống tuyệt đẹp";
  } else if (viewRaw.includes("skyline") || viewRaw.includes("thanh pho") || viewRaw.includes("trung tam")) {
    viewScene = "cửa kính lớn ngắm nhịp sống phố thị lung linh về đêm nhưng vẫn giữ trọn sự yên tĩnh bên trong";
  } else {
    viewScene = `không gian ${formatVietnameseViewType(input.viewPhong).toLowerCase() || "thoáng mát"} ngập tràn ánh sáng tự nhiên`;
  }

  let opening = "";
  if (roomTypeRaw.includes("family") || guests >= 4) {
    const variants = [
      `${roomLabel} ${areaPhrase} tại ${placePhrase} mang đến không gian quây quần ấm cúng cho gia đình hoặc nhóm bạn tối đa ${guests} người, nổi bật với ${viewScene}.`,
      `Được thiết kế dành riêng cho kỳ nghỉ gia đình và nhóm bạn đến ${guests} khách, ${roomLabel.toLowerCase()} ${areaPhrase} mở ra ${viewScene} ngay giữa ${placePhrase}.`,
      `Không gian nghỉ dưỡng rộng rãi ${area > 0 ? `${area} m²` : ""} kết nối các thành viên trong chuyến đi ${placePhrase}, kết hợp hài hòa giữa sự riêng tư và ${viewScene}.`
    ];
    opening = variants[seed % variants.length];
  } else if (roomTypeRaw.includes("suite") || roomTypeRaw.includes("vip") || roomTypeRaw.includes("penthouse") || roomTypeRaw.includes("villa")) {
    const variants = [
      `${roomLabel} ${areaPhrase} là lựa chọn nghỉ dưỡng cao cấp tại ${placePhrase}, sở hữu thiết kế tinh tế cùng ${viewScene}.`,
      `Tận hưởng kỳ nghỉ trọn vẹn trong không gian ${roomLabel.toLowerCase()} ${areaPhrase} sang trọng tại ${placePhrase}, nơi có khu vực tiếp khách thư giãn và ${viewScene}.`,
      `Mang phong cách lưu trú tinh tế và riêng tư tại ${placePhrase}, ${roomLabel.toLowerCase()} ${areaPhrase} gây ấn tượng ngay từ bước chân đầu tiên nhờ ${viewScene}.`
    ];
    opening = variants[seed % variants.length];
  } else if (stayRaw.includes("homestay") || roomTypeRaw.includes("homestay")) {
    const variants = [
      `Mang hơi thở gần gũi và ấm áp của ${stayLabel.toLowerCase()} bản địa tại ${placePhrase}, căn phòng ${areaPhrase} gây thiện cảm với decor mộc mạc tinh tế cùng ${viewScene}.`,
      `Một góc trú chân dịu dàng và chăm chút tỉ mỉ tại ${placePhrase}: phòng ${areaPhrase} sạch thơm, ngập nắng sớm với ${viewScene}.`,
      `Không gian ${stayLabel.toLowerCase()} ${areaPhrase} mang nét duyên địa phương của ${placePhrase}, yên tĩnh và thư thái với ${viewScene}.`
    ];
    opening = variants[seed % variants.length];
  } else if (roomTypeRaw.includes("standard") || guests === 1) {
    const variants = [
      `${roomLabel} ${areaPhrase} tại ${placePhrase} được bài trí gọn gàng, sáng thoáng với ${viewScene}, rất vừa vặn cho khách đi lẻ, công tác hoặc cặp đôi thích sự tối giản tiện nghi.`,
      `Thiết kế thông minh trên diện tích ${area > 0 ? `${area} m²` : "tiêu chuẩn"} giúp căn phòng luôn thoáng đãng, yên tĩnh nghỉ ngơi sau ngày dài khám phá ${placePhrase} cùng ${viewScene}.`,
      `Lựa chọn lưu trú tiết kiệm nhưng chỉn chu từng chi tiết tại ${placePhrase}: ${roomLabel.toLowerCase()} ${areaPhrase} sạch sẽ, ấm cúng với ${viewScene}.`
    ];
    opening = variants[seed % variants.length];
  } else {
    const variants = [
      `${roomLabel} ${areaPhrase} tại ${placePhrase} kết hợp hài hòa giữa gam màu nội thất ấm áp và ${viewScene}, mang lại giấc ngủ sâu thư thái cho tối đa ${guests} khách.`,
      `Không gian nghỉ ngơi ${areaPhrase} thoáng sáng giữa ${placePhrase}, được chăm chút chỉn chu với phong cách hiện đại, thanh lịch và ${viewScene}.`,
      `Điểm dừng chân lý tưởng tại ${placePhrase} dành cho cặp đôi hoặc chuyến công tác dài ngày: ${roomLabel.toLowerCase()} ${areaPhrase} yên tĩnh, đón trọn ${viewScene}.`
    ];
    opening = variants[seed % variants.length];
  }

  const amenityVariants = [
    `Phòng trang bị sẵn ${bedLabel} phủ chăn ga cotton trắng mịn, điều hòa mát sâu êm ái, Smart TV, Wi-Fi tốc độ cao, bàn trà – cà phê miễn phí và phòng tắm riêng nước nóng 24/7 luôn thơm sạch.`,
    `Nội thất bên trong gồm ${bedLabel} nâng đỡ êm lưng, máy lạnh 2 chiều, tủ mát mini, ấm đun siêu tốc kèm trà & nước suối mỗi ngày, kết nối Wi-Fi mạnh và khu vệ sinh khép kín đầy đủ khăn tắm, đồ dùng cá nhân.`,
    `Mỗi chi tiết đều sẵn sàng cho kỳ nghỉ thoải mái: ${bedLabel} sạch sẽ, rèm cản sáng ngủ ngon, điều hòa, truyền hình thông minh, góc làm việc/thư giãn gọn gàng cùng phòng tắm riêng vòi sen nước nóng ổn định.`
  ];
  const amenities = amenityVariants[(seed + 1) % amenityVariants.length];

  const flavor =
    profile?.localFlavor ||
    `dạo chơi các điểm tham quan nổi bật, thưởng thức ẩm thực đặc sản và tận hưởng nhịp sống tại ${cityLabel}`;
  const closingVariants = [
    `Từ chỗ nghỉ, bạn dễ dàng ${flavor}, rất thuận tiện để vừa đi chơi trải nghiệm vừa có chốn về nghỉ ngơi riêng tư, an tâm.`,
    `Vị trí thuận lợi giúp bạn nhẹ nhàng lên lịch trình ${flavor}, tận hưởng trọn vẹn từng khoảnh khắc đáng nhớ trong chuyến đi.`,
    `Lựa chọn tuyệt vời để bạn thoải mái ${flavor} suốt ngày dài rồi trở về căn phòng mát lành, sạch tươm nghỉ ngơi trọn giấc.`
  ];
  const closing = closingVariants[(seed + 2) % closingVariants.length];

  return `${opening} ${amenities} ${closing}`;
}

/**
 * Polishes synthetic demo hotel names, placeholder addresses, missing coordinates,
 * and industrial room descriptions on both Local and Render Cloud startups.
 */
export async function syncDemoRoomAndHotelContent() {
  try {
    // 1. Upgrade synthetic/null hotel names, addresses, provinces, districts, emails, and coordinates
    const hotelsRes = await query<{
      makhachsan: number;
      tenkhachsan: string;
      tinhthanh: string | null;
      quanhuyen: string | null;
      diachi: string | null;
      email: string | null;
      vido: string | null;
      kinhdo: string | null;
      stay_code: string | null;
    }>(`
      SELECT
        ks.makhachsan,
        ks.tenkhachsan,
        ks.tinhthanh,
        ks.quanhuyen,
        ks.diachi,
        ks.email,
        ks.vido::text AS vido,
        ks.kinhdo::text AS kinhdo,
        ls.ma AS stay_code
      FROM khachsan ks
      LEFT JOIN loaicosoluutru ls ON ls.maloai = ks.maloailuutru
      ORDER BY ks.makhachsan ASC
    `);

    const existingNames = new Set(
      hotelsRes.rows.map((h) => String(h.tenkhachsan || "").trim().toLowerCase())
    );

    const hIds: number[] = [];
    const hNames: string[] = [];
    const hCities: Array<string | null> = [];
    const hAddrs: string[] = [];
    const hDistricts: Array<string | null> = [];
    const hEmails: Array<string | null> = [];
    const hLats: Array<number | null> = [];
    const hLngs: Array<number | null> = [];

    for (const hotel of hotelsRes.rows) {
      const rawAddr = String(hotel.diachi || "").trim();
      const preLoc = inferCanonicalLocationFromHotel({
        name: hotel.tenkhachsan,
        city: hotel.tinhthanh,
        district: hotel.quanhuyen,
        address: rawAddr
      });
      const cityKey = normalizeKey(preLoc.city || hotel.tinhthanh);
      const profile = PROVINCE_PROFILES[cityKey];
      const isHomestay = String(hotel.stay_code || "").toUpperCase() === "HOMESTAY" ||
        /homestay/i.test(String(hotel.tenkhachsan || ""));

      let newName = String(hotel.tenkhachsan || "").trim();
      if (needsHotelNamePolish(newName, preLoc.city)) {
        const realisticBase = resolveRealisticHotelName(newName, {
          city: preLoc.city,
          district: preLoc.district,
          hotelId: hotel.makhachsan
        });

        existingNames.delete(newName.toLowerCase());
        let candidate = realisticBase;
        if (existingNames.has(candidate.toLowerCase())) {
          const streetPart = rawAddr
            .split(",")[0]
            ?.replace(/^\d+[A-Za-z\/-]*\s*/, "")
            .trim();
          const streetVi = formatVietnameseLocation(streetPart);
          const withStreet =
            streetVi && !candidate.toLowerCase().includes(streetVi.toLowerCase())
              ? `${candidate} (${streetVi})`
              : `${candidate} – Cơ sở 2`;
          candidate = !existingNames.has(withStreet.toLowerCase())
            ? withStreet
            : `${candidate} (${formatVietnameseLocation(preLoc.district || preLoc.city || "Trung tâm")} ${hotel.makhachsan})`;
        }
        newName = candidate;
        existingNames.add(newName.toLowerCase());
      }

      const isAsciiOnlyAddr =
        Boolean(rawAddr) &&
        !/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(rawAddr);

      const polishAsciiAddress = (asciiAddr: string): string => {
        const lower = asciiAddr.toLowerCase().trim();
        if (lower.includes("nguyen hue") && lower.includes("ho chi minh")) {
          return `${68 + (hotel.makhachsan % 9) * 9} Nguyễn Huệ, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh`;
        }
        if (lower.includes("vo nguyen giap") && lower.includes("da nang")) {
          return `${88 + (hotel.makhachsan % 11) * 10} Võ Nguyên Giáp, Quận Ngũ Hành Sơn, TP. Đà Nẵng`;
        }
        if (lower.includes("tran phu") && lower.includes("nha trang")) {
          return "78 Trần Phú, Phường Lộc Thọ, TP. Nha Trang, Khánh Hòa";
        }
        if (lower.includes("le dai hanh") && lower.includes("da lat")) {
          return "16 Lê Đại Hành, Phường 3, TP. Đà Lạt, Lâm Đồng";
        }
        if (lower.includes("ho tuyen lam") && lower.includes("da lat")) {
          return "Khu du lịch Hồ Tuyền Lâm, Phường 4, TP. Đà Lạt, Lâm Đồng";
        }
        if (lower.includes("tran hung dao") && lower.includes("phu quoc")) {
          return "118 Trần Hưng Đạo, Dương Đông, TP. Phú Quốc, Kiên Giang";
        }
        if (lower.includes("cam chau") && lower.includes("hoi an")) {
          return "36 Cẩm Châu, TP. Hội An, Quảng Nam";
        }
        if (lower.includes("ben ninh kieu") && lower.includes("can tho")) {
          return `${26 + (hotel.makhachsan % 7) * 6} Hai Bà Trưng, Bến Ninh Kiều, Quận Ninh Kiều, TP. Cần Thơ`;
        }
        // Generic "<Place>, <District>, <Province>" ASCII stubs without street numbers -> use authentic accented province street
        if (profile && !/\d/.test(asciiAddr)) {
          return isHomestay ? profile.homestayStreet : profile.hotelStreet;
        }
        return asciiAddr
          .split(",")
          .map((seg) => formatVietnameseLocation(seg.trim()) || seg.trim())
          .join(", ");
      };

      const needsAddr =
        !rawAddr ||
        /Dữ liệu demo/i.test(rawAddr) ||
        /chưa xác minh/i.test(rawAddr) ||
        /Dia chi tam thoi/i.test(rawAddr);

      const newAddress = needsAddr
        ? (profile
            ? (isHomestay ? profile.homestayStreet : profile.hotelStreet)
            : `Khu trung tâm ${formatVietnameseLocation(preLoc.city) || "thành phố"}`)
        : isAsciiOnlyAddr
          ? polishAsciiAddress(rawAddr)
          : rawAddr;

      const finalLoc = inferCanonicalLocationFromHotel({
        name: newName,
        city: preLoc.city,
        district: preLoc.district || profile?.districtAscii || null,
        address: newAddress
      });
      const newCity = finalLoc.city || hotel.tinhthanh;
      const newDistrict = finalLoc.district || profile?.districtAscii || null;

      const rawEmail = String(hotel.email || "").trim();
      const needsEmail = !rawEmail || /@bento(?:booking|resort|-hospitality)\.vn$/i.test(rawEmail);
      const newEmail = needsEmail ? buildRealisticHotelEmail(newName, hotel.makhachsan) : rawEmail;

      const curLat = hotel.vido != null ? Number(hotel.vido) : NaN;
      const curLng = hotel.kinhdo != null ? Number(hotel.kinhdo) : NaN;
      const needsCoords = !Number.isFinite(curLat) || !Number.isFinite(curLng) || curLat === 0 || curLng === 0;

      let newLat: number | null = needsCoords ? null : curLat;
      let newLng: number | null = needsCoords ? null : curLng;
      if (needsCoords && profile) {
        const jitterLat = isHomestay ? 0.0028 : -0.0014;
        const jitterLng = isHomestay ? -0.0024 : 0.0016;
        newLat = Number((profile.lat + jitterLat).toFixed(6));
        newLng = Number((profile.lng + jitterLng).toFixed(6));
      }

      if (
        newName !== hotel.tenkhachsan ||
        newCity !== hotel.tinhthanh ||
        newAddress !== rawAddr ||
        newDistrict !== hotel.quanhuyen ||
        newEmail !== rawEmail ||
        (needsCoords && newLat != null && newLng != null)
      ) {
        hIds.push(hotel.makhachsan);
        hNames.push(newName);
        hCities.push(newCity);
        hAddrs.push(newAddress);
        hDistricts.push(newDistrict);
        hEmails.push(newEmail);
        hLats.push(newLat);
        hLngs.push(newLng);
      }
    }

    if (hIds.length > 0) {
      await query(
        `UPDATE khachsan AS ks
         SET tenkhachsan = u.tenkhachsan,
             tinhthanh = COALESCE(u.tinhthanh, ks.tinhthanh),
             diachi = u.diachi,
             quanhuyen = COALESCE(u.quanhuyen, ks.quanhuyen),
             email = COALESCE(u.email, ks.email),
             vido = COALESCE(NULLIF(ks.vido, 0), u.vido),
             kinhdo = COALESCE(NULLIF(ks.kinhdo, 0), u.kinhdo)
         FROM UNNEST($1::int[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::numeric[], $8::numeric[])
           AS u(makhachsan, tenkhachsan, tinhthanh, diachi, quanhuyen, email, vido, kinhdo)
         WHERE ks.makhachsan = u.makhachsan`,
        [hIds, hNames, hCities, hAddrs, hDistricts, hEmails, hLats, hLngs]
      );
      logger.info({ updatedHotels: hIds.length }, "Polished demo hotel names, locations, emails, and map coordinates.");
    }

    // 1b. Sync tour departure points (`goidulich.diemkhoihanh`) and secondary operational logs still holding "Bento ..." hotel names
    const toursRes = await query<{
      magoi: number;
      diemkhoihanh: string | null;
      tenkhachsan: string | null;
      tinhthanh: string | null;
    }>(`
      SELECT t.magoi, t.diemkhoihanh, ks.tenkhachsan, ks.tinhthanh
      FROM goidulich t
      LEFT JOIN khachsan ks ON ks.makhachsan = t.makhachsan
      WHERE t.diemkhoihanh ILIKE '%bento%'
    `).catch(() => ({ rows: [] }));

    for (const t of toursRes.rows) {
      const resolvedDep = resolveRealisticHotelName(t.diemkhoihanh, { city: t.tinhthanh });
      const nextDep = /\bbento\b/i.test(resolvedDep) && t.tenkhachsan ? t.tenkhachsan : resolvedDep;
      if (nextDep && nextDep !== t.diemkhoihanh) {
        await query(`UPDATE goidulich SET diemkhoihanh = $1 WHERE magoi = $2`, [nextDep, t.magoi]);
      }
    }

    // 1c. Remove cross-island/mainland false landmark links (e.g. Côn Đảo linked to mainland Vũng Tàu 250m, Hà Tiên linked to Phú Quốc)
    await query(`
      DELETE FROM khachsan_diadiem ksd
      USING khachsan ks, diadiemdulich dd
      WHERE ksd.makhachsan = ks.makhachsan
        AND ksd.madiadiem = dd.madiadiem
        AND (
          (lower(COALESCE(ks.quanhuyen, '')) = 'con dao' AND lower(COALESCE(dd.quanhuyen, '')) <> 'con dao' AND dd.tendiadiem NOT ILIKE '%côn đảo%')
          OR (lower(COALESCE(ks.quanhuyen, '')) <> 'con dao' AND dd.tendiadiem ILIKE '%côn đảo%')
          OR (lower(COALESCE(ks.quanhuyen, '')) = 'ha tien' AND dd.tendiadiem ILIKE '%phú quốc%')
          OR (lower(COALESCE(ks.quanhuyen, '')) = 'phu quoc' AND dd.tendiadiem ILIKE '%hà tiên%')
        )
    `).catch(() => undefined);

    await query(`
      UPDATE chiphi c
      SET noidung = regexp_replace(c.noidung, 'tai Bento [^|]+$', 'tại ' || ks.tenkhachsan)
      FROM khachsan ks
      WHERE ks.makhachsan = c.makhachsan
        AND c.noidung LIKE '%tai Bento %'
    `).catch(() => undefined);

    await query(`
      UPDATE phanhoi p
      SET noidung = regexp_replace(p.noidung, 'Cơ sở: Bento [^|]+\\|', 'Cơ sở: ' || ks.tenkhachsan || ' |')
      FROM giaodich gd
      JOIN khachsan ks ON ks.makhachsan = gd.makhachsan
      WHERE gd.magiaodich = p.magiaodich
        AND p.noidung LIKE '%Cơ sở: Bento %'
    `).catch(() => undefined);

    const bcastRows = await query<{ hotel_name: string }>(`
      SELECT DISTINCT hotel_name
      FROM cskh_broadcast_recipient
      WHERE hotel_name ILIKE '%bento%'
        AND lower(trim(hotel_name)) <> 'bento booking'
    `).catch(() => ({ rows: [] }));
    for (const row of bcastRows.rows) {
      const oldVal = row.hotel_name;
      const nextVal = /^bento\s+resort$/i.test(oldVal.trim())
        ? "Furama Resort Đà Nẵng"
        : resolveRealisticHotelName(oldVal);
      if (nextVal && nextVal !== oldVal) {
        await query(`UPDATE cskh_broadcast_recipient SET hotel_name = $1 WHERE hotel_name = $2`, [nextVal, oldVal]).catch(() => undefined);
      }
    }

    // 2. Clean synthetic phong.vitri ('Khu vực tìm kiếm: ... (demo)')
    await query(`
      UPDATE phong p
      SET vitri = ks.diachi
      FROM khachsan ks
      WHERE ks.makhachsan = p.makhachsan
        AND (
          p.vitri IS NULL
          OR p.vitri ILIKE '%(demo)%'
          OR p.vitri ILIKE 'Khu vực tìm kiếm:%'
          OR p.vitri ILIKE '%Dia chi tam thoi%'
        )
    `);

    // 3. Upgrade synthetic/industrial/blank phong.ghichu into vivid hospitality copy
    const roomsRes = await query<{
      maphong: number;
      sophong: string | null;
      loaiphong: string | null;
      loaigiuong: string | null;
      viewphong: string | null;
      dientich: string | null;
      sokhachtoida: number | null;
      ghichu: string | null;
      tinhthanh: string | null;
      quanhuyen: string | null;
      stay_name: string | null;
    }>(`
      SELECT
        p.maphong,
        p.sophong,
        p.loaiphong,
        p.loaigiuong,
        p.viewphong,
        p.dientich::text AS dientich,
        p.sokhachtoida,
        p.ghichu,
        ks.tinhthanh,
        ks.quanhuyen,
        COALESCE(ls.tenloai, 'Hotel') AS stay_name
      FROM phong p
      JOIN khachsan ks ON ks.makhachsan = p.makhachsan
      LEFT JOIN loaicosoluutru ls ON ls.maloai = ks.maloailuutru
      ORDER BY p.maphong ASC
    `);

    const ids: number[] = [];
    const notes: string[] = [];
    for (const room of roomsRes.rows) {
      if (!isSyntheticRoomNote(room.ghichu)) continue;
      ids.push(room.maphong);
      notes.push(
        buildVividRoomDescription({
          id: room.maphong,
          soPhong: room.sophong,
          loaiPhong: room.loaiphong,
          loaiGiuong: room.loaigiuong,
          viewPhong: room.viewphong,
          dienTich: room.dientich,
          soKhachToiDa: room.sokhachtoida,
          loaiLuuTruTen: room.stay_name,
          tinhThanh: room.tinhthanh,
          quanHuyen: room.quanhuyen
        })
      );
    }

    if (ids.length > 0) {
      await query("ALTER TABLE phong ALTER COLUMN ghichu TYPE text").catch(() => undefined);
      await query(
        `UPDATE phong AS p
         SET ghichu = u.ghichu
         FROM UNNEST($1::int[], $2::text[]) AS u(maphong, ghichu)
         WHERE p.maphong = u.maphong`,
        [ids, notes]
      );
      logger.info({ updatedRooms: ids.length }, "Upgraded synthetic room descriptions to vivid hospitality copy.");
    }
  } catch (error) {
    logger.warn({ err: error }, "Skipped demo room & hotel content polish.");
  }
}
