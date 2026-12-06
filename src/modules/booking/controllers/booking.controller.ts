import type { Request, Response } from "express";
import { ZodError } from "zod";
import { HttpError } from "../../../shared/http/http-error";
import { AIService } from "../../ai/services/ai.service";
import { AuthService } from "../../auth/services/auth.service";
import { FeedbackService } from "../../feedback/services/feedback.service";
import { BookingService, type SearchBookingInput, type SearchRoomRow } from "../services/booking.service";
import { parseServiceParam, serializeServiceParam } from "../../ai/services/service-request";

const bookingService = new BookingService();
const aiService = new AIService();
const authService = new AuthService();
const feedbackService = new FeedbackService();
const RECENT_ROOM_LIMIT = 6;

export async function renderSearchPage(req: Request, res: Response) {
  let payload: Awaited<ReturnType<BookingService["searchRooms"]>>;
  let errorMessage = "";
  const ownedHoldIds = getOwnedHoldIds(req);

  try {
    payload = await bookingService.searchRooms(req.query, ownedHoldIds);
  } catch (error) {
    errorMessage = formatBookingError(error);
    payload = {
      filters: searchFiltersFromRequest(req.query),
      count: 0,
      summary: {
        hasStayDates: false,
        checkinLabel: "Chưa chọn",
        checkoutLabel: "Chưa chọn",
        nights: 0,
        heldRoomCount: 0,
        sortLabel: "Gợi ý thông minh",
        bestPrice: 0,
        bestPriceFormatted: "Chưa có",
        depositPolicyLabel: "Cọc 50% qua SePay, giữ phòng 10 phút"
      },
      items: []
    };
  }

  return res.render("booking/search", {
    title: "Tim phong",
    rooms: payload.items,
    filters: payload.filters,
    summary: payload.summary,
    promotions: await bookingService.getActivePromotions(),
    popularDestinations: await bookingService.getPopularDestinationSuggestions(),
    accommodationTypes: await bookingService.getAccommodationTypeOptions(),
    recentRooms: req.session.recentRooms || [],
    errorMessage
  });
}

export async function searchRoomsApi(req: Request, res: Response) {
  const payload = await bookingService.searchRooms(req.query, getOwnedHoldIds(req));

  return res.json({
    ok: true,
    message: "Tim phong thanh cong.",
    data: payload
  });
}

export async function renderMultiRoomBookingPage(req: Request, res: Response) {
  const ownedHoldIds = getOwnedHoldIds(req);
  const payload = await bookingService.searchRooms(req.query, ownedHoldIds);
  const profile = await bookingService.getCustomerBookingProfile(req.session.user?.maKhachHang);
  const activeServices = await bookingService.getActiveServices();
  const activeServiceIds = new Set(activeServices.map((s) => Number(s.id)));
  const selectedRoomIds = readTextArray(req.query.room_ids);
  const defaultRoomId = Number(selectedRoomIds[0] || 0);
  let restoredServicesJson = "[]";
  const rawServicesJson = readText(req.query.services_json);
  if (rawServicesJson) {
    try {
      const parsed = JSON.parse(rawServicesJson);
      if (Array.isArray(parsed)) {
        restoredServicesJson = JSON.stringify(
          parsed.filter((item) => activeServiceIds.has(Number(item?.service_id)) && Number(item?.quantity) > 0)
        );
      }
    } catch {
      restoredServicesJson = "[]";
    }
  } else if (req.query.dich_vu && defaultRoomId > 0) {
    const parsedSvc = parseServiceParam(req.query.dich_vu)
      .filter((item) => activeServiceIds.has(item.service_id))
      .map((item) => ({ service_id: item.service_id, room_id: defaultRoomId, quantity: item.quantity, note: "" }));
    restoredServicesJson = JSON.stringify(parsedSvc);
  }

  return res.render("booking/multi", {
    title: "Đặt phòng online",
    rooms: payload.items,
    filters: payload.filters,
    summary: payload.summary,
    promotions: await bookingService.getActivePromotions(),
    services: activeServices,
    accommodationTypes: await bookingService.getAccommodationTypeOptions(),
    hotelCities: await bookingService.getHotelCityOptions(),
    hotelDistricts: await bookingService.getHotelDistrictOptions(),
    user: req.session.user,
    staffMode: readText(req.query.staff_mode),
    formValues: {
      ten_khach: readText(req.query.ten_khach) || profile?.tenKh || req.session.user?.displayName || "",
      email: readText(req.query.email) || profile?.email || req.session.user?.email || "",
      sdt: readText(req.query.sdt) || profile?.sdt || req.session.user?.phone || "",
      cccd: readText(req.query.cccd) || profile?.cccd || req.session.user?.cccd || "",
      so_nguoi: Math.max(1, Number(readText(req.query.so_nguoi || req.query.so_khach, "1")) || 1),
      ngay_nhan: readText(req.query.ngay_nhan),
      ngay_tra: readText(req.query.ngay_tra),
      ma_km: readText(req.query.ma_km),
      room_ids: selectedRoomIds,
      services_json: restoredServicesJson,
      use_existing_customer: readText(req.query.use_existing_customer)
    },
    errorMessage: ""
  });
}

export async function submitMultiRoomBooking(req: Request, res: Response) {
  let payload: Awaited<ReturnType<BookingService["searchRooms"]>>;
  const ownedHoldIds = getOwnedHoldIds(req);
  try {
    payload = await bookingService.searchRooms(req.body, ownedHoldIds);
  } catch {
    payload = {
      filters: searchFiltersFromRequest(req.body),
      count: 0,
      summary: {
        hasStayDates: false,
        checkinLabel: "Chưa chọn",
        checkoutLabel: "Chưa chọn",
        nights: 0,
        heldRoomCount: 0,
        sortLabel: "Gợi ý thông minh",
        bestPrice: 0,
        bestPriceFormatted: "Chưa có",
        depositPolicyLabel: "Cọc 50% qua SePay, giữ phòng 10 phút"
      },
      items: []
    };
  }
  const profile = await bookingService.getCustomerBookingProfile(req.session.user?.maKhachHang);
  const formValues = {
    ten_khach: readText(req.body.ten_khach) || profile?.tenKh || req.session.user?.displayName || "",
    email: readText(req.body.email) || profile?.email || req.session.user?.email || "",
    sdt: readText(req.body.sdt) || profile?.sdt || req.session.user?.phone || "",
    cccd: readText(req.body.cccd) || profile?.cccd || req.session.user?.cccd || "",
    so_nguoi: Number(readText(req.body.so_nguoi, "1") || 1),
    ngay_nhan: readText(req.body.ngay_nhan),
    ngay_tra: readText(req.body.ngay_tra),
    ma_km: readText(req.body.ma_km),
    room_ids: readTextArray(req.body.room_ids),
    services_json: readText(req.body.services_json, "[]"),
    use_existing_customer: readText(req.body.use_existing_customer)
  };
  const bookingInput = {
    room_ids: formValues.room_ids,
    ten_khach: formValues.ten_khach,
    email: formValues.email,
    sdt: formValues.sdt,
    cccd: formValues.cccd,
    so_nguoi: formValues.so_nguoi,
    ngay_nhan: formValues.ngay_nhan,
    ngay_tra: formValues.ngay_tra,
    ma_km: formValues.ma_km || null,
    services: formValues.services_json,
    use_existing_customer: formValues.use_existing_customer
  };

  try {
    const hold = await bookingService.createCustomerMultiRoomPaymentHold(bookingInput, req.session.user?.maKhachHang ?? 0, ownedHoldIds);
    await rememberHoldInSession(req, hold.holdId);
    return res.render("booking/multi-payment", {
      title: "Thanh toán cọc đặt phòng online",
      hold,
      preview: hold.preview,
      filters: searchParamsFromRequest(req.body),
      formValues
    });
  } catch (error) {
    const errorMessage = formatBookingError(error);
    const statusCode = error instanceof HttpError ? error.statusCode : (error instanceof ZodError ? 422 : 500);
    return res.status(statusCode).render("booking/multi", {
      title: "Đặt phòng online",
      rooms: payload.items,
      filters: payload.filters,
      summary: payload.summary,
      promotions: await bookingService.getActivePromotions(),
      services: await bookingService.getActiveServices(),
      accommodationTypes: await bookingService.getAccommodationTypeOptions(),
      hotelCities: await bookingService.getHotelCityOptions(),
      hotelDistricts: await bookingService.getHotelDistrictOptions(),
      user: req.session.user,
      staffMode: readText(req.body.staff_mode),
      formValues,
      errorMessage
    });
  }
}

export async function previewBookingApi(req: Request, res: Response) {
  const payload = await bookingService.previewBooking(req.body, getOwnedHoldIds(req));

  return res.json({
    ok: true,
    message: "Preview booking thanh cong.",
    data: payload
  });
}

export async function createMultiRoomBookingApi(req: Request, res: Response) {
  const hold = await bookingService.createCustomerMultiRoomPaymentHold(req.body, req.session.user?.maKhachHang ?? 0, getOwnedHoldIds(req));
  await rememberHoldInSession(req, hold.holdId);

  return res.status(202).json({
    ok: true,
    message: "Da tao QR coc 50%. Booking nhieu phong se duoc tao sau khi SePay xac nhan.",
    data: hold
  });
}

export async function recommendationBookingApi(req: Request, res: Response) {
  const payload = await aiService.recommendRooms(req.query, req.session.user ?? null, {
    sourceLabel: "Booking recommendations"
  });

  return res.json({
    ok: true,
    message: "Tai booking recommendations thanh cong.",
    data: payload
  });
}

export async function createBookingApi(req: Request, res: Response) {
  const hold = await bookingService.createCustomerBookingPaymentHold(req.body, req.session.user?.maKhachHang ?? 0, getOwnedHoldIds(req));
  await rememberHoldInSession(req, hold.holdId);

  return res.status(202).json({
    ok: true,
    message: "Da tao QR coc 50%. Booking se duoc tao sau khi SePay xac nhan.",
    data: hold
  });
}

export async function customerBookingHoldStatusApi(req: Request, res: Response) {
  res.setHeader("Cache-Control", "private, no-store");
  const holdId = Number(req.params.holdId || req.query.hold_id || 0);
  const ownedHoldIds = getOwnedHoldIds(req);
  if (!Number.isSafeInteger(holdId) || holdId <= 0 || !ownedHoldIds.has(holdId)) {
    throw new HttpError(403, "Ban khong co quyen xem ma giu cho nay.");
  }
  const payload = await bookingService.getCustomerBookingHoldStatus(holdId);
  if (payload.status === "PAID" && payload.transactionId) {
    rememberPaidBookingInSession(req, payload.transactionId);

    if (!req.session.user && payload.customerAccount?.username && payload.customerAccount?.password) {
      req.session.user = await authService.login(payload.customerAccount.username, payload.customerAccount.password);
    }
    if (typeof req.session.save === "function") {
      await new Promise<void>((resolve) => req.session.save(() => resolve()));
    }
  }

  return res.json({
    ok: true,
    message: "Tai trang thai giu phong thanh cong.",
    data: payload
  });
}

export async function bookingFeedbackApi(req: Request, res: Response) {
  const user = req.session.user!;
  const payload = await feedbackService.createFeedback(req.body, {
    maKhachHang: Number(user.maKhachHang),
    name: user.displayName,
    email: user.email,
    phone: user.phone
  });

  return res.status(201).json({
    ok: true,
    message: "Gui feedback tu booking thanh cong.",
    data: payload
  });
}

export async function lookupBookingApi(req: Request, res: Response) {
  res.setHeader("Cache-Control", "private, no-store");
  const maGiaoDich = Number(req.query.ma_gd || req.params.id || 0);
  const currentCustomerId = req.session.user?.maKhachHang ?? 0;

  const booking = currentCustomerId > 0
    ? await bookingService.getBookingDetailForCustomer(maGiaoDich, currentCustomerId)
    : (hasGuestBookingGrant(req, maGiaoDich)
      ? await bookingService.getBookingDetail(maGiaoDich)
      : (() => { throw new HttpError(403, "Ban khong co quyen xem booking nay."); })());

  return res.json({
    ok: true,
    message: "Tai booking thanh cong.",
    data: booking
  });
}

export async function renderBookingFormPage(req: Request, res: Response) {
  const roomId = Number(req.params.roomId);
  const payload = await bookingService.getBookingFormData(roomId);
  const filters = searchParamsFromRequest(req.query);
  const profile = await bookingService.getCustomerBookingProfile(req.session.user?.maKhachHang);
  rememberRecentRoom(req, payload.room, filters);
  // Services the guest asked the AI for ("dich_vu=3:1,50:2") arrive pre-selected; unknown or inactive ids are dropped.
  const activeServiceIds = new Set(payload.services.map((service) => Number(service.id)));
  const requestedServices = parseServiceParam(req.query.dich_vu)
    .filter((item) => activeServiceIds.has(item.service_id))
    .map((item) => ({ service_id: item.service_id, room_id: roomId, quantity: item.quantity, note: "" }));

  return res.render("booking/form", {
    title: `Dat phong P${payload.room.soPhong}`,
    room: payload.room,
    promotions: payload.promotions,
    services: payload.services,
    user: req.session.user,
    filters,
    formValues: {
      ten_khach: readText(req.query.ten_khach) || profile?.tenKh || req.session.user?.displayName || "",
      email: readText(req.query.email) || profile?.email || req.session.user?.email || "",
      sdt: readText(req.query.sdt) || profile?.sdt || req.session.user?.phone || "",
      cccd: readText(req.query.cccd) || profile?.cccd || req.session.user?.cccd || "",
      so_nguoi: Math.max(1, Number(readText(req.query.so_nguoi || req.query.so_khach, "1")) || 1),
      ngay_nhan: readText(req.query.ngay_nhan),
      ngay_tra: readText(req.query.ngay_tra),
      ma_km: readText(req.query.ma_km),
      use_existing_customer: readText(req.query.use_existing_customer),
      services_json: JSON.stringify(requestedServices)
    },
    errorMessage: ""
  });
}

export async function renderRoomDetailPage(req: Request, res: Response) {
  const roomId = Number(req.params.roomId);
  const room = await bookingService.getRoomById(roomId);
  if (!room) {
    throw new HttpError(404, "Khong tim thay phong.");
  }

  const filters = searchParamsFromRequest(req.query);
  attachUserDistance(room, filters);
  rememberRecentRoom(req, room, filters);
  const canBookRoom = await bookingService.isRoomBookable(
    room,
    filters.ngay_nhan,
    filters.ngay_tra,
    getOwnedHoldIds(req)
  );

  return res.render("booking/room-detail", {
    title: `Chi tiết phòng ${room.soPhong}`,
    room,
    filters,
    canBookRoom,
    user: req.session.user
  });
}

export async function submitBookingForm(req: Request, res: Response) {
  const roomId = Number(req.params.roomId);
  const payload = await bookingService.getBookingFormData(roomId);
  const filters = searchParamsFromRequest(req.body);
  const profile = await bookingService.getCustomerBookingProfile(req.session.user?.maKhachHang);
  const formValues = {
    ten_khach: readText(req.body.ten_khach) || profile?.tenKh || req.session.user?.displayName || "",
    email: readText(req.body.email) || profile?.email || req.session.user?.email || "",
    sdt: readText(req.body.sdt) || profile?.sdt || req.session.user?.phone || "",
    cccd: readText(req.body.cccd) || profile?.cccd || req.session.user?.cccd || "",
    so_nguoi: Number(readText(req.body.so_nguoi, "1") || 1),
    ngay_nhan: readText(req.body.ngay_nhan),
    ngay_tra: readText(req.body.ngay_tra),
    ma_km: readText(req.body.ma_km),
    use_existing_customer: readText(req.body.use_existing_customer),
    services_json: readText(req.body.services_json, "[]")
  };
  const bookingInput = {
    room_id: roomId,
    ten_khach: formValues.ten_khach,
    email: formValues.email,
    sdt: formValues.sdt,
    cccd: formValues.cccd,
    so_nguoi: formValues.so_nguoi,
    ngay_nhan: formValues.ngay_nhan,
    ngay_tra: formValues.ngay_tra,
    ma_km: formValues.ma_km || null,
    use_existing_customer: formValues.use_existing_customer,
    services: formValues.services_json
  };

  const ownedHoldIds = getOwnedHoldIds(req);
  try {
    if (req.body.btn_action !== "confirm") {
      const preview = await bookingService.previewBooking(bookingInput, ownedHoldIds);
      return res.render("booking/review", {
        title: `Xac nhan dat phong P${payload.room.soPhong}`,
        preview,
        promotions: payload.promotions,
        filters,
        formValues
      });
    }

    const hold = await bookingService.createCustomerBookingPaymentHold(bookingInput, req.session.user?.maKhachHang ?? 0, ownedHoldIds);
    await rememberHoldInSession(req, hold.holdId);
    return res.render("booking/payment", {
      title: `Thanh toan coc P${payload.room.soPhong}`,
      hold,
      preview: hold.preview,
      filters,
      formValues
    });
  } catch (error) {
    const errorMessage = formatBookingError(error);
    const statusCode = error instanceof HttpError ? error.statusCode : (error instanceof ZodError ? 422 : 500);
    return res.status(statusCode).render("booking/form", {
      title: `Dat phong P${payload.room.soPhong}`,
      room: payload.room,
      promotions: payload.promotions,
      services: payload.services,
      user: req.session.user,
      filters,
      formValues,
      errorMessage
    });
  }
}

function formatBookingError(error: unknown) {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => {
      if (issue.message && !/^Expected /.test(issue.message)) {
        return issue.message;
      }

      const fieldName = bookingFieldLabels[String(issue.path[0] || "")] || "Dữ liệu";
      return `${fieldName} không hợp lệ, vui lòng kiểm tra lại.`;
    }).join(" ");
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Không thể tạo booking.";
}

const bookingFieldLabels: Record<string, string> = {
  room_id: "Mã phòng",
  ten_khach: "Họ tên",
  cccd: "CCCD/CMND",
  sdt: "Số điện thoại",
  email: "Email",
  so_nguoi: "Số người",
  ngay_nhan: "Ngày nhận phòng",
  ngay_tra: "Ngày trả phòng",
  ma_km: "Khuyến mãi"
};

export async function renderInvoicePage(req: Request, res: Response) {
  const bookingId = Number(req.params.id);
  const customerId = req.session.user?.maKhachHang ?? 0;

  const booking = customerId > 0
    ? await bookingService.getBookingDetailForCustomer(bookingId, customerId)
    : (hasGuestBookingGrant(req, bookingId)
      ? await bookingService.getBookingDetail(bookingId)
      : (() => {
          throw new HttpError(403, "Ban khong co quyen xem invoice nay.");
        })());

  return res.render("booking/invoice", {
    title: `Invoice ${booking.bookingCode || booking.id}`,
    booking
  });
}

function getOwnedHoldIds(req: Request): Set<number> {
  return new Set<number>([
    ...(req.session?.recentBookingHoldId ? [Number(req.session.recentBookingHoldId)] : []),
    ...(Array.isArray(req.session?.recentBookingHoldIds) ? req.session.recentBookingHoldIds.map(Number) : [])
  ].filter((id) => Number.isSafeInteger(id) && id > 0));
}

function rememberPaidBookingInSession(req: Request, transactionId: number) {
  req.session.recentBookingId = transactionId;
  const existing = Array.isArray(req.session.recentBookingIds) ? req.session.recentBookingIds : [];
  req.session.recentBookingIds = [transactionId, ...existing.filter((id) => Number(id) !== transactionId)].slice(0, 10);
}

function hasGuestBookingGrant(req: Request, bookingId: number): boolean {
  if (!Number.isSafeInteger(bookingId) || bookingId <= 0) return false;
  if (req.session?.recentBookingId === bookingId) return true;
  return Array.isArray(req.session?.recentBookingIds) && req.session.recentBookingIds.map(Number).includes(bookingId);
}

async function rememberHoldInSession(req: Request, holdId: number) {
  req.session.recentBookingHoldId = holdId;
  const existing = Array.isArray(req.session.recentBookingHoldIds) ? req.session.recentBookingHoldIds : [];
  req.session.recentBookingHoldIds = [holdId, ...existing.filter((id) => Number(id) !== holdId)].slice(0, 10);
  if (typeof req.session.save === "function") {
    await new Promise<void>((resolve) => req.session.save(() => resolve()));
  }
}

function rememberRecentRoom(req: Request, room: SearchRoomRow, filters: Record<string, string>) {
  const queryParams = new URLSearchParams();
  const zeroDefaults = new Set(["so_khach", "gia_goi_y", "gia_tu", "gia_den"]);
  Object.entries(filters || {}).forEach(([key, value]) => {
    if (!value) return;
    if (zeroDefaults.has(key) && value === "0") return;
    if (key === "sort_by" && value === "ai") return;
    queryParams.set(key, value);
  });
  const suffix = queryParams.toString() ? `?${queryParams.toString()}` : "";
  const price = Number(room.gia || 0);
  const item = {
    id: Number(room.id),
    soPhong: String(room.soPhong || ""),
    loaiPhong: String(room.loaiPhong || ""),
    khachSan: String(room.khachSan || ""),
    loaiLuuTruTen: String(room.loaiLuuTruTen || "Hotel"),
    tinhThanh: String(room.tinhThanh || ""),
    imageUrl: String(room.imageUrl || "/uploads/phong/1.png"),
    priceFormatted: String(room.priceFormatted || (price > 0 ? `${price.toLocaleString("vi-VN")} đ` : "Đang cập nhật")),
    loaiGiuong: String(room.loaiGiuong || "Giường tiêu chuẩn"),
    viewPhong: String(room.viewPhong || "View nội khu"),
    soKhachToiDa: Number(room.soKhachToiDa || 0),
    lastSeenAt: new Date().toISOString(),
    detailHref: `/booking/rooms/${room.id}/detail${suffix}`,
    bookingHref: `/booking/rooms/${room.id}${suffix}`
  };

  const existing = Array.isArray(req.session.recentRooms) ? req.session.recentRooms : [];
  req.session.recentRooms = [
    item,
    ...existing.filter((recentRoom) => Number(recentRoom.id) !== item.id)
  ].slice(0, RECENT_ROOM_LIMIT);
}

function searchParamsFromRequest(source: Record<string, unknown>) {
  const keys = [
    "loai_phong",
    "loai_giuong",
    "view_phong",
    "dia_diem",
    "loai_luu_tru",
    "user_lat",
    "user_lng",
    "hotel_city",
    "hotel_district",
    "hotel_name",
    "so_khach",
    "gia_goi_y",
    "gia_tu",
    "gia_den",
    "ngay_nhan",
    "ngay_tra",
    "sort_by",
    "staff_mode"
  ];

  const params = keys.reduce<Record<string, string>>((acc, key) => {
    const value = source[key];
    acc[key] = key === "sort_by" ? normalizeSearchSortBy(readText(value)) : readText(value);
    return acc;
  }, {});
  // Carry AI-requested services from the room detail page to the booking form.
  const serviceParam = serializeServiceParam(parseServiceParam(source.dich_vu));
  if (serviceParam) params.dich_vu = serviceParam;
  return params;
}

function normalizeSearchSortBy(value: string): SearchBookingInput["sort_by"] {
  return ["ai", "distance", "price_asc", "price_desc", "capacity_fit"].includes(value)
    ? value as SearchBookingInput["sort_by"]
    : "ai";
}

function searchFiltersFromRequest(source: Record<string, unknown>): SearchBookingInput {
  const values = searchParamsFromRequest(source);
  const sortBy = normalizeSearchSortBy(values.sort_by);

  return {
    loai_phong: values.loai_phong,
    loai_giuong: values.loai_giuong,
    view_phong: values.view_phong,
    dia_diem: values.dia_diem,
    loai_luu_tru: values.loai_luu_tru,
    user_lat: safeNumber(values.user_lat),
    user_lng: safeNumber(values.user_lng),
    hotel_city: values.hotel_city,
    hotel_district: values.hotel_district,
    hotel_name: values.hotel_name,
    so_khach: safeNumber(values.so_khach),
    gia_goi_y: safeNumber(values.gia_goi_y),
    gia_tu: safeNumber(values.gia_tu),
    gia_den: safeNumber(values.gia_den),
    ngay_nhan: values.ngay_nhan,
    ngay_tra: values.ngay_tra,
    sort_by: sortBy
  };
}

function safeNumber(value: string) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function attachUserDistance(room: SearchRoomRow, filters: Record<string, string>) {
  const userLat = Number(filters.user_lat || 0);
  const userLng = Number(filters.user_lng || 0);
  const hotelLat = Number(room.hotelLatitude || 0);
  const hotelLng = Number(room.hotelLongitude || 0);
  if (!Number.isFinite(userLat) || !Number.isFinite(userLng) || !Number.isFinite(hotelLat) || !Number.isFinite(hotelLng)) return;
  if (!userLat || !userLng || !hotelLat || !hotelLng) return;

  const radians = (value: number) => value * Math.PI / 180;
  const deltaLat = radians(hotelLat - userLat);
  const deltaLng = radians(hotelLng - userLng);
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(radians(userLat)) * Math.cos(radians(hotelLat)) * Math.sin(deltaLng / 2) ** 2;
  const distanceKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  room.userDistanceKm = distanceKm;
  room.userDistanceLabel = distanceKm < 1
    ? `${Math.round(distanceKm * 1000)} m`
    : `${distanceKm.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} km`;
}

function readText(value: unknown, fallback = "") {
  if (Array.isArray(value)) {
    const firstNotEmpty = value.find((item) => String(item ?? "").trim() !== "");
    return firstNotEmpty == null ? fallback : String(firstNotEmpty);
  }

  return value == null ? fallback : String(value);
}

function readTextArray(value: unknown) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? "").trim()).filter(Boolean);
  }

  const normalized = String(value ?? "").trim();
  return normalized ? [normalized] : [];
}
