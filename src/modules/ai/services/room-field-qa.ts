import dayjs from "dayjs";
import {
  formatVietnameseAddress,
  formatVietnameseBedType,
  formatVietnameseHotelName,
  formatVietnameseLocation,
  formatVietnameseRoomType,
  formatVietnameseStayType,
  formatVietnameseViewType
} from "../../../shared/utils/vi-location";
import { formatMoney } from "../../../shared/utils/format";
import type { SearchBookingInput } from "../../booking/services/booking.service";
import { expandVietnameseChatShorthand } from "./chat-shorthand";

export type RoomFieldKey =
  | "address"
  | "hotel_name"
  | "stay_type"
  | "room_code"
  | "room_type"
  | "area"
  | "floor_position"
  | "bed"
  | "view"
  | "capacity"
  | "price"
  | "promotion"
  | "total_deposit"
  | "distance"
  | "amenities"
  | "status"
  | "checkin_checkout"
  | "contact";

export interface RoomFieldData {
  id: number;
  soPhong?: string | null;
  loaiPhong?: string | null;
  dienTich?: number | string | null;
  vitri?: string | null;
  loaiGiuong?: string | null;
  viewPhong?: string | null;
  gia?: number | string | null;
  soKhachToiDa?: number | string | null;
  trangThai?: string | null;
  trangThaiRealtime?: string | null;
  tinhTrangPhong?: string | null;
  ghiChu?: string | null;
  khachSan?: string | null;
  loaiLuuTruTen?: string | null;
  quanHuyen?: string | null;
  tinhThanh?: string | null;
  diaChi?: string | null;
  hotelLatitude?: number | string | null;
  hotelLongitude?: number | string | null;
  nearbyPlaceName?: string | null;
  nearbyDistanceLabel?: string | null;
  nearbyTravelTimeLabel?: string | null;
  userDistanceLabel?: string | null;
  deal?: {
    hasPromotion: boolean;
    label: string | null;
    savingLabel: string | null;
    finalTotal: number;
    finalTotalFormatted: string;
  } | null;
}

function foldVi(input: string): string {
  return String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9/\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Detects granular attribute questions about the active/recommended room or hotel
 * without intercepting search, filter, or refinement commands.
 */
export function detectRequestedRoomFields(message: string): RoomFieldKey[] {
  const raw = expandVietnameseChatShorthand(String(message || "").trim());
  if (!raw) return [];
  const norm = foldVi(raw);
  if (!norm) return [];

  // 1. Never hijack search, booking, or filter modification imperatives
  // Avoid bare 1-word ASCII prefixes like `bo`, `chinh`, `dat`, `doi` that collide with Vietnamese nouns (`bờ biển`, `chính sách`, `đắt không`).
  const isSearchOrModificationCommand =
    /\b(tim phong|tim khach san|tim resort|tim villa|tim homestay|tim cho nghi|goi y phong|dat phong|book phong|dat ngay|chot phong|chon phong|doi phong|doi khach san|doi dia diem|doi sang|doi thanh|chuyen sang|chinh lai|sua lai|loc phong|loc theo|chi hien|chi xem|them dich vu|bo dich vu|xoa dich vu|them\s+\d+|bot\s+\d+|re hon|thap hon|mem hon|tiet kiem hon|cao cap hon|xin hon|dat hon|rong hon|gan hon|phong khac|noi khac|diem den khac|bat dau lai)\b/.test(
      norm
    ) ||
    /^(tìm|đặt|chọn|lấy|đổi|chỉnh|sửa|lọc|thêm|bỏ|xóa)\b/iu.test(raw) ||
    /^(?:tim\s+(?:phong|khach san|resort|villa|homestay|cho nghi|giup|cho|o|tai|gan)|dat\s+(?:phong|ngay|luon|cho|coc|giup|them)|chon\s+(?:phong|phuong an|dich vu|ngay|loai|giuong|uu dai)|lay\s+(?:phong|phuong an|ma|dich vu)|doi\s+(?:phong|khach san|dia diem|sang|thanh|ngay|lich|so|ten|email|cccd|giuong|view)|chinh\s+(?:lai|so|ngay|ten|thong tin|gia)|sua\s+(?:lai|thong tin|so|ten|ngay|email|cccd|don)|loc\s+(?:phong|theo|gia|view|giuong|loai)|them\s+(?:dich vu|\d+|dem|ngay|nguoi|khach|phong|giuong)|bo\s+(?:dich vu|chon|ma|uu dai|khuyen mai)|xoa\s+(?:o|dich vu|thong tin|ho ten|ten|so|sdt|cccd|email|lich su))\b/.test(
      norm
    );

  if (isSearchOrModificationCommand) return [];

  // 2. Never hijack new trip criteria sentences with explicit dates, budgets to filter, or destination searches
  if (
    /\b(tu ngay|den ngay|cuoi tuan|ngay mai|ngay kia|di\s+\d+\s*(?:ngay|dem|nguoi|khach)|cho\s+\d+\s*(?:nguoi|khach)|gia\s*(?:tam|khoang|tu|duoi|tren)\s*\d+)\b/.test(
      norm
    )
  ) {
    return [];
  }

  // Must carry an interrogative cue, a polite spoken info-request cue ("cho tôi địa chỉ", "cho xem diện tích"), OR be a direct field lookup
  const hasQuestionCue =
    raw.includes("?") ||
    /\b(o dau|cho nao|duong nao|so may|bao nhieu|may|la gi|ten gi|gi|nao|sao|the nao|nhu the nao|khong|ko|chua|bao xa|bao lau)\b/.test(norm) ||
    /\b(cho\s+(?:toi|minh|em|anh|chi|xin|xem|biet)|xin\s+(?:dia chi|so|thong tin|gia|dien tich)|xem\s+(?:dia chi|dien tich|thong tin|loai giuong|suc chua|view|tien nghi|gia phong)|doc\s+(?:lai\s+)?(?:dia chi|gia|thong tin|tien nghi|so)|bao\s+(?:gia|dia chi)|hoi\s+(?:dia chi|gia|dien tich|ve phong|ve khach san)|khong\s+biet|chua\s+(?:biet|co|thay)|dau\s+co\s+cho)\b/.test(
      norm
    );
  const isShortFieldLookup =
    norm.split(" ").length <= 8 &&
    /^(?:cho\s+(?:toi|minh|em|xin|xem|biet)\s+|xin\s+|xem\s+|doc\s+|hoi\s+)?(dia chi|vi tri|ten khach san|loai cho nghi|loai hinh luu tru|so phong|ma phong|hang phong|loai phong|dien tich|tang may|vi tri phong|loai giuong|kieu giuong|huong nhin|view phong|suc chua|so nguoi toi da|gia phong|don gia|tien nghi|tinh trang phong|gio nhan phong|gio tra phong|so tong dai|hotline)(\s+(?:phong|phong nay|khach san|khach san nay|cho nghi|cua phong|cua khach san|di|nhe|nha|voi|vay|the))*$/.test(
      norm
    );

  if (!hasQuestionCue && !isShortFieldLookup) return [];

  const fields: RoomFieldKey[] = [];
  const push = (k: RoomFieldKey) => {
    if (!fields.includes(k)) fields.push(k);
  };

  // Address / Exact street location
  if (
    /\b(dia chi|so nha|duong nao|pho nao|phuong nao|quan nao|toa lac|nam o dau|o duong nao)\b/.test(norm) ||
    /\b(khach san|resort|homestay|villa|cho nghi|phong)(?:\s+nay)?\s+(?:nam\s+)?o\s+(?:dau|cho nao|khu nao)\b/.test(norm) ||
    /^(?:dia chi\s+)?o\s+dau(?:\s+vay|\s+the|\s+a|\s+nhi)?$/.test(norm)
  ) {
    push("address");
  }

  // Hotel / Property Name (also include street address when user asks which hotel this room belongs to!)
  if (
    /\b(ten khach san|khach san ten gi|ten resort|ten homestay|ten cho nghi|ten co so|thuoc khach san nao|nam o cai khach san nao|nam o khach san nao|o cai khach san nao|o khach san nao|cua khach san nao|khach san nao)\b/.test(
      norm
    )
  ) {
    push("hotel_name");
    if (/\b(thuoc khach san nao|nam o (?:cai )?khach san nao|o (?:cai )?khach san nao|cua khach san nao)\b/.test(norm)) {
      push("address");
    }
  }

  // Accommodation / Stay Type
  if (/\b(loai cho nghi|loai hinh luu tru|kieu cho nghi|la khach san hay|la resort hay|la homestay hay)\b/.test(norm)) {
    push("stay_type");
  }

  // Room Number / Code
  if (/\b(so phong|ma phong|phong so may|ma so phong)\b/.test(norm)) {
    push("room_code");
  }

  // Room Tier / Category
  if (/\b(hang phong|loai phong|phong hang gi|phong loai gi|hang gi)\b/.test(norm)) {
    push("room_type");
  }

  // Area (m²)
  if (/\b(dien tich|bao nhieu met vuong|met vuong|m2|rong bao nhieu|rong khong|co rong khong|phong to khong|phong nho khong)\b/.test(norm)) {
    push("area");
  }

  // Floor / Wing position
  if (/\b(tang may|o tang nao|khu nao|day nao|vi tri phong)\b/.test(norm)) {
    push("floor_position");
  }

  // Bed Type
  if (/\b(loai giuong|kieu giuong|giuong gi|may giuong|ngu may giuong|giuong the nao|giuong sao|giuong don hay|giuong doi hay|kich thuoc giuong)\b/.test(norm)) {
    push("bed");
  }

  // View
  if (/\b(huong nhin|tam nhin|view gi|view nao|view sao|view the nao|view huong nao|nhin ra dau|co view bien khong|co huong bien khong|huong gi)\b/.test(norm)) {
    push("view");
  }

  // Max Guest Capacity
  if (/\b(toi da may nguoi|toi da bao nhieu|o duoc may nguoi|may nguoi o duoc|o may nguoi|o duoc bao nhieu|suc chua|chua duoc may nguoi|du cho may nguoi|so nguoi toi da)\b/.test(norm)) {
    push("capacity");
  }

  // Nightly Room Price
  if (
    /\b(gia phong|don gia|gia bao nhieu|gia sao|gia the nao|gia ca sao|bao nhieu tien|may tien|bao nhieu mot dem|bao nhieu tien mot dem|mot dem bao nhieu|1 dem bao nhieu|gia niem yet|dat khong|mac khong)\b/.test(norm) &&
    !/\b(gia tour|gia dich vu)\b/.test(norm)
  ) {
    push("price");
  }

  // Promotion / Discount on this room
  if (/\b(duoc giam bao nhieu|giam bao nhieu|gia sau giam|sau uu dai|co uu dai khong|co khuyen mai khong|ap ma gi)\b/.test(norm)) {
    push("promotion");
  }

  // Total Stay Cost & 50% Deposit
  if (/\b(tong tien|tong cong bao nhieu|het bao nhieu|thanh tien|coc bao nhieu|dat coc bao nhieu|tien coc|tra truoc bao nhieu)\b/.test(norm)) {
    push("total_deposit");
  }

  // Distance / Nearby Landmark
  if (/\b(cach bao xa|bao xa|bao nhieu km|bao nhieu cay so|bao nhieu met|di mat bao lau|gan diem nao|gan bien bao xa|cach bien bao xa|khoang cach)\b/.test(norm)) {
    push("distance");
  }

  // Specific Amenities (Wi-Fi, Pool, AC, TV, Parking, Elevator, Bathroom...)
  if (
    /\b(tien nghi|trang bi gi|co nhung gi trong phong|trong phong co gi|phong nay co gi|co wifi|co mang|co dieu hoa|co may lanh|co tivi|co tv|co nuoc nong|co bon tam|co ho boi|co be boi|co bai dau xe|dau xe o to|cho dau xe|gui xe|co thang may|co ban cong|co tu lanh|co an sang khong|bao an sang khong|co may say)\b/.test(
      norm
    )
  ) {
    push("amenities");
  }

  // Availability / Room Condition
  if (/\b(con trong khong|con phong khong|con cho khong|tinh trang phong|san sang chua|dat duoc luon khong|dat duoc khong)\b/.test(norm)) {
    push("status");
  }

  // Check-in / Check-out Hours
  if (/\b(gio nhan phong|nhan phong may gio|check in may gio|gio tra phong|tra phong may gio|check out may gio)\b/.test(norm)) {
    push("checkin_checkout");
  }

  // Hotline / Support Contact
  if (/\b(so tong dai|hotline|so dien thoai ho tro|so dien thoai khach san|so dien thoai le tan|so zalo|email ho tro|lien he khach san)\b/.test(norm)) {
    push("contact");
  }

  return fields;
}

function describeSpecificAmenityCheck(message: string, noteText: string, stayTypeRaw: string): string {
  const normQ = foldVi(message);
  const normNote = foldVi(noteText);
  const isResortOrVilla = /resort|villa|biet thu|khu nghi duong/.test(foldVi(stayTypeRaw));
  const checks: string[] = [];

  if (/\b(wifi|mang)\b/.test(normQ)) checks.push("có Wi-Fi tốc độ cao miễn phí trong phòng");
  if (/\b(dieu hoa|may lanh)\b/.test(normQ)) checks.push("có điều hòa 2 chiều êm ái");
  if (/\b(tivi|tv)\b/.test(normQ)) checks.push("có Smart TV màn hình phẳng");
  if (/\b(nuoc nong|phong tam|bon tam)\b/.test(normQ)) checks.push("có phòng tắm riêng vòi sen nước nóng 24/7");
  if (/\b(ho boi|be boi)\b/.test(normQ)) {
    checks.push(
      /\b(ho boi|be boi|pool)\b/.test(normNote) || isResortOrVilla
        ? "khu lưu trú có hồ bơi phục vụ khách nghỉ dưỡng"
        : "phòng tiêu chuẩn tập trung tiện nghi lưu trú trong phòng (bạn có thể lọc thêm hướng nhìn Hồ bơi hoặc loại hình Resort/Villa nếu cần hồ bơi riêng)"
    );
  }
  if (/\b(bai dau xe|dau xe|gui xe|o to)\b/.test(normQ)) checks.push("có khu vực gửi xe máy và hỗ trợ bãi đỗ ô tô tại khuôn viên/lễ tân");
  if (/\b(thang may)\b/.test(normQ)) checks.push("tòa nhà khách sạn hỗ trợ lối đi thuận tiện và lễ tân trực 24/7");
  if (/\b(ban cong)\b/.test(normQ)) {
    checks.push(/\bban cong\b/.test(normNote) ? "phòng có ban công thoáng sáng" : "phòng có cửa sổ lớn đón sáng tự nhiên");
  }

  if (checks.length > 0) {
    return `Phòng này ${checks.join(", ")}.`;
  }
  return "Tiện nghi tiêu chuẩn trong phòng gồm: điều hòa 2 chiều, Wi-Fi tốc độ cao miễn phí, Smart TV, phòng tắm riêng nước nóng 24/7, trà/cà phê và chăn ga cotton sạch sẽ.";
}

export function buildRoomFieldAnswer(
  room: RoomFieldData | null,
  requestedFields: RoomFieldKey[],
  rawQuestion: string,
  filters?: Partial<SearchBookingInput> | null
): {
  title: string;
  body: string;
  bullets: string[];
  directionsUrl: string;
} {
  // Global fields that work even when no specific room is selected yet
  if (!room) {
    const globalLines: string[] = [];
    if (requestedFields.includes("checkin_checkout")) {
      globalLines.push("Giờ nhận phòng tiêu chuẩn từ 14:00 và trả phòng trước 12:00 trưa (lễ tân trực 24/7).");
    }
    if (requestedFields.includes("contact")) {
      globalLines.push("Tổng đài hỗ trợ 24/7: 1900 1234 567 · Zalo trực tiếp: 0333 204 860 · Email: reservation@bentobooking.vn.");
    }
    if (globalLines.length > 0) {
      return {
        title: "Thông tin hỗ trợ lưu trú",
        body: globalLines.join(" "),
        bullets: [],
        directionsUrl: ""
      };
    }
    return {
      title: "Bạn muốn xem thông tin của phòng nào?",
      body: "Hiện bạn chưa chọn phòng hay khách sạn cụ thể. Bạn hãy nói tỉnh/thành hoặc điểm đến muốn ở (ví dụ Đà Nẵng, Vũng Tàu, Phú Quốc) để mình gợi ý phòng và báo chính xác từng thông tin cho bạn nhé!",
      bullets: [],
      directionsUrl: ""
    };
  }

  const hotelName = formatVietnameseHotelName(room.khachSan || "Khách sạn");
  const cityVi = formatVietnameseLocation(room.tinhThanh || "");
  const districtVi = formatVietnameseLocation(room.quanHuyen || "");
  const rawAddress = formatVietnameseAddress(room.diaChi || "", room.tinhThanh || "");
  const fullAddress = rawAddress || [districtVi, cityVi].filter(Boolean).join(", ") || "Đang cập nhật địa chỉ chi tiết";
  const stayTypeVi = formatVietnameseStayType(room.loaiLuuTruTen || "Hotel");
  const roomTypeVi = formatVietnameseRoomType(room.loaiPhong || "Phòng", true);
  const roomCode = String(room.soPhong || "").trim();
  const roomLabel = `${roomTypeVi || room.loaiPhong || "Phòng"}${roomCode ? ` (mã ${roomCode})` : ""}`;
  const bedVi = formatVietnameseBedType(room.loaiGiuong || "", true) || "Giường tiêu chuẩn";
  const viewVi = formatVietnameseViewType(room.viewPhong || "", true) || "Thoáng mát";
  const areaNum = Number(room.dienTich || 0);
  const maxGuests = Number(room.soKhachToiDa || 2);
  const nightlyPrice = Number(room.gia || 0);
  const priceText = nightlyPrice > 0 ? formatMoney(nightlyPrice) : "Theo bảng giá niêm yết";

  const lat = Number(room.hotelLatitude || 0);
  const lng = Number(room.hotelLongitude || 0);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) > 0.01 && Math.abs(lng) > 0.01;
  const directionsUrl = hasCoords
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lng}`)}`
    : "";

  const stayNights =
    filters?.ngay_nhan && filters?.ngay_tra
      ? Math.max(1, dayjs(filters.ngay_tra).diff(dayjs(filters.ngay_nhan), "day"))
      : 1;

  const fieldEntries: Array<{ key: RoomFieldKey; label: string; sentence: string; bullet: string }> = [];

  for (const key of requestedFields) {
    switch (key) {
      case "address": {
        const distTail = room.nearbyPlaceName && room.nearbyDistanceLabel
          ? ` (gần ${room.nearbyPlaceName} khoảng ${room.nearbyDistanceLabel}${room.nearbyTravelTimeLabel ? `, tầm ${room.nearbyTravelTimeLabel} di chuyển` : ""})`
          : "";
        fieldEntries.push({
          key,
          label: "Địa chỉ chỗ nghỉ",
          sentence: `Địa chỉ của ${hotelName} là: ${fullAddress}${distTail}.`,
          bullet: `Địa chỉ: ${fullAddress}${distTail}`
        });
        break;
      }
      case "hotel_name": {
        fieldEntries.push({
          key,
          label: "Tên cơ sở lưu trú",
          sentence: `Phòng này thuộc ${hotelName} (${stayTypeVi})${cityVi ? ` tại ${cityVi}` : ""}.`,
          bullet: `Cơ sở lưu trú: ${hotelName} (${stayTypeVi})`
        });
        break;
      }
      case "stay_type": {
        fieldEntries.push({
          key,
          label: "Loại hình lưu trú",
          sentence: `${hotelName} thuộc loại hình ${stayTypeVi}.`,
          bullet: `Loại chỗ nghỉ: ${stayTypeVi}`
        });
        break;
      }
      case "room_code": {
        fieldEntries.push({
          key,
          label: "Mã số phòng",
          sentence: `Mã phòng đang chọn là ${roomCode || `#${room.id}`} (${roomTypeVi}) tại ${hotelName}.`,
          bullet: `Mã phòng: ${roomCode || `#${room.id}`} · ${roomTypeVi}`
        });
        break;
      }
      case "room_type": {
        fieldEntries.push({
          key,
          label: "Hạng phòng",
          sentence: `Đây là hạng ${roomTypeVi}${roomCode ? `, mã phòng ${roomCode}` : ""} tại ${hotelName}.`,
          bullet: `Hạng phòng: ${roomTypeVi}${roomCode ? ` (P.${roomCode})` : ""}`
        });
        break;
      }
      case "area": {
        const areaStr = areaNum > 0 ? `${areaNum.toLocaleString("vi-VN")} m²` : "không gian rộng rãi tiêu chuẩn";
        fieldEntries.push({
          key,
          label: "Diện tích phòng",
          sentence: `${roomLabel} có diện tích ${areaStr}.`,
          bullet: `Diện tích: ${areaStr}`
        });
        break;
      }
      case "floor_position": {
        const posRaw = String(room.vitri || "").trim();
        const posClean = posRaw && posRaw !== room.diaChi ? posRaw : `khu lưu trú chính của ${hotelName} (${fullAddress})`;
        fieldEntries.push({
          key,
          label: "Vị trí phòng",
          sentence: `Vị trí của ${roomLabel}: ${posClean}.`,
          bullet: `Vị trí: ${posClean}`
        });
        break;
      }
      case "bed": {
        fieldEntries.push({
          key,
          label: "Kiểu giường",
          sentence: `${roomLabel} được trang bị ${bedVi}.`,
          bullet: `Kiểu giường: ${bedVi}`
        });
        break;
      }
      case "view": {
        fieldEntries.push({
          key,
          label: "Hướng nhìn từ phòng",
          sentence: `${roomLabel} có tầm nhìn ${viewVi.toLowerCase()}.`,
          bullet: `Hướng nhìn: ${viewVi}`
        });
        break;
      }
      case "capacity": {
        fieldEntries.push({
          key,
          label: "Sức chứa tối đa",
          sentence: `${roomLabel} ở được tối đa ${maxGuests} khách.`,
          bullet: `Sức chứa: Tối đa ${maxGuests} người`
        });
        break;
      }
      case "price": {
        const promoTail = room.deal?.hasPromotion
          ? `, áp ưu đãi ${room.deal.label} giảm ${room.deal.savingLabel} còn khoảng ${room.deal.finalTotalFormatted} một đêm`
          : "";
        fieldEntries.push({
          key,
          label: "Giá phòng mỗi đêm",
          sentence: `Giá niêm yết của ${roomLabel} là ${priceText} một đêm${promoTail}.`,
          bullet: `Đơn giá: ${priceText} / đêm${room.deal?.hasPromotion ? ` (sau ưu đãi: ${room.deal.finalTotalFormatted})` : ""}`
        });
        break;
      }
      case "promotion": {
        const promoSentence = room.deal?.hasPromotion
          ? `Phòng đang áp dụng được chương trình ${room.deal.label}, giúp giảm ${room.deal.savingLabel} (còn khoảng ${room.deal.finalTotalFormatted}).`
          : "Hệ thống sẽ tự động đối chiếu và trừ trực tiếp mã khuyến mãi tốt nhất đủ điều kiện ngay ở bước đặt phòng.";
        fieldEntries.push({
          key,
          label: "Ưu đãi áp dụng",
          sentence: promoSentence,
          bullet: room.deal?.hasPromotion ? `Ưu đãi: ${room.deal.label} (-${room.deal.savingLabel})` : "Ưu đãi: Tự động áp mã tốt nhất khi đặt"
        });
        break;
      }
      case "total_deposit": {
        const gross = nightlyPrice * stayNights;
        const netTotal = room.deal?.hasPromotion && stayNights === 1 ? room.deal.finalTotal : gross;
        const deposit50 = Math.ceil(netTotal * 0.5);
        fieldEntries.push({
          key,
          label: "Tổng tiền & Tiền đặt cọc",
          sentence: `Tạm tính cho ${stayNights} đêm tại ${roomLabel} là ${formatMoney(netTotal)}, số tiền cần đặt cọc trước 50% qua VietQR là ${formatMoney(deposit50)} (50% còn lại thanh toán khi trả phòng).`,
          bullet: `Tạm tính ${stayNights} đêm: ${formatMoney(netTotal)} · Cọc 50%: ${formatMoney(deposit50)}`
        });
        break;
      }
      case "distance": {
        const distInfo = room.userDistanceLabel
          ? `cách vị trí hiện tại của bạn khoảng ${room.userDistanceLabel}`
          : room.nearbyPlaceName && room.nearbyDistanceLabel
            ? `cách ${room.nearbyPlaceName} khoảng ${room.nearbyDistanceLabel}${room.nearbyTravelTimeLabel ? ` (khoảng ${room.nearbyTravelTimeLabel} di chuyển)` : ""}`
            : `nằm tại khu vực ${fullAddress}`;
        fieldEntries.push({
          key,
          label: "Khoảng cách & Vị trí",
          sentence: `${hotelName} ${distInfo}.`,
          bullet: `Khoảng cách: ${distInfo}`
        });
        break;
      }
      case "amenities": {
        const amenSentence = describeSpecificAmenityCheck(rawQuestion, String(room.ghiChu || ""), String(room.loaiLuuTruTen || ""));
        fieldEntries.push({
          key,
          label: "Tiện nghi phòng",
          sentence: amenSentence,
          bullet: amenSentence
        });
        break;
      }
      case "status": {
        const canBookNow =
          ["Trong", "Booked", ""].includes(String(room.trangThai || "Trong")) &&
          !["Stayed", "Cleaning", "Maintenance"].includes(String(room.trangThaiRealtime || ""));
        const statusSentence = canBookNow
          ? `${roomLabel} tại ${hotelName} hiện đang còn trống, tình trạng phòng tốt và sẵn sàng giữ chỗ ngay.`
          : `${roomLabel} hiện đang tạm bận hoặc bảo trì, bạn có thể nói Đổi phòng khác để mình chọn phòng trống tương đương nhé.`;
        fieldEntries.push({
          key,
          label: "Tình trạng phòng",
          sentence: statusSentence,
          bullet: `Tình trạng: ${canBookNow ? "Còn trống · Sẵn sàng đặt ngay" : "Đang bận / bảo trì"}`
        });
        break;
      }
      case "checkin_checkout": {
        fieldEntries.push({
          key,
          label: "Giờ nhận & trả phòng",
          sentence: "Giờ nhận phòng tiêu chuẩn từ 14:00 chiều và trả phòng trước 12:00 trưa (quầy lễ tân hỗ trợ 24/7).",
          bullet: "Nhận phòng: Từ 14:00 · Trả phòng: Trước 12:00"
        });
        break;
      }
      case "contact": {
        fieldEntries.push({
          key,
          label: "Thông tin liên hệ hỗ trợ",
          sentence: "Bạn có thể liên hệ Tổng đài 24/7 số 1900 1234 567, Zalo trực tiếp 0333 204 860, hoặc Email reservation@bentobooking.vn.",
          bullet: "Hotline 24/7: 1900 1234 567 · Zalo: 0333 204 860"
        });
        break;
      }
    }
  }

  if (fieldEntries.length === 1) {
    return {
      title: `${fieldEntries[0].label} · ${hotelName}`,
      body: fieldEntries[0].sentence,
      bullets: [],
      directionsUrl: fieldEntries[0].key === "address" || fieldEntries[0].key === "distance" ? directionsUrl : ""
    };
  }

  return {
    title: `Thông tin chi tiết · ${roomLabel}`,
    body: fieldEntries.map((e) => e.sentence).join(" "),
    bullets: fieldEntries.map((e) => e.bullet),
    directionsUrl: fieldEntries.some((e) => e.key === "address" || e.key === "distance") ? directionsUrl : ""
  };
}
