import assert from "node:assert/strict";
import test from "node:test";
import type { SearchBookingInput } from "../../booking/services/booking.service";
import { AIService } from "./ai.service";
import { matchServiceRequests, type ServiceCatalogItem } from "./service-request";

type Internals = {
  getKnownCities(): Promise<string[]>;
  extractFiltersFromMessage(message: string): Promise<Partial<SearchBookingInput>>;
  applyConversationalRefinement(
    message: string,
    rawFilters: Partial<SearchBookingInput>,
    hasContext: boolean
  ): Partial<SearchBookingInput>;
  extractGroupBookingHint(
    message: string,
    filters?: Partial<SearchBookingInput> | null
  ): { requested_rooms: number; href: string } | null;
};

test("extractFiltersFromMessage understands colloquial Vietnamese shorthand budgets and bounds", async (t) => {
  const service = new AIService();
  const internals = service as unknown as Internals;
  t.mock.method(internals, "getKnownCities", async () => ["Da Nang", "Lam Dong"]);

  const under15 = await internals.extractFiltersFromMessage("Tìm phòng Đà Nẵng dưới 1tr5 quay đầu");
  assert.equal(under15.gia_goi_y, 1_500_000);
  assert.equal(under15.gia_den, 1_500_000);

  const spoken28 = await internals.extractFiltersFromMessage("Phòng Đà Lạt khoảng hai triệu tám");
  assert.equal(spoken28.gia_goi_y, 2_800_000);

  const slangCuRuoi = await internals.extractFiltersFromMessage("Tìm rì sọt tối đa 1 củ rưỡi");
  assert.equal(slangCuRuoi.loai_luu_tru, "RESORT");
  assert.equal(slangCuRuoi.gia_goi_y, 1_500_000);
  assert.equal(slangCuRuoi.gia_den, 1_500_000);

  const slangCanh = await internals.extractFiltersFromMessage("Tìm hô mây tầm 800 cành");
  assert.equal(slangCanh.loai_luu_tru, "HOMESTAY");
  assert.equal(slangCanh.gia_goi_y, 800_000);

  const minBound = await internals.extractFiltersFromMessage("Tìm biệt thự trên 2 triệu");
  assert.equal(minBound.loai_phong, "Villa");
  assert.equal(minBound.gia_tu, 2_000_000);
});

test("extractFiltersFromMessage recognizes extended DB room types, Queen bed, and explicit views", async (t) => {
  const service = new AIService();
  const internals = service as unknown as Internals;
  t.mock.method(internals, "getKnownCities", async () => ["Da Nang", "Lam Dong"]);

  const poolVilla = await internals.extractFiltersFromMessage("Tìm biệt thự view hồ bơi giường queen");
  assert.equal(poolVilla.loai_phong, "Villa");
  assert.equal(poolVilla.view_phong, "Hồ bơi");
  assert.equal(poolVilla.loai_giuong, "Queen");

  const pineStudio = await internals.extractFiltersFromMessage("Phòng studio hướng rừng thông ở Đà Lạt");
  assert.equal(pineStudio.loai_phong, "Studio");
  assert.equal(pineStudio.view_phong, "Rừng thông");

  const sttHomophones = await internals.extractFiltersFromMessage("Tìm phòng đờ lắc hoặc pen hau view hoàng hôn");
  assert.equal(sttHomophones.loai_phong, "Penthouse");
  assert.equal(sttHomophones.view_phong, "Hoàng hôn");
});

test("applyConversationalRefinement adjusts nights and guests using spoken Vietnamese number words", () => {
  const service = new AIService();
  const internals = service as unknown as Internals;

  const base: Partial<SearchBookingInput> = {
    hotel_city: "Da Nang",
    so_khach: 2,
    ngay_nhan: "2027-01-10",
    ngay_tra: "2027-01-12"
  };

  const addedNights = internals.applyConversationalRefinement("thêm hai đêm và thêm một người", base, true);
  assert.equal(addedNights.ngay_tra, "2027-01-14");
  assert.equal(addedNights.so_khach, 3);

  const reduced = internals.applyConversationalRefinement("bớt một đêm, đổi sang bốn người", addedNights, true);
  assert.equal(reduced.ngay_tra, "2027-01-13");
  assert.equal(reduced.so_khach, 4);
});

test("extractGroupBookingHint detects multi-room and large group requests", () => {
  const service = new AIService();
  const internals = service as unknown as Internals;

  const threeRooms = internals.extractGroupBookingHint("Đặt ba phòng ở Đà Nẵng cho đoàn", {
    hotel_city: "Da Nang",
    so_khach: 8,
    ngay_nhan: "2027-02-10",
    ngay_tra: "2027-02-12"
  });
  assert.ok(threeRooms);
  assert.equal(threeRooms.requested_rooms, 3);
  assert.match(threeRooms.href, /^\/booking\/multi\?/);
  assert.match(threeRooms.href, /hotel_city=Da\+Nang/);

  const singleRoom = internals.extractGroupBookingHint("Tìm phòng Đà Nẵng 2 người", {
    hotel_city: "Da Nang",
    so_khach: 2
  });
  assert.equal(singleRoom, null);
});

test("matchServiceRequests understands STT phonetic service names and compound orders", () => {
  const catalog: ServiceCatalogItem[] = [
    { id: 1, tenDichVu: "Buffet ăn sáng", giaDichVu: 120000 },
    { id: 2, tenDichVu: "Massage thư giãn", giaDichVu: 350000 },
    { id: 3, tenDichVu: "Đưa đón sân bay", giaDichVu: 250000 },
    { id: 4, tenDichVu: "Trang trí phòng kỷ niệm", giaDichVu: 300000 }
  ];

  const matched = matchServiceRequests("Cho mình thêm 3 suất búp phê, 2 lần mát sa và trang trí sinh nhật", catalog);
  const byId = new Map(matched.matches.map((m) => [m.service_id, m.quantity]));
  assert.equal(byId.get(1), 3);
  assert.equal(byId.get(2), 2);
  assert.equal(byId.get(4), 1);
});
