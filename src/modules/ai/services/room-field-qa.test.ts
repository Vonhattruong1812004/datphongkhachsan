import test from "node:test";
import assert from "node:assert/strict";
import { buildRoomFieldAnswer, detectRequestedRoomFields, type RoomFieldData } from "./room-field-qa";
import { formatVietnameseHotelName } from "../../../shared/utils/vi-location";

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
  assert.equal(formatVietnameseHotelName("Bento Nghinh Phong & Hồ Tràm Pool Villas"), "Meliá Hồ Tràm & Nghinh Phong Villas");
  assert.equal(formatVietnameseHotelName("Bento Mỹ Khê Ocean Resort & Spa Đà Nẵng"), "Hyatt Regency Danang Resort & Spa");
  assert.ok(!/\bbento\b/i.test(formatVietnameseHotelName("Bento Bac Ninh Boutique Hotel")));
});
