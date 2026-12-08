import test from "node:test";
import assert from "node:assert/strict";
import { buildRoomFieldAnswer, detectRequestedRoomFields, type RoomFieldData } from "./room-field-qa";
import { formatVietnameseHotelName } from "../../../shared/utils/vi-location";
import {
  buildRealisticHotelEmail,
  inferCanonicalLocationFromHotel,
  matchRealisticHotelInText,
  resolveRealisticHotelName
} from "../../../shared/utils/realistic-hotel-names";
import { AIService } from "./ai.service";
import type { SearchBookingInput } from "../../booking/services/booking.service";

const sampleRoom: RoomFieldData = {
  id: 2060,
  soPhong: "BVT-V105",
  loaiPhong: "Villa",
  dienTich: 190,
  vitri: "Khu Biệt thự biển A1",
  loaiGiuong: "King",
  viewPhong: "Biển",
  gia: 30000,
  soKhachToiDa: 10,
  trangThai: "Trong",
  trangThaiRealtime: "Available",
  tinhTrangPhong: "Tot",
  ghiChu: "Biệt thự riêng rộng 190 m², hồ bơi riêng, Wi-Fi tốc độ cao.",
  khachSan: "Bento Nghinh Phong & Hồ Tràm Pool Villas",
  loaiLuuTruTen: "Villa",
  quanHuyen: "Vung Tau",
  tinhThanh: "Ba Ria - Vung Tau",
  diaChi: "28 Hạ Long, Bãi Trước, TP. Vũng Tàu, Bà Rịa - Vũng Tàu",
  hotelLatitude: 10.3414,
  hotelLongitude: 107.0908,
  nearbyPlaceName: "Vũng Tàu",
  nearbyDistanceLabel: "250 m",
  nearbyTravelTimeLabel: "3 phút",
  deal: {
    hasPromotion: true,
    label: "Giảm 30% Mùa Hè",
    savingLabel: "9.000 đ",
    finalTotal: 21000,
    finalTotalFormatted: "21.000 đ"
  }
};

test("detectRequestedRoomFields isolates exact requested fields without hijacking search/refinement turns", () => {
  assert.deepEqual(detectRequestedRoomFields("địa chỉ ở đâu"), ["address"]);
  assert.deepEqual(detectRequestedRoomFields("khách sạn này nằm ở đâu vậy?"), ["address"]);
  assert.deepEqual(detectRequestedRoomFields("diện tích bao nhiêu và giường gì?"), ["area", "bed"]);
  assert.deepEqual(detectRequestedRoomFields("dien tich bao nhieu"), ["area"]);
  assert.deepEqual(detectRequestedRoomFields("bờ biển cách bao xa?"), ["distance"]);
  assert.deepEqual(detectRequestedRoomFields("chính sách nhận trả phòng mấy giờ?"), ["checkin_checkout"]);
  assert.deepEqual(detectRequestedRoomFields("phòng này tối đa mấy người?"), ["capacity"]);
  assert.deepEqual(detectRequestedRoomFields("view hướng nào?"), ["view"]);
  assert.deepEqual(detectRequestedRoomFields("mã phòng là gì?"), ["room_code"]);
  assert.deepEqual(detectRequestedRoomFields("giá phòng một đêm bao nhiêu?"), ["price"]);
  assert.deepEqual(detectRequestedRoomFields("cách biển bao xa?"), ["distance"]);
  // Spoken voice phrases without question marks from real user testing
  assert.deepEqual(detectRequestedRoomFields("cho tôi địa chỉ"), ["address"]);
  assert.deepEqual(detectRequestedRoomFields("cho tôi địa chỉ cho tôi địa chỉ"), ["address"]);
  assert.deepEqual(detectRequestedRoomFields("Không đâu có cho địa chỉ"), ["address"]);
  assert.deepEqual(
    detectRequestedRoomFields("có hai cái khách sạn này cái phòng mà tao không biết nó nằm ở cái khách sạn nào luôn chưa thì bấm vô xem chi tiết"),
    ["hotel_name", "address"]
  );

  // Search & refinement turns must NOT be hijacked as field inspection
  assert.deepEqual(detectRequestedRoomFields("Tìm phòng ở Đà Nẵng 2 người view biển"), []);
  assert.deepEqual(detectRequestedRoomFields("chỉnh lại số người ở thành 3"), []);
  assert.deepEqual(detectRequestedRoomFields("tìm phòng giá rẻ hơn"), []);
  assert.deepEqual(detectRequestedRoomFields("đổi sang phòng giường đôi"), []);
  assert.deepEqual(detectRequestedRoomFields("đổi phòng"), []);
});

test("buildRoomFieldAnswer returns exact database values for single and multiple requested fields", () => {
  const addrAns = buildRoomFieldAnswer(sampleRoom, ["address"], "địa chỉ ở đâu?");
  assert.match(addrAns.body, /28 Hạ Long, Bãi Trước, TP\. Vũng Tàu, Bà Rịa - Vũng Tàu/);
  assert.ok(addrAns.directionsUrl.includes("google.com/maps/dir"));

  const multiAns = buildRoomFieldAnswer(sampleRoom, ["area", "bed", "capacity"], "diện tích bao nhiêu, giường gì và tối đa mấy người?");
  assert.match(multiAns.body, /190 m²/);
  assert.match(multiAns.body, /Giường đôi cỡ lớn \(King\)/);
  assert.match(multiAns.body, /tối đa 10 khách/);
  assert.equal(multiAns.bullets.length, 3);
});

test("formatVietnameseHotelName maps legacy Bento hotel names to realistic Vietnamese hospitality brands", () => {
  assert.equal(formatVietnameseHotelName("Bento Boutique Sai Gon"), "Rex Hotel Sài Gòn");
  assert.equal(formatVietnameseHotelName("Bento Nghinh Phong & Hồ Tràm Pool Villas"), "Mercure Vũng Tàu Nghinh Phong Villas");
  assert.equal(formatVietnameseHotelName("Bento Mỹ Khê Ocean Resort & Spa Đà Nẵng"), "Hyatt Regency Danang Resort & Spa");
  assert.equal(formatVietnameseHotelName("Bento Rach Gia Transit Hotel"), "Khách sạn Hòa Bình Rạch Giá");
  assert.ok(!/\bbento\b/i.test(formatVietnameseHotelName("Bento Bac Ninh Boutique Hotel")));
  // Never put "Sài Gòn" in non-HCM central hotels or double en-dashes
  const nonHcmCentral = resolveRealisticHotelName("Bento Vinh Long Central Hotel", {
    city: "Vinh Long",
    district: "Tra On",
    hotelId: 81
  });
  assert.ok(!/sài gòn|saigon/i.test(nonHcmCentral), `Unexpected Sài Gòn in non-HCM hotel: ${nonHcmCentral}`);
  assert.ok(!/–.*–/.test(nonHcmCentral), `Unexpected double dash in hotel name: ${nonHcmCentral}`);
  assert.equal(
    resolveRealisticHotelName("Khách sạn Sài Gòn – Trà Ôn – Vĩnh Long", { city: "Vinh Long", district: "Tra On" }),
    "Khách sạn Hòa Bình Trà Ôn, Vĩnh Long"
  );
  assert.equal(
    resolveRealisticHotelName("Khách sạn Sài Gòn – Quận 1 – TP. Hồ Chí Minh", { city: "Ho Chi Minh", district: "Quan 1" }),
    "Khách sạn Bông Sen Sài Gòn"
  );
});

test("inferCanonicalLocationFromHotel and buildRealisticHotelEmail reconcile geographic metadata and realistic emails", () => {
  assert.deepEqual(
    inferCanonicalLocationFromHotel({
      name: "JW Marriott Phu Quoc Emerald Bay Resort",
      city: "An Giang",
      district: null,
      address: "Duong Tran Hung Dao, Phu Quoc, Kien Giang"
    }),
    { city: "Kien Giang", district: "Phu Quoc" }
  );
  assert.deepEqual(
    inferCanonicalLocationFromHotel({
      name: "An Bàng Garden Homestay Hội An",
      city: "Da Nang",
      district: "Hoi An",
      address: "Cam Chau, Hoi An, Quang Nam"
    }),
    { city: "Quang Nam", district: "Hoi An" }
  );
  assert.deepEqual(
    inferCanonicalLocationFromHotel({
      name: "Villa Song Saigon Thảo Điền",
      city: "Ho Chi Minh",
      district: "Quan 1",
      address: "45 Nguyễn Văn Hưởng, Thảo Điền, TP. Thủ Đức, TP. Hồ Chí Minh"
    }),
    { city: "Ho Chi Minh", district: "Thu Duc" }
  );
  assert.deepEqual(
    inferCanonicalLocationFromHotel({
      name: "Six Senses Côn Đảo Resort",
      city: "Ba Ria - Vung Tau",
      district: "Vung Tau",
      address: "18 Tôn Đức Thắng, Côn Đảo, Bà Rịa - Vũng Tàu"
    }),
    { city: "Ba Ria - Vung Tau", district: "Con Dao" }
  );

  const email = buildRealisticHotelEmail("Furama Resort Đà Nẵng", 1);
  assert.equal(email, "reservation@furama-resort-da-nang.vn");
  assert.ok(!/bento/i.test(email));
});

test("AIService extracts realistic hotel_name (accented & unaccented) and shields hotel proper nouns from room-type collision", async (t) => {
  const service = new AIService();
  const internals = service as unknown as {
    getKnownCities(): Promise<string[]>;
    extractFiltersFromMessage(msg: string): Promise<Partial<SearchBookingInput>>;
    resetStaleLocationContext(prev: Partial<SearchBookingInput>, next: Partial<SearchBookingInput>): Partial<SearchBookingInput>;
  };
  t.mock.method(internals, "getKnownCities", async () => ["Ho Chi Minh", "Da Nang", "Ha Noi", "Kien Giang"]);

  // 1. "Villa Song Saigon Thảo Điền" must NOT force loai_phong = "Villa" when user didn't ask for Villa room tier
  const villaSongGeneral = await internals.extractFiltersFromMessage("Tìm phòng 2 người ở Villa Song Saigon Thảo Điền");
  assert.equal(villaSongGeneral.hotel_name, "Villa Song Saigon Thảo Điền");
  assert.equal(villaSongGeneral.hotel_city, "Ho Chi Minh");
  assert.equal(villaSongGeneral.so_khach, 2);
  assert.equal(villaSongGeneral.loai_phong, undefined);
  assert.equal(villaSongGeneral.loai_luu_tru, undefined);

  // 2. Explicit room tier ("Suite") alongside "Villa Song" extracts Suite, not Villa
  const villaSongSuite = await internals.extractFiltersFromMessage("Xem phòng Suite ở Villa Song Thảo Điền");
  assert.equal(villaSongSuite.hotel_name, "Villa Song Saigon Thảo Điền");
  assert.equal(villaSongSuite.loai_phong, "Suite");

  // 3. Unaccented hotel query ("Rex Hotel Sai Gon", "Furama Da Nang")
  const rexUnaccented = await internals.extractFiltersFromMessage("Cho xem phong tai Rex Hotel Sai Gon");
  assert.equal(rexUnaccented.hotel_name, "Rex Hotel Sài Gòn");
  assert.equal(rexUnaccented.hotel_city, "Ho Chi Minh");

  const furamaShorthand = await internals.extractFiltersFromMessage("Tìm phòng khách sạn Furama Đà Nẵng cho 4 người");
  assert.equal(furamaShorthand.hotel_name, "Furama Resort Đà Nẵng");
  assert.equal(furamaShorthand.hotel_city, "Da Nang");
  assert.equal(furamaShorthand.so_khach, 4);
  assert.equal(furamaShorthand.loai_luu_tru, undefined);

  // 4. Multi-turn switch to a new hotel in another city preserves hotel_name in resetStaleLocationContext
  const metropole = await internals.extractFiltersFromMessage("Đổi sang Sofitel Metropole");
  const switched = internals.resetStaleLocationContext(
    { hotel_city: "Ho Chi Minh", hotel_name: "Rex Hotel Sài Gòn", dia_diem: "Phố đi bộ Nguyễn Huệ", so_khach: 2 },
    metropole
  );
  assert.equal(switched.hotel_name, "Sofitel Legend Metropole Hà Nội");
  assert.equal(switched.hotel_city, "Ha Noi");
  assert.equal(switched.dia_diem, "");

  // 5. Generic city/type search never falsely triggers hotel_name
  assert.equal(matchRealisticHotelInText("Tìm phòng khách sạn ở Đà Nẵng 2 người view biển"), null);
  assert.equal(matchRealisticHotelInText("Tìm resort gần Bến Ninh Kiều Cần Thơ"), null);
  const genericSearch = await internals.extractFiltersFromMessage("Tìm phòng khách sạn ở Đà Nẵng 2 người");
  assert.equal(genericSearch.hotel_name, undefined);
  assert.equal(genericSearch.hotel_city, "Da Nang");
});

test("AIService separates Vũng Tàu mainland from Côn Đảo island and parses spoken ordinal / garbled STT room codes", async (t) => {
  const service = new AIService();
  const internals = service as unknown as {
    getKnownCities(): Promise<string[]>;
    extractFiltersFromMessage(msg: string): Promise<Partial<SearchBookingInput>>;
    resetStaleLocationContext(prev: Partial<SearchBookingInput>, next: Partial<SearchBookingInput>): Partial<SearchBookingInput>;
    extractRequestedRoomCode(msg: string): string | null;
  };
  t.mock.method(internals, "getKnownCities", async () => ["Ba Ria - Vung Tau", "Kien Giang"]);

  const vungTau = await internals.extractFiltersFromMessage("Tôi muốn tìm phòng ở Vũng Tàu đi");
  assert.equal(vungTau.hotel_city, "Ba Ria - Vung Tau");
  assert.equal(vungTau.hotel_district, "Vung Tau");

  const conDao = await internals.extractFiltersFromMessage("Tìm phòng nghỉ dưỡng ở Côn Đảo");
  assert.equal(conDao.hotel_city, "Ba Ria - Vung Tau");
  assert.equal(conDao.hotel_district, "Con Dao");

  const switchedToVt = internals.resetStaleLocationContext(
    { hotel_city: "Ho Chi Minh", dia_diem: "Phố đi bộ Nguyễn Huệ" },
    vungTau
  );
  assert.equal(switchedToVt.hotel_district, "Vung Tau");

  assert.equal(internals.extractRequestedRoomCode("chọn lựa chọn 1"), "__ORD_1__");
  assert.equal(internals.extractRequestedRoomCode("đổi sang lựa chọn 2"), "__ORD_2__");
  assert.equal(internals.extractRequestedRoomCode("chọn phương án 2"), "__ORD_1__");
  assert.equal(internals.extractRequestedRoomCode("cái số 2"), "__ORD_1__");
  assert.equal(internals.extractRequestedRoomCode("cái thứ hai"), "__ORD_1__");
  assert.equal(internals.extractRequestedRoomCode("phòng số 3"), "__ORD_2__");
  assert.equal(internals.extractRequestedRoomCode("cái đầu tiên"), "__ORD_0__");
  assert.equal(internals.extractRequestedRoomCode("ý vì là bơ với 106"), "106");
  assert.equal(internals.extractRequestedRoomCode("vì là 201"), "201");

  // Natural spoken questions never fall into "chưa rõ"
  assert.deepEqual(detectRequestedRoomFields("bao nhiêu tiền"), ["price"]);
  assert.deepEqual(detectRequestedRoomFields("giá sao"), ["price"]);
  assert.deepEqual(detectRequestedRoomFields("phòng rộng không"), ["area"]);
  assert.deepEqual(detectRequestedRoomFields("còn chỗ không"), ["status"]);
});
