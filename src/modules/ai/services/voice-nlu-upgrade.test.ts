import assert from "node:assert/strict";
import test from "node:test";
import dayjs from "dayjs";
import type { SearchBookingInput } from "../../booking/services/booking.service";
import { AIService } from "./ai.service";
import { parseVietnameseDateRange } from "./date-range";
import { matchHotelPolicyFaq } from "./hotel-policy-faq";
import { matchServiceRequests, type ServiceCatalogItem } from "./service-request";
import { splitSelfCorrectionSegments } from "./spoken-self-correction";
import { travelQuestion } from "./travel-question";
import { conversationalReply } from "./conversation";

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

test("extractFiltersFromMessage resolves mid-utterance Vietnamese self-corrections cleanly", async (t) => {
  const service = new AIService();
  const internals = service as unknown as Internals;
  t.mock.method(internals, "getKnownCities", async () => ["Da Nang", "Khanh Hoa", "Ba Ria - Vung Tau", "Lam Dong"]);

  const cityPivot = await internals.extractFiltersFromMessage(
    "Tìm phòng Đà Nẵng à nhầm Nha Trang cho 2 người"
  );
  assert.equal(cityPivot.hotel_city, "Khanh Hoa");
  assert.equal(cityPivot.so_khach, 2);

  const slotPreservePivot = await internals.extractFiltersFromMessage(
    "Tìm phòng Đà Nẵng cho 2 người từ 1 triệu đến 2 triệu à quên 4 người dưới 800 ngàn"
  );
  assert.equal(slotPreservePivot.hotel_city, "Da Nang");
  assert.equal(slotPreservePivot.so_khach, 4);
  assert.equal(slotPreservePivot.gia_den, 800_000);
  assert.equal(slotPreservePivot.gia_tu, undefined);

  const inlineNotXButY = await internals.extractFiltersFromMessage(
    "Tìm phòng không phải Đà Nẵng mà là Vũng Tàu cuối tuần này"
  );
  assert.equal(inlineNotXButY.hotel_city, "Ba Ria - Vung Tau");

  const trailingNotX = await internals.extractFiltersFromMessage(
    "Tìm phòng Đà Lạt chứ không phải Đà Nẵng cho 2 vợ chồng"
  );
  assert.equal(trailingNotX.hotel_city, "Lam Dong");
  assert.equal(trailingNotX.so_khach, 2);

  assert.equal(splitSelfCorrectionSegments("A à nhầm B thôi đổi sang C").length, 3);
});

test("extractFiltersFromMessage computes composite family/couple/solo guest counts and Southern budgets", async (t) => {
  const service = new AIService();
  const internals = service as unknown as Internals;
  t.mock.method(internals, "getKnownCities", async () => ["Da Nang", "Kien Giang"]);

  const adultsAndChild = await internals.extractFiltersFromMessage(
    "Tìm phòng Phú Quốc cho 2 người lớn 1 trẻ em dưới nửa triệu"
  );
  assert.equal(adultsAndChild.hotel_city, "Kien Giang");
  assert.equal(adultsAndChild.so_khach, 3);
  assert.equal(adultsAndChild.gia_den, 500_000);

  const coupleAndTwoKids = await internals.extractFiltersFromMessage(
    "Tìm phòng Đà Nẵng cho hai vợ chồng và hai bé từ 500 ngàn đến 1 triệu rưỡi"
  );
  assert.equal(coupleAndTwoKids.so_khach, 4);
  assert.equal(coupleAndTwoKids.gia_tu, 500_000);
  assert.equal(coupleAndTwoKids.gia_den, 1_500_000);

  const twoCouples = await internals.extractFiltersFromMessage("Đặt phòng cho hai cặp vợ chồng");
  assert.equal(twoCouples.so_khach, 4);

  const soloTrip = await internals.extractFiltersFromMessage("Tìm phòng công tác một mình dưới hai mươi lăm ngàn");
  assert.equal(soloTrip.so_khach, 1);
  assert.equal(soloTrip.gia_den, 25_000);
});

test("parseVietnameseDateRange and extractFiltersFromMessage support spoken Vietnamese dates and holidays", async (t) => {
  const ref = dayjs("2026-12-07");
  const chapRange = parseVietnameseDateRange("từ ngày mười lăm đến ngày mười tám tháng chạp", ref);
  assert.deepEqual(chapRange, { checkin: "2026-12-15", checkout: "2026-12-18" });

  const giengDate = parseVietnameseDateRange("ngày mùng năm tháng giêng ở ba đêm", ref);
  assert.deepEqual(giengDate, { checkin: "2027-01-05", checkout: "2027-01-08" });

  const service = new AIService();
  const internals = service as unknown as Internals;
  t.mock.method(internals, "getKnownCities", async () => ["Lam Dong"]);

  const noel = await internals.extractFiltersFromMessage("Tìm phòng Đà Lạt dịp Noel cho cặp đôi");
  assert.ok(noel.ngay_nhan?.endsWith("-12-24"));
  assert.ok(noel.ngay_tra?.endsWith("-12-26"));
  assert.equal(noel.so_khach, 2);
});

test("matchServiceRequests handles teen/tens spoken quantities and mid-sentence service self-corrections", () => {
  const catalog: ServiceCatalogItem[] = [
    { id: 1, tenDichVu: "Buffet ăn sáng", giaDichVu: 120000 },
    { id: 3, tenDichVu: "Đưa đón sân bay", giaDichVu: 250000 }
  ];

  const twelveBreakfasts = matchServiceRequests("Cho đoàn thêm mười hai suất ăn sáng", catalog);
  assert.equal(twelveBreakfasts.matches[0]?.quantity, 12);

  const corrected = matchServiceRequests(
    "Thêm 4 suất ăn sáng à nhầm 2 suất ăn sáng và một chuyến xe đón sân bay",
    catalog
  );
  const byId = new Map(corrected.matches.map((m) => [m.service_id, m.quantity]));
  assert.equal(byId.get(1), 2);
  assert.equal(byId.get(3), 1);
});

test("multi-angle adversarial guards: 3-day-2-night math, inverted dates, past years, descending budgets, and negated room types", async (t) => {
  const ref = dayjs("2026-12-07");

  // 1. "3 ngày 2 đêm" = 2 nights (not 3 nights!)
  const threeDaysTwoNights = parseVietnameseDateRange("từ ngày 15/12 ở 3 ngày 2 đêm", ref);
  assert.deepEqual(threeDaysTwoNights, { checkin: "2026-12-15", checkout: "2026-12-17" });

  // 2. Inverted same-month dates ("từ 20 đến 15 tháng 12", "20/12 đến 15/12") must NOT roll over to 360 nights!
  assert.equal(parseVietnameseDateRange("từ 20 đến 15 tháng 12", ref), null);
  assert.equal(parseVietnameseDateRange("từ 20/12 đến 15/12", ref), null);

  // 3. Year-end valid rollover ("28/12 đến 2/1" = 5 nights) still works cleanly
  assert.deepEqual(parseVietnameseDateRange("28/12 đến 2/1", ref), { checkin: "2026-12-28", checkout: "2027-01-02" });

  // 4. Explicit past year ("10/12/2024") is rejected cleanly instead of causing downstream 422 errors
  assert.equal(parseVietnameseDateRange("10/12/2024", ref), null);

  const service = new AIService();
  const internals = service as unknown as Internals;
  t.mock.method(internals, "getKnownCities", async () => ["Da Nang"]);

  // 5. Descending budget range ("tầm 2 triệu đến 1 triệu") normalizes min/max bounds
  const descBudget = await internals.extractFiltersFromMessage("Tìm phòng Đà Nẵng tầm 2 triệu đến 1 triệu");
  assert.equal(descBudget.gia_tu, 1_000_000);
  assert.equal(descBudget.gia_den, 2_000_000);

  // 6. Standalone negated room type ("đừng lấy villa", "không ở homestay") never sets negated filter
  const noVilla = await internals.extractFiltersFromMessage("Tìm phòng Đà Nẵng đừng lấy villa và không ở homestay");
  assert.equal(noVilla.loai_phong, undefined);
  assert.equal(noVilla.loai_luu_tru, undefined);
});

test("implicit social relationships, bare weekend, hotel policy FAQs, and seasonal weather questions", async (t) => {
  const service = new AIService();
  const internals = service as unknown as Internals;
  t.mock.method(internals, "getKnownCities", async () => ["Ho Chi Minh", "Da Nang", "Lam Dong"]);

  // 1. Implicit couple + bare "cuối tuần" ("Cuối tuần dẫn người yêu đi trốn ở đâu chill chill gần Sài Gòn nhỉ?")
  const coupleWeekend = await internals.extractFiltersFromMessage(
    "Cuối tuần dẫn người yêu đi trốn ở đâu chill chill gần Sài Gòn nhỉ?"
  );
  assert.equal(coupleWeekend.hotel_city, "Ho Chi Minh");
  assert.equal(coupleWeekend.so_khach, 2);
  assert.ok(coupleWeekend.ngay_nhan && coupleWeekend.ngay_tra);

  // 2. "dẫn bố mẹ" (speaker + 2 parents = 3) vs "cho bố mẹ" (= 2) vs "ông bà lớn tuổi" (= 4)
  const takeParents = await internals.extractFiltersFromMessage("Mình dẫn bố mẹ đi nghỉ Đà Lạt");
  assert.equal(takeParents.so_khach, 3);

  const forParents = await internals.extractFiltersFromMessage("Đặt phòng cho bố mẹ ở Đà Lạt");
  assert.equal(forParents.so_khach, 2);

  const cheapSort = await internals.extractFiltersFromMessage("Tìm chỗ ngủ qua đêm rẻ rẻ ở Đà Nẵng tối nay");
  assert.equal(cheapSort.sort_by, "price_asc");

  // 3. Policy FAQ detection (pets, VAT invoice, smoking, late arrival, booking for others, parking)
  assert.equal(matchHotelPolicyFaq("Cho mang chó mèo thú cưng vào phòng không shop?")?.topic, "pets");
  assert.equal(matchHotelPolicyFaq("Có xuất hóa đơn đỏ VAT cho công ty không?")?.topic, "vat_invoice");
  assert.equal(matchHotelPolicyFaq("Hút thuốc trong phòng có bị phạt không?")?.topic, "smoking");
  assert.equal(matchHotelPolicyFaq("Mình xuống sân bay lúc 11 giờ đêm thì còn nhận phòng được không?")?.topic, "late_checkin");
  assert.equal(matchHotelPolicyFaq("Đặt phòng hộ bố mẹ thì điền tên ai?")?.topic, "book_for_others");
  assert.equal(matchHotelPolicyFaq("Khách sạn có chỗ đậu xe ô tô 7 chỗ không?")?.topic, "parking");

  // Must NOT hijack explicit room searches
  assert.equal(matchHotelPolicyFaq("Tìm phòng có bãi đậu xe ở Đà Nẵng"), null);

  // 4. Weather / seasonal travel question routing
  assert.equal(travelQuestion("Đà Nẵng tháng này có mưa bão không bạn?"), "weather");
  assert.equal(travelQuestion("Tìm phòng Đà Nẵng mùa mưa giá rẻ"), null);

  // 5. Bare self-correction price preserves prior single bound ("dưới 2 triệu à quên 3 triệu" -> gia_den = 3_000_000)
  const upperInherited = await internals.extractFiltersFromMessage(
    "Đà Nẵng 3 ngày 2 đêm cho 2 người lớn 1 trẻ em dưới 2 triệu à quên 3 triệu"
  );
  assert.equal(upperInherited.gia_den, 3_000_000);
  assert.equal(upperInherited.gia_tu, undefined);

  const lowerInherited = await internals.extractFiltersFromMessage(
    "Tìm phòng Đà Nẵng trên 1 triệu à nhầm 2 triệu"
  );
  assert.equal(lowerInherited.gia_tu, 2_000_000);
  assert.equal(lowerInherited.gia_den, undefined);

  const explicitAroundResetsBound = await internals.extractFiltersFromMessage(
    "Tìm phòng Đà Nẵng dưới 2 triệu à quên tầm 3 triệu"
  );
  assert.equal(explicitAroundResetsBound.gia_den, undefined);
  assert.equal(explicitAroundResetsBound.gia_goi_y, 3_000_000);

  // 6. Noun-first & verb-first natural guest count edits ("chỉnh lại số người ở Lên Ba", "chỉnh lại số người ở thành 3")
  const upToThreeWords = await internals.extractFiltersFromMessage("chỉnh lại số người ở Lên Ba");
  assert.equal(upToThreeWords.so_khach, 3);

  const toThreeDigits = await internals.extractFiltersFromMessage("chỉnh lại số người ở thành 3");
  assert.equal(toThreeDigits.so_khach, 3);

  const downToTwo = await internals.extractFiltersFromMessage("sửa số khách xuống hai");
  assert.equal(downToTwo.so_khach, 2);

  const verbFirstFour = await internals.extractFiltersFromMessage("chỉnh lên 4 người");
  assert.equal(verbFirstFour.so_khach, 4);

  // 7. Generic service removal ("bỏ dịch vụ ra") vs specific service removal ("bỏ dịch vụ ăn sáng ra")
  const svcCatalog: ServiceCatalogItem[] = [
    { id: 1, tenDichVu: "Buffet ăn sáng", giaDichVu: 12000 },
    { id: 3, tenDichVu: "Đưa đón sân bay", giaDichVu: 18000 }
  ];
  const genericDrop = matchServiceRequests("bỏ dịch vụ ra", svcCatalog);
  assert.equal(genericDrop.clearAll, true);
  assert.equal(genericDrop.matches.length, 0);

  const specificDrop = matchServiceRequests("bỏ dịch vụ ăn sáng ra", svcCatalog);
  assert.equal(specificDrop.clearAll, false);
  assert.deepEqual(specificDrop.removedIds, [1]);
});

test("Assistant identifies strictly as Trợ lý đặt phòng and parses unitless labeled price range + duration inheritance", async () => {
  const greet = conversationalReply("Xin chào!");
  assert.ok(greet && greet.text.includes("Trợ lý đặt phòng"));
  assert.ok(!/Mình là Bento\b|Trợ lý Bento/i.test(greet!.text));

  const ident = conversationalReply("Bạn là ai?");
  assert.ok(ident && ident.text.includes("Trợ lý đặt phòng"));
  assert.ok(!/Mình là Bento\b|Trợ lý Bento/i.test(ident!.text));

  const ai = new AIService();
  (ai as unknown as Internals).getKnownCities = async () => ["Ba Ria - Vung Tau", "Da Nang"];
  (ai as unknown as { loadRelaxedRoomCards: (...args: unknown[]) => Promise<unknown[]> }).loadRelaxedRoomCards = async () => [];
  (ai as unknown as { logApiRequest: (...args: unknown[]) => Promise<void> }).logApiRequest = async () => {};
  ai.recommendRooms = async (filters) => ({
    filters: filters as SearchBookingInput,
    top_pick: null,
    alternatives: [],
    all_ranked: [],
    booking_decision: null,
    decision_profile: null
  } as unknown as Awaited<ReturnType<AIService["recommendRooms"]>>);

  const ci = dayjs().add(5, "day").format("YYYY-MM-DD");
  const co2 = dayjs().add(7, "day").format("YYYY-MM-DD");
  const co5 = dayjs().add(10, "day").format("YYYY-MM-DD");

  const res = await ai.buildConciergeResponse({
    message: "Tôi muốn đặt phòng ở Vũng Tàu giá tầm 20 đến 30 đi hai người đi 5 ngày",
    filters: { ngay_nhan: ci, ngay_tra: co2, so_khach: 4, gia_goi_y: 18000 }
  });

  assert.equal(res.extracted_filters.hotel_city, "Ba Ria - Vung Tau");
  assert.equal(res.extracted_filters.gia_tu, 20000);
  assert.equal(res.extracted_filters.gia_den, 30000);
  assert.equal(res.extracted_filters.so_khach, 2);
  assert.equal(res.extracted_filters.ngay_nhan, ci);
  assert.equal(res.extracted_filters.ngay_tra, co5);
});

test("Multi-turn slot filling: Turn-1 guest edit without destination, fresh duration, elliptical replies & clarification recovery", async () => {
  const ai = new AIService();
  (ai as unknown as Internals).getKnownCities = async () => ["Ba Ria - Vung Tau", "Da Nang"];
  (ai as unknown as { logApiRequest: (...args: unknown[]) => Promise<void> }).logApiRequest = async () => {};
  ai.recommendRooms = async (filters) => {
    const parsed = filters as SearchBookingInput;
    return {
      filters: parsed,
      top_pick: {
        id: 724,
        soPhong: "VTB202",
        loaiPhong: "Family",
        loaiLuuTruTen: "Khách sạn",
        khachSan: "Bento Vung Tau Beach Hotel",
        tinhThanh: parsed.hotel_city || "Ba Ria - Vung Tau",
        soKhachToiDa: Math.max(4, Number(parsed.so_khach || 2)),
        gia: 24000,
        recommendation: {
          score: 92,
          confidence: 94,
          label: "Phù hợp",
          summary: "Phù hợp đoàn khách",
          reasons: ["Đủ sức chứa cho nhóm khách"],
          decisionNotes: [],
          tradeoffs: [],
          badges: [],
          deal: null
        }
      },
      alternatives: [],
      total_candidates: 1,
      source: "Trợ lý đặt phòng",
      fallback_level: "strict",
      empty_state: null,
      booking_decision: null,
      decision_profile: {
        travelerIntent: "family",
        budgetBand: "mid",
        stayLengthBand: "medium",
        experienceTags: [],
        refinementIntent: null
      },
      profile_memory: { hasMemory: false, city: null, roomType: null }
    } as unknown as Awaited<ReturnType<AIService["recommendRooms"]>>;
  };

  // 1. Turn 1 with ZERO context: "chỉnh lại số người ở thành 3" must save so_khach=3 and ask for destination (never "chưa rõ")
  const turn1 = await ai.buildConciergeResponse({ message: "chỉnh lại số người ở thành 3" });
  assert.equal(turn1.intent, "conversation");
  assert.equal(turn1.extracted_filters.so_khach, 3);
  assert.ok(!/chưa rõ bạn muốn hỏi/i.test(turn1.answer.body));
  assert.match(turn1.answer.body, /3 khách/);

  // 2. Turn 2: user answers just destination "ở Vũng Tàu" -> inherits so_khach=3!
  const turn2 = await ai.buildConciergeResponse({
    message: "ở Vũng Tàu",
    filters: turn1.extracted_filters,
    dialogue_context: turn1.dialogue_context
  });
  assert.equal(turn2.intent, "booking");
  assert.equal(turn2.extracted_filters.hotel_city, "Ba Ria - Vung Tau");
  assert.equal(turn2.extracted_filters.so_khach, 3);

  // 3. Turn 3 after an interruption/clarification topic: "chỉnh lại thành 4" still updates guests cleanly
  const turn3 = await ai.buildConciergeResponse({
    message: "chỉnh lại thành 4",
    filters: turn2.extracted_filters,
    dialogue_context: { topic: "clarification", last_room_id: 724, excluded_room_ids: [] }
  });
  assert.equal(turn3.intent, "booking");
  assert.equal(turn3.extracted_filters.so_khach, 4);
  assert.equal(turn3.extracted_filters.hotel_city, "Ba Ria - Vung Tau");

  // 4. Fresh session with explicit duration ("đi 5 ngày") and no prior check-in date computes a 5-night stay
  const fresh5Days = await ai.buildConciergeResponse({
    message: "Tôi muốn đặt phòng ở Vũng Tàu giá tầm 20 đến 30 đi hai người đi 5 ngày"
  });
  assert.equal(fresh5Days.extracted_filters.so_khach, 2);
  assert.equal(fresh5Days.extracted_filters.gia_tu, 20000);
  assert.equal(fresh5Days.extracted_filters.gia_den, 30000);
  assert.equal(
    dayjs(fresh5Days.extracted_filters.ngay_tra).diff(dayjs(fresh5Days.extracted_filters.ngay_nhan), "day"),
    5
  );

  // 5. Elliptical bare guest answer ("3 nhé") when city exists without guest count
  const bareGuest = await ai.buildConciergeResponse({
    message: "3 nhé",
    filters: { hotel_city: "Da Nang" },
    dialogue_context: { topic: "booking", excluded_room_ids: [] }
  });
  assert.equal(bareGuest.intent, "booking");
  assert.equal(bareGuest.extracted_filters.hotel_city, "Da Nang");
  assert.equal(bareGuest.extracted_filters.so_khach, 3);

  // 6. Fast Vietnamese chat typos & shorthand follow-up ("ngà 17-18", "vt 2ng 17-18", "t7-cn", "chốt phòng này")
  const dateTypoFollowUp = await ai.buildConciergeResponse({
    message: "ngà 17-18",
    filters: { hotel_city: "Ba Ria - Vung Tau", so_khach: 2 },
    dialogue_context: { topic: "booking", last_room_id: 724, excluded_room_ids: [] }
  });
  assert.equal(dateTypoFollowUp.intent, "booking");
  assert.ok(dateTypoFollowUp.extracted_filters.ngay_nhan?.endsWith("-17"));
  assert.ok(dateTypoFollowUp.extracted_filters.ngay_tra?.endsWith("-18"));
  assert.match(dateTypoFollowUp.reply_intro || "", /Đã cập nhật lịch lưu trú/);

  const shorthandOneShot = await ai.buildConciergeResponse({
    message: "vt 2ng t7-cn"
  });
  assert.equal(shorthandOneShot.intent, "booking");
  assert.equal(shorthandOneShot.extracted_filters.hotel_city, "Ba Ria - Vung Tau");
  assert.equal(shorthandOneShot.extracted_filters.so_khach, 2);
  assert.equal(
    dayjs(shorthandOneShot.extracted_filters.ngay_tra).diff(dayjs(shorthandOneShot.extracted_filters.ngay_nhan), "day"),
    1
  );

  const directBookChat = await ai.buildConciergeResponse({
    message: "chốt phòng này",
    filters: dateTypoFollowUp.extracted_filters,
    dialogue_context: dateTypoFollowUp.dialogue_context
  });
  assert.equal(directBookChat.intent, "booking");
  assert.match(directBookChat.reply_intro || "", /Đã khóa sẵn lựa chọn phòng/);
  assert.match(directBookChat.answer.title, /^Sẵn sàng đặt/);
});
