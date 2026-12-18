import dayjs from "dayjs";
import { z } from "zod";
import type { SessionUser } from "../../../shared/auth/session-user";
import { query } from "../../../config/database";
import { searchBookingSchema, type SearchBookingInput, type SearchRoomRow } from "../../booking/services/booking.service";
import { BookingService } from "../../booking/services/booking.service";
import { TourService } from "../../tours/services/tour.service";
import { NewsService } from "../../news/services/news.service";
import { formatMoney } from "../../../shared/utils/format";
import {
  formatVietnameseAddress,
  formatVietnameseHotelName,
  formatVietnameseLocation
} from "../../../shared/utils/vi-location";
import { matchRealisticHotelInText } from "../../../shared/utils/realistic-hotel-names";
import { expireOutdatedPromotions } from "../../../shared/promotions/promotion-maintenance";
import { calculatePromotionDiscount } from "../../booking/services/booking-rules";
import { isNearbyRequest, isFreshLocation } from "./nearby-intent";
import { conversationalReply, hasGreetingPrefix } from "./conversation";
import { nearbyPlacesService } from "./nearby-places";
import { travelQuestion } from "./travel-question";
import { alternativeRequest, dialogueContextSchema, excludedRoomIds } from "./alternative-request";
import { matchBookingRegion } from "../../../shared/location/booking-regions";
import { intentClassifier, intentModelMode, predictIntent, type IntentPrediction } from "./intent-model";
import { semanticShadow } from "./semantic-intent";
import { parseVietnameseDateRange } from "./date-range";
import { getRegionalSeasonGuide, matchHotelPolicyFaq } from "./hotel-policy-faq";
import { isServiceRemovalUtterance, matchServiceRequests, mergeServiceRequests } from "./service-request";
import { pickLatestSegmentMatch, splitSelfCorrectionSegments } from "./spoken-self-correction";
import { buildRoomFieldAnswer, detectRequestedRoomFields, type RoomFieldData } from "./room-field-qa";
import { expandVietnameseChatShorthand } from "./chat-shorthand";

const aiConciergeSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  filters: searchBookingSchema.partial().optional(),
  dialogue_context: dialogueContextSchema.optional(),
  services: z.array(z.object({
    service_id: z.coerce.number().int().positive(),
    quantity: z.coerce.number().int().min(1).max(20).default(1)
  })).max(20).optional(),
  location: z.object({
    latitude: z.number().finite().min(-90).max(90),
    longitude: z.number().finite().min(-180).max(180),
    accuracy: z.number().finite().nonnegative(),
    capturedAt: z.number().finite()
  }).optional()
});

type ScoredRoom = SearchRoomRow & {
  khachSanDisplay?: string;
  tinhThanhDisplay?: string;
  diaChiDisplay?: string;
  recommendation: {
    score: number;
    confidence: number;
    tone: "strong" | "good" | "balanced";
    label: string;
    headline: string;
    summary: string;
    reasons: string[];
    badges: string[];
    tradeoffs: string[];
    decisionNotes: string[];
    deal: {
      hasPromotion: boolean;
      promotionId: number | null;
      code: string | null;
      label: string | null;
      discount: number;
      finalTotal: number;
      finalTotalFormatted: string;
      savingLabel: string | null;
    };
    explainability: {
      final_score: number;
      confidence: number;
      rule_breakdown: Array<{ label: string; score: number; tone: string }>;
      memory_breakdown: Array<{ label: string; score: number; tone: string }>;
      professional_votes: Array<{ agent: string; score: number; verdict: string }>;
    };
  };
};

interface CustomerPreferenceMemory {
  hasMemory: boolean;
  roomType: string | null;
  city: string | null;
  view: string | null;
  avgSpend: number;
  memorySummary: string;
}

interface BookingDecisionProfile {
  agentModel: "dual-agent-local";
  conversationMode: "new_request" | "follow_up";
  refinementIntent: string | null;
  travelerIntent: "couple" | "family" | "business" | "wellness" | "luxury" | "saving" | "beach" | "foodie" | "adventure" | "unknown";
  experienceTags: string[];
  needQuality: "thin" | "usable" | "rich";
  stayNights: number;
  targetBudget: number;
  budgetMode: "nightly" | "total" | "unknown";
  priorities: {
    capacity: number;
    budget: number;
    location: number;
    roomFit: number;
    availability: number;
    personalization: number;
    value: number;
  };
  hardSignals: string[];
  missingSignals: string[];
  decisionQuestion: string;
  tripBrief: string;
}

type PromotionCandidate = Awaited<ReturnType<BookingService["getActivePromotions"]>>[number];

interface PromotionDeal {
  hasPromotion: boolean;
  promotionId: number | null;
  code: string | null;
  label: string | null;
  discount: number;
  finalTotal: number;
  finalTotalFormatted: string;
  savingLabel: string | null;
}

interface BookingServiceSuggestion {
  id: number;
  name: string;
  price: number;
  priceFormatted: string;
  reason: string;
}

interface BookingDecisionPlan {
  stage: "need_more_info" | "compare_options" | "ready_with_caution" | "ready_to_book";
  vipTier: "Platinum" | "Gold" | "Silver" | "Needs Info";
  readinessScore: number;
  readyToBook: boolean;
  recommendedActionLabel: string;
  conciergeBrief: string;
  requiredNextInputs: string[];
  riskFlags: string[];
  policyNotes: string[];
  nextSteps: string[];
  conversationalHints: {
    interpretedAsFollowUp: boolean;
    refinement: string | null;
    nextBestQuestion: string | null;
    suggestedReplies: string[];
  };
  technologyStack: Array<{
    name: string;
    value: string;
    status: "active" | "ready" | "assistive";
  }>;
  moneySummary: {
    stayNights: number;
    originalTotal: string;
    discount: string;
    finalTotal: string;
    deposit: string;
    paymentLabel: string;
  } | null;
  timeline: Array<{
    label: string;
    status: "done" | "next" | "pending" | "blocked";
  }>;
  advisorPanels: Array<{
    title: string;
    score: number;
    verdict: string;
    bullets: string[];
    tone: "positive" | "balanced" | "risk";
  }>;
  decisionMatrix: Array<{
    criterion: string;
    score: number;
    verdict: string;
    detail: string;
    tone: "positive" | "balanced" | "risk";
  }>;
  serviceSuggestions: BookingServiceSuggestion[];
  comparisonSummary: Array<{
    roomId: number;
    hotel: string;
    room: string;
    score: number;
    finalTotal: string;
    mainReason: string;
    tradeoff: string | null;
  }>;
}

type AIIntent =
  | "booking"
  | "inspiration"
  | "tour"
  | "news"
  | "promotion"
  | "partner"
  | "location"
  | "checkin"
  | "checkout"
  | "ekyc"
  | "payment"
  | "refund"
  | "service"
  | "account"
  | "general";

interface AIContextCard {
  type: "room" | "tour" | "news" | "promotion" | "destination" | "guide";
  title: string;
  subtitle: string;
  meta?: string;
  badge?: string;
  price?: string;
  href?: string;
  imageUrl?: string;
}

interface AIQuickAction {
  label: string;
  href?: string;
  prompt?: string;
  primary?: boolean;
}

interface DestinationInsight {
  canonicalName: string;
  aliases: RegExp[];
  city: string;
  district: string;
  region: string;
  category: string;
  summary: string;
  highlights: string[];
  activities: string[];
  visitThisMonth: string[];
  packing: string[];
  avoid: string[];
  routeNotes: string[];
  suggestedStayAreas: string[];
  bookingFallbackCities?: string[];
  fallbackBookingNote?: string;
  imageUrl?: string;
}

export class AIService {
  private readonly bookingService = new BookingService();
  private readonly tourService = new TourService();
  private readonly newsService = new NewsService();
  private readonly destinationInsights: DestinationInsight[] = [
    {
      canonicalName: "Núi Ông Cấm",
      aliases: [/nui ong cam/, /\bong cam\b/, /\bnui cam\b/, /thien cam son/, /that son/, /chua van linh/, /phat di lac/],
      city: "An Giang",
      district: "Tịnh Biên",
      region: "An Hảo, Tịnh Biên, An Giang",
      category: "Núi · tâm linh · ngắm cảnh",
      summary: "Núi Ông Cấm còn gọi là Thiên Cấm Sơn, thuộc vùng Thất Sơn ở Tịnh Biên, An Giang. Đây là điểm phù hợp cho chuyến đi tâm linh, ngắm cảnh núi và kết hợp khám phá miền Tây.",
      highlights: [
        "Khu tâm linh trên núi, chùa Vạn Linh và tượng Phật Di Lặc.",
        "Không khí mát hơn khu đồng bằng, hợp đi sáng sớm để nhìn cảnh rõ.",
        "Có thể kết hợp Châu Đốc, Núi Sam hoặc rừng tràm Trà Sư trong cùng hành trình."
      ],
      activities: [
        "Đi cáp treo hoặc xe lên núi tùy tình hình vận hành.",
        "Tham quan chùa, hồ, điểm ngắm cảnh và chụp ảnh mây núi.",
        "Ăn món địa phương An Giang, mua đặc sản và ghé các điểm tâm linh gần đó.",
        "Nếu đi 2 ngày 1 đêm, nên ngủ khu Châu Đốc hoặc Tịnh Biên để không bị vội."
      ],
      visitThisMonth: [
        "Tháng 8 đang là mùa mưa Nam Bộ, nên ưu tiên đi buổi sáng và chừa lịch dự phòng cho mưa rào.",
        "Đường dốc và lối đi có thể trơn sau mưa, nên chọn giày bám tốt thay vì dép trơn.",
        "Trời có thể có mây, đôi lúc che view; bù lại không khí mát và ảnh núi thường có chiều sâu hơn."
      ],
      packing: [
        "Áo mưa mỏng hoặc ô gọn, giày có độ bám, nước uống, khăn giấy.",
        "Áo khoác nhẹ, kem chống nắng, thuốc chống côn trùng, pin dự phòng.",
        "Tiền mặt nhỏ lẻ cho vé, xe trung chuyển, ăn uống hoặc lễ chùa."
      ],
      avoid: [
        "Không leo/di chuyển ở mép dốc khi vừa mưa hoặc trời tối.",
        "Không mặc quá hở hang khi vào khu chùa, giữ trật tự ở khu tâm linh.",
        "Không xếp lịch quá dày nếu đi cùng trẻ em hoặc người lớn tuổi."
      ],
      routeNotes: [
        "Nếu xuất phát từ TP.HCM, nên đi Châu Đốc/Tịnh Biên trước một ngày hoặc xuất phát rất sớm.",
        "Nếu đặt phòng, ưu tiên khu Châu Đốc hoặc Tịnh Biên để dễ nối Núi Ông Cấm, Núi Sam và Trà Sư.",
        "Khi có xe riêng, nên kiểm tra thời tiết và giờ vận hành cáp treo trước khi đi."
      ],
      suggestedStayAreas: ["Châu Đốc", "Tịnh Biên", "An Giang"],
      imageUrl: "/uploads/destinations/can-tho-cai-rang.jpg"
    },
    {
      canonicalName: "Chợ nổi Cái Răng",
      aliases: [/cho noi cai rang/, /\bcai rang\b/],
      city: "Can Tho",
      district: "Cái Răng",
      region: "Cái Răng, Cần Thơ",
      category: "Sông nước · văn hóa địa phương",
      summary: "Chợ nổi Cái Răng là điểm trải nghiệm sông nước nổi bật ở Cần Thơ, hợp đi sáng sớm và kết hợp lưu trú trung tâm thành phố.",
      highlights: ["Đi thuyền sáng sớm", "Ăn sáng trên sông", "Kết hợp bến Ninh Kiều và vườn trái cây"],
      activities: ["Thuê thuyền đi chợ lúc bình minh", "Thử món địa phương", "Chụp ảnh đời sống sông nước"],
      visitThisMonth: ["Tháng này nên đi sớm để tránh nắng và mưa rào sau trưa.", "Mang áo mưa mỏng nếu đi thuyền."],
      packing: ["Nón, áo chống nắng, túi chống nước cho điện thoại.", "Tiền mặt nhỏ lẻ."],
      avoid: ["Không đứng sát mép thuyền khi thuyền đang di chuyển.", "Không đặt lịch quá trễ vì chợ vãn dần sau buổi sáng."],
      routeNotes: ["Nên ngủ trung tâm Cần Thơ để ra bến sớm.", "Hỏi trước giờ đón và giá thuyền."],
      suggestedStayAreas: ["Ninh Kiều", "Cái Răng", "Can Tho"],
      imageUrl: "/uploads/destinations/can-tho-cai-rang.jpg"
    },
    {
      canonicalName: "Bà Nà Hills",
      aliases: [/ba na/, /bana/, /cau vang/],
      city: "Da Nang",
      district: "Hòa Vang",
      region: "Hòa Vang, Đà Nẵng",
      category: "Khu du lịch · cáp treo · check-in",
      summary: "Bà Nà Hills là khu du lịch trên cao ở Đà Nẵng, nổi bật với cáp treo, Cầu Vàng và tổ hợp vui chơi.",
      highlights: ["Cầu Vàng", "Làng Pháp", "Cáp treo và khí hậu mát"],
      activities: ["Đi cáp treo", "Chụp ảnh Cầu Vàng", "Tham gia khu vui chơi trong nhà"],
      visitThisMonth: ["Tháng này nên kiểm tra dự báo vì khu núi có thể có mưa và sương.", "Đi sớm giúp bớt đông và có nhiều thời gian hơn."],
      packing: ["Áo khoác nhẹ, giày đi bộ, áo mưa mỏng.", "Pin dự phòng và nước uống."],
      avoid: ["Không xếp cùng quá nhiều điểm xa trong một ngày.", "Không chủ quan với sương mù nếu cần ảnh view rõ."],
      routeNotes: ["Có thể ở trung tâm Đà Nẵng hoặc khu gần biển Mỹ Khê rồi đi xe lên Bà Nà.", "Nên đặt vé và xe trước vào cao điểm."],
      suggestedStayAreas: ["Da Nang", "Mỹ Khê", "Hải Châu"],
      imageUrl: "/uploads/destinations/da-nang-ba-na.jpg"
    },
    {
      canonicalName: "Đà Lạt",
      aliases: [/da lat/, /ho xuan huong/, /cho dem da lat/, /langbiang/, /tuyen lam/],
      city: "Lam Dong",
      district: "Đà Lạt",
      region: "Đà Lạt, Lâm Đồng",
      category: "Cao nguyên · nghỉ dưỡng · săn ảnh",
      summary: "Đà Lạt là điểm đến cao nguyên ở Lâm Đồng, hợp nghỉ dưỡng, đi cà phê, săn ảnh, chợ đêm và các lịch trình nhẹ quanh hồ, rừng thông, thác hoặc khu ngoại ô.",
      highlights: [
        "Hồ Xuân Hương, chợ đêm Đà Lạt và các quán cà phê view đẹp.",
        "Khu rừng thông, hồ Tuyền Lâm, Langbiang và các điểm săn mây.",
        "Không khí mát, hợp cặp đôi, gia đình hoặc nhóm bạn muốn đi chậm."
      ],
      activities: [
        "Dạo Hồ Xuân Hương, đi chợ đêm và thử món nóng buổi tối.",
        "Đi cà phê view đồi, tham quan hồ Tuyền Lâm hoặc Langbiang.",
        "Nếu đi nhóm gia đình, nên chọn lịch trình ít điểm nhưng đủ thời gian nghỉ.",
        "Nếu muốn săn mây, cần khởi hành rất sớm và kiểm tra thời tiết."
      ],
      visitThisMonth: [
        "Tháng 8 ở Đà Lạt thường có mưa rào, trời mát và có thể có sương.",
        "Nên ưu tiên hoạt động ngoài trời buổi sáng, để chiều/tối cho cà phê, chợ đêm hoặc nghỉ ngơi.",
        "Đường đèo và đường dốc có thể trơn khi mưa, nên tính thêm thời gian di chuyển."
      ],
      packing: [
        "Áo khoác, áo mưa mỏng, giày đi bộ chống trơn.",
        "Đồ giữ ấm nhẹ cho buổi tối, thuốc cá nhân và pin dự phòng.",
        "Túi chống nước cho điện thoại nếu đi săn mây hoặc đi thác."
      ],
      avoid: [
        "Không xếp quá nhiều điểm xa trong một ngày vì dễ mệt và kẹt lịch do mưa.",
        "Không chủ quan khi chạy xe máy lúc đường ướt hoặc sương dày.",
        "Không đặt phòng quá xa trung tâm nếu mục tiêu là đi chợ đêm và ăn uống."
      ],
      routeNotes: [
        "Nếu ưu tiên ăn uống và đi bộ, nên ở gần Hồ Xuân Hương hoặc chợ đêm.",
        "Nếu ưu tiên nghỉ dưỡng yên tĩnh, nên xem khu hồ Tuyền Lâm hoặc rìa trung tâm.",
        "Nên chốt phòng sớm vào cuối tuần vì nhu cầu Đà Lạt thường tăng mạnh."
      ],
      suggestedStayAreas: ["Đà Lạt", "Hồ Xuân Hương", "Tuyền Lâm", "Lam Dong"],
      imageUrl: "/uploads/destinations/sa-pa.jpg"
    },
    {
      canonicalName: "Hà Tiên",
      aliases: [/ha tien/, /mui nai/, /thach dong/, /nui da dung/, /kien giang/],
      city: "Kien Giang",
      district: "Hà Tiên",
      region: "Hà Tiên, Kiên Giang",
      category: "Biển · biên giới · tham quan ngắn ngày",
      summary: "Hà Tiên là thành phố du lịch ven biển của Kiên Giang, phù hợp lịch trình ngắn ngày với biển Mũi Nai, Thạch Động, núi Đá Dựng và các điểm ăn uống địa phương.",
      highlights: [
        "Biển Mũi Nai, Thạch Động và núi Đá Dựng.",
        "Có thể kết hợp Rạch Giá, Phú Quốc hoặc tuyến miền Tây nếu đi nhiều ngày.",
        "Hợp khách thích biển nhẹ, đồ ăn địa phương và lịch trình không quá đông."
      ],
      activities: [
        "Đi Mũi Nai ngắm biển, ăn hải sản và dạo khu trung tâm.",
        "Tham quan Thạch Động, núi Đá Dựng và các điểm văn hóa địa phương.",
        "Nếu đi gia đình, nên chọn khách sạn trung tâm để tiện ăn uống và di chuyển.",
        "Nếu đi tiếp Phú Quốc/Rạch Giá, cần kiểm tra lịch tàu xe trước khi đặt phòng."
      ],
      visitThisMonth: [
        "Tháng 8 là mùa mưa Tây Nam Bộ, biển có thể đổi thời tiết nhanh.",
        "Nên đi các điểm ngoài trời buổi sáng và để lịch dự phòng nếu mưa lớn.",
        "Nếu có kế hoạch tàu/xe nối tuyến, nên kiểm tra trước giờ chạy và tình hình thời tiết."
      ],
      packing: [
        "Áo mưa mỏng, dép/sandal chống trơn, nón và kem chống nắng.",
        "Túi chống nước, thuốc say xe nếu di chuyển dài, tiền mặt nhỏ lẻ.",
        "Trang phục lịch sự nếu ghé điểm tâm linh hoặc di tích."
      ],
      avoid: [
        "Không tắm biển khi thời tiết xấu hoặc có cảnh báo sóng/gió.",
        "Không đặt lịch tàu xe quá sát giờ check-out.",
        "Không chọn phòng quá xa trung tâm nếu không có xe riêng."
      ],
      routeNotes: [
        "Nếu mục tiêu nghỉ ngắn, nên ở trung tâm Hà Tiên hoặc khu gần Mũi Nai.",
        "Nếu nối tuyến Phú Quốc/Rạch Giá, ưu tiên khách sạn thuận đường ra bến xe/bến tàu.",
        "Nên hỏi trước chính sách nhận phòng sớm nếu đến bằng xe đêm."
      ],
      suggestedStayAreas: ["Hà Tiên", "Mũi Nai", "Kien Giang"],
      bookingFallbackCities: ["An Giang", "Can Tho"],
      fallbackBookingNote: "Nếu phòng sát Hà Tiên chưa đủ điều kiện theo bộ lọc, hệ thống sẽ mở rộng sang An Giang hoặc Cần Thơ như phương án dừng chân/tuyến miền Tây.",
      imageUrl: "/uploads/destinations/phu-quoc.jpg"
    },
    {
      canonicalName: "Quy Nhơn",
      aliases: [/quy nhon/, /eo gio/, /bai xep/, /ghenh rang/, /ky co/, /binh dinh/],
      city: "Binh Dinh",
      district: "Quy Nhơn",
      region: "Quy Nhơn, Bình Định",
      category: "Biển · hoang sơ · yên tĩnh",
      summary: "Quy Nhơn là điểm biển ít đông khách hơn Nha Trang hay Đà Nẵng, phù hợp cho chuyến nghỉ yên tĩnh, lặn biển và khám phá bờ biển hoang sơ. Eo Gió, Bãi Xép, Kỳ Co là các điểm nổi bật.",
      highlights: ["Eo Gió và Kỳ Co hoang sơ, ít đông", "Biển Bãi Xép từng xuất hiện trong phim", "Gành Đá Đĩa — cột đá dung nham độc đáo"],
      activities: ["Chèo kayak hoặc lặn biển tại Kỳ Co", "Thăm Gành Đá Đĩa và chụp ảnh", "Ăn hải sản tươi tại chợ Quy Nhơn", "Dạo bờ biển Quy Nhơn buổi sáng"],
      visitThisMonth: ["Mùa hè là thời điểm tốt nhất; tránh tháng 11-12 khi có bão miền Trung.", "Nên đặt phòng sớm vào tháng cao điểm hè."],
      packing: ["Kem chống nắng, kính lặn, dép biển.", "Áo mưa nhẹ nếu đi vào tháng 9-10.", "Tiền mặt vì một số điểm không có ATM."],
      avoid: ["Tránh Kỳ Co khi biển động, thuyền có thể không hoạt động.", "Không để đồ dùng không giám sát ở bãi biển vắng."],
      routeNotes: ["Nên ở trung tâm Quy Nhơn để thuận tiện đi các điểm quanh thành phố.", "Có thể bay thẳng vào sân bay Phù Cát (cách trung tâm ~30km)."],
      suggestedStayAreas: ["Quy Nhơn", "Binh Dinh"],
      imageUrl: "/uploads/destinations/phu-quoc.jpg"
    },
    {
      canonicalName: "Phú Yên",
      aliases: [/phu yen/, /ganh da dia/, /vung ro/, /tuy hoa/, /mui dien/, /o loan/],
      city: "Phu Yen",
      district: "Tuy Hòa",
      region: "Tuy Hòa, Phú Yên",
      category: "Biển · đá · yên bình",
      summary: "Phú Yên nổi tiếng với Gành Đá Đĩa, Mũi Điện (cực Đông), và các bãi biển vắng. Điểm đến hợp cho du lịch chậm, nhiếp ảnh thiên nhiên và nghỉ dưỡng yên tĩnh.",
      highlights: ["Gành Đá Đĩa — kỳ quan địa chất basalt độc đáo", "Mũi Điện — điểm cực Đông Việt Nam đón bình minh sớm nhất", "Vũng Rô và Đầm Ô Loan — cảnh sắc ven biển thanh bình"],
      activities: ["Chụp ảnh Gành Đá Đĩa lúc bình minh", "Leo Mũi Điện ngắm bình minh cực Đông", "Kayak trên Vũng Rô", "Ăn hải sản tươi tại Tuy Hòa"],
      visitThisMonth: ["Tháng 1-8 là mùa đẹp nhất; tháng 9-12 có mưa bão miền Trung.", "Đi Gành Đá Đĩa sáng sớm để tránh đông và có ánh sáng đẹp."],
      packing: ["Giày chống trơn để leo đá, kem chống nắng, áo khoác nhẹ sáng sớm.", "Máy ảnh hoặc điện thoại chụp ảnh tốt."],
      avoid: ["Không đứng ở mép đá khi sóng lớn.", "Tránh đi một mình vào buổi tối ở bờ biển vắng."],
      routeNotes: ["Nên ở trung tâm Tuy Hòa để thuận đi các điểm.", "Bay vào sân bay Tuy Hòa hoặc đi tàu từ Hà Nội/TP.HCM."],
      suggestedStayAreas: ["Tuy Hòa", "Phu Yen"],
      imageUrl: "/uploads/destinations/da-nang-ba-na.jpg"
    },
    {
      canonicalName: "Huế",
      aliases: [/(?<!nguyen )\bhue\b/, /kinh thanh hue/, /dai noi/, /lang tu duc/, /cho dong ba/, /thien mu/, /ngu hanh/],
      city: "Hue",
      district: "Thành phố Huế",
      region: "Huế, Thừa Thiên Huế",
      category: "Di sản · văn hóa · ẩm thực",
      summary: "Huế là cố đô triều Nguyễn, nổi bật với Kinh thành, lăng tẩm, chùa Thiên Mụ và ẩm thực cung đình tinh tế. Phù hợp cho chuyến du lịch văn hóa, lịch sử và khám phá ẩm thực.",
      highlights: ["Đại Nội và Kinh thành Huế — di sản UNESCO", "Lăng Tự Đức, Khải Định, Minh Mạng", "Chùa Thiên Mụ bên dòng sông Hương", "Chợ Đông Ba và ẩm thực cung đình"],
      activities: ["Tham quan Đại Nội và Kinh thành", "Đi thuyền trên sông Hương buổi chiều", "Thử bún bò Huế, cơm hến, bánh khoái", "Ghé các lăng tẩm theo hành trình vòng ngoài"],
      visitThisMonth: ["Tháng 2-8 là mùa đẹp; tháng 9-12 mưa nhiều, nên chuẩn bị áo mưa.", "Tháng 4-5 festival Huế nếu có (kiểm tra lịch hàng năm)."],
      packing: ["Giày đi bộ thoải mái, áo mưa nhẹ, trang phục lịch sự khi vào cung/chùa.", "Nón lá Huế có thể mua làm quà lưu niệm."],
      avoid: ["Không mặc hở hang khi vào khu di tích và chùa.", "Tránh đi lăng tẩm quá nhiều điểm trong một ngày vì mệt."],
      routeNotes: ["Nên ở gần sông Hương hoặc trung tâm để thuận tiện đi bộ.", "Có thể kết hợp Đà Nẵng và Hội An trong cùng hành trình miền Trung."],
      suggestedStayAreas: ["Huế", "Thua Thien Hue"],
      imageUrl: "/uploads/destinations/da-nang-ba-na.jpg"
    },
    {
      canonicalName: "Mũi Né Phan Thiết",
      aliases: [/phan thiet/, /mui ne/, /doi cat/, /suoi tien/, /binh thuan/],
      city: "Binh Thuan",
      district: "Mũi Né",
      region: "Mũi Né, Phan Thiết, Bình Thuận",
      category: "Biển · resort · đồi cát",
      summary: "Mũi Né nổi tiếng với đồi cát đỏ/trắng, kite surfing và các resort ven biển. Cách TP.HCM khoảng 200km, dễ đến bằng xe buýt giường nằm hoặc xe riêng.",
      highlights: ["Đồi cát đỏ và trắng — cảnh tượng hiếm có ở Việt Nam", "Kite surfing — thiên đường lướt diều", "Bãi biển resort dài và nhiều lựa chọn lưu trú"],
      activities: ["Trượt cát và chụp ảnh đồi cát lúc bình minh", "Thử kite surfing hoặc windsurf", "Dạo chợ cá Mũi Né sáng sớm", "Thư giãn ở pool resort buổi chiều"],
      visitThisMonth: ["Tháng 11-4 là mùa khô và gió mạnh — lý tưởng cho kite surfing.", "Tháng 5-10 mưa hơn nhưng vẫn ổn cho resort nghỉ dưỡng."],
      packing: ["Kem chống nắng SPF cao, kính mát, dép biển.", "Áo gió nhẹ cho buổi sáng sớm đi cát."],
      avoid: ["Không lên đồi cát giữa trưa nắng gắt.", "Kiểm tra giờ hoạt động thuê xe ATV trước khi đi."],
      routeNotes: ["Nên ở khu resort dọc đường Nguyễn Đình Chiểu để gần biển và tiện ăn uống.", "Từ TP.HCM có xe buýt giường nằm Phuong Trang chạy đêm rất tiện."],
      suggestedStayAreas: ["Mũi Né", "Phan Thiết", "Binh Thuan"],
      imageUrl: "/uploads/destinations/phu-quoc.jpg"
    }
  ];

  async buildConciergeResponse(rawInput: unknown, user?: SessionUser | null) {
    const rawParsed = aiConciergeSchema.parse(rawInput);
    const originalMessage = rawParsed.message;
    const expandedMessage = expandVietnameseChatShorthand(originalMessage);
    const input = { ...rawParsed, message: expandedMessage };
    const routing = { prediction: predictIntent(input.message), used: false };
    const serviceRequests = await this.resolveServiceRequests(input.message, input.services ?? []);
    const [response, semantic] = await Promise.all([
      this.buildConciergeAnswer(input, user, routing, serviceRequests),
      semanticShadow.predict(input.message)
    ]);
    const groupBooking = response.intent === "booking"
      ? this.extractGroupBookingHint(input.message, response.extracted_filters)
      : null;
    return {
      ...response,
      message: originalMessage,
      ...(groupBooking ? { group_booking: groupBooking } : {}),
      service_requests: serviceRequests.items,
      service_requests_added: serviceRequests.added,
      service_requests_changed: serviceRequests.changed,
      nlu: {
        mode: intentModelMode(),
        source: routing.used ? "trained-model" : "rules-or-context",
        model_version: routing.prediction?.modelVersion ?? null,
        predicted_intent: routing.prediction?.label ?? null,
        probability: routing.prediction?.probability ?? null,
        accepted: routing.prediction?.accepted ?? false,
        calibrated: false,
        semantic_shadow: {
          mode: semanticShadow.status().mode,
          model_version: semantic?.modelVersion ?? null,
          predicted_intent: semantic?.label ?? null,
          probability: semantic?.probability ?? null,
          accepted: semantic?.accepted ?? false,
          applied: false,
          calibration: "temperature-scaling; limited held-out calibration data"
        }
      }
    };
  }

  private async buildConciergeAnswer(
    input: z.infer<typeof aiConciergeSchema>,
    user: SessionUser | null | undefined,
    routing: { prediction: IntentPrediction | null; used: boolean },
    serviceRequests: Awaited<ReturnType<AIService["resolveServiceRequests"]>> = { items: [], added: [], changed: false }
  ) {
    const learned = intentModelMode() === "on" && routing.prediction?.accepted ? routing.prediction.label : null;
    const conversation = conversationalReply(input.message, input.filters);
    if (conversation) {
      return {
        message: input.message,
        intent: "conversation",
        conversation_kind: conversation.kind,
        requires_location: false,
        answer: { title: "", body: conversation.text, bullets: [] },
        recommendations: null,
        extracted_filters: conversation.resetContext ? {} : conversation.kind === "inspiration"
          ? { ...input.filters, hotel_city: "", dia_diem: "", hotel_district: "", hotel_name: "", user_lat: 0, user_lng: 0, view_phong: "", loai_luu_tru: "" }
          : (input.filters ?? {}),
        dialogue_context: conversation.resetContext ? { topic: "other", excluded_room_ids: [] }
          : conversation.kind === "inspiration" ? { topic: "destination", excluded_room_ids: [] } : input.dialogue_context,
        context_cards: [], quick_actions: [], follow_up_prompts: conversation.suggestions
      };
    }
    let alternative = alternativeRequest(input.message, input.dialogue_context);
    if (!alternative && (learned === "room_alternative" || learned === "destination_alternative")) {
      alternative = learned === "room_alternative" ? "room" : "destination";
      routing.used = true;
    }
    if (alternative === "clarify") {
      return {
        message: input.message, intent: "conversation", requires_location: false,
        answer: { title: "", body: "Bạn muốn xem phòng khác hay đổi sang điểm đến khác?", bullets: [] },
        extracted_filters: input.filters ?? {},
        dialogue_context: { ...input.dialogue_context, topic: "clarification" },
        recommendations: null, context_cards: [], quick_actions: [],
        follow_up_prompts: ["Phòng khác", "Điểm đến khác"]
      };
    }
    const excludedIds = alternative === "room" ? excludedRoomIds(input.dialogue_context) : [];
    const correctionSegments = splitSelfCorrectionSegments(input.message);
    const latestUtteranceSegment = correctionSegments[correctionSegments.length - 1] || input.message;
    const namedRegion = pickLatestSegmentMatch(
      correctionSegments,
      (seg) => matchBookingRegion(seg) || matchRealisticHotelInText(seg)?.hotelName || null
    );
    const nearbyRule = isNearbyRequest(latestUtteranceSegment);
    const nearbyRequest = (nearbyRule || learned === "nearby") && !namedRegion;
    if (nearbyRequest && !nearbyRule) routing.used = true;
    const continuesNearby = alternative === "room" && !namedRegion && input.filters?.user_lat && input.filters?.user_lng;
    if ((nearbyRequest || continuesNearby) && !isFreshLocation(input.location)) {
      return {
        message: input.message,
        intent: "booking",
        requires_location: true,
        answer: { title: "Bạn đang ở đâu?", body: "Cho phép định vị hoặc nhập khu vực bạn muốn tìm khách sạn.", bullets: [] },
        recommendations: null,
        dialogue_context: input.dialogue_context,
        extracted_filters: { ...(input.filters || {}), dia_diem: "", hotel_city: "", hotel_district: "", hotel_name: "", user_lat: 0, user_lng: 0 },
        context_cards: [], quick_actions: [], follow_up_prompts: []
      };
    }
    if (alternative === "room" && input.dialogue_context?.excluded_room_ids.length === 50) {
      return {
        message: input.message, intent: "conversation", requires_location: false,
        answer: { title: "", body: "Mình đã duyệt nhiều lựa chọn theo yêu cầu này. Bạn muốn đổi điểm đến hay bắt đầu tìm lại?", bullets: [] },
        extracted_filters: input.filters ?? {}, dialogue_context: input.dialogue_context,
        recommendations: null, context_cards: [], quick_actions: [], follow_up_prompts: ["Điểm đến khác", "Bắt đầu lại"]
      };
    }
    const extractedFilters = await this.extractFiltersFromMessage(input.message);
    if (
      !extractedFilters.ngay_nhan &&
      (Boolean(
        input.filters?.hotel_city ||
          input.filters?.dia_diem ||
          input.filters?.ngay_nhan ||
          input.filters?.so_khach ||
          extractedFilters.hotel_city ||
          extractedFilters.dia_diem ||
          extractedFilters.so_khach
      ) ||
        input.dialogue_context?.topic === "booking" ||
        Boolean(input.dialogue_context?.last_room_id))
    ) {
      const ctxRange = parseVietnameseDateRange(input.message, dayjs(), { allowContextualBareRange: true });
      if (ctxRange) {
        extractedFilters.ngay_nhan = ctxRange.checkin;
        extractedFilters.ngay_tra = ctxRange.checkout || dayjs(ctxRange.checkin).add(1, "day").format("YYYY-MM-DD");
      }
    }
    let question = alternative === "destination" ? "change_destination" as const : travelQuestion(input.message);
    if (!question && (learned === "packing" || learned === "itinerary")) {
      question = learned;
      routing.used = true;
    }
    if (question === "change_destination") {
      const previous = input.filters ?? {};
      const changedCity = (extractedFilters.hotel_city
        && this.normalizeForAi(extractedFilters.hotel_city) !== this.normalizeForAi(previous.hotel_city || ""))
        || (extractedFilters.hotel_name
        && this.normalizeForAi(extractedFilters.hotel_name) !== this.normalizeForAi(previous.hotel_name || ""));
      // A named replacement wins; a rejected destination must not be searched again.
      if (!changedCity) {
        return {
          message: input.message, intent: "travel_guidance", requires_location: false,
          answer: { title: "Mình đổi địa điểm nhé", body: "Bạn muốn tìm khu khác trong cùng thành phố hay chuyển sang tỉnh/thành khác?", bullets: [] },
          extracted_filters: { ...previous, dia_diem: "", hotel_district: "", hotel_name: "", user_lat: 0, user_lng: 0, view_phong: "", loai_luu_tru: "" },
          dialogue_context: { topic: "clarification", excluded_room_ids: [] },
          recommendations: null, context_cards: [], quick_actions: [],
          follow_up_prompts: previous.hotel_city ? [`Tìm phòng ở trung tâm ${previous.hotel_city}`, "Mình chưa biết đi đâu"] : ["Mình chưa biết đi đâu"]
        };
      }
    }
    const rawPrev = input.filters ?? {};
    const todayFloor = dayjs().startOf("day");
    const prevCi = rawPrev.ngay_nhan ? dayjs(rawPrev.ngay_nhan).startOf("day") : null;
    const prevCo = rawPrev.ngay_tra ? dayjs(rawPrev.ngay_tra).startOf("day") : null;
    const prevDatesValid = Boolean(
      prevCi && prevCo && prevCi.isValid() && prevCo.isValid() && !prevCi.isBefore(todayFloor, "day") && prevCo.isAfter(prevCi, "day")
    );
    const durationWordMap: Record<string, number> = {
      mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10
    };
    const normMsgClean = this.normalizeForAi(input.message);
    const durationOnlyText = normMsgClean.replace(
      /\b(?:\d+(?:[.,]\d+)?|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\s*(?:trieu|tr|cu|k|nghin|ngan|canh|xi|vnd|dong|d)\s*(?:\/|mot|1|moi)?\s*(?:dem|ngay)\b/g,
      " "
    );
    // Elliptical bare guest count reply (e.g. "3", "ba", "4 nhé") when destination/dates exist without guest count yet
    if (
      !extractedFilters.so_khach &&
      !extractedFilters.hotel_city &&
      !extractedFilters.dia_diem &&
      !extractedFilters.gia_goi_y &&
      !extractedFilters.gia_den &&
      !extractedFilters.ngay_nhan
    ) {
      const bareGuestM = normMsgClean.trim().match(
        /^(?:khoang|tam|co|chac|di|o|la|thanh)?\s*(\d{1,2}|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|muoi)\s*(?:nhe|nha|a|thoi)?$/
      );
      if (
        bareGuestM &&
        ((Boolean(rawPrev.hotel_city || rawPrev.dia_diem || rawPrev.ngay_nhan) && !Number(rawPrev.so_khach)) ||
          input.dialogue_context?.topic === "clarification")
      ) {
        const parsedBare = /^\d+$/.test(bareGuestM[1]) ? Number(bareGuestM[1]) : (durationWordMap[bareGuestM[1]] || 0);
        if (parsedBare >= 1 && parsedBare <= 20) {
          extractedFilters.so_khach = parsedBare;
        }
      }
    }
    const hasNewBudget = Boolean(extractedFilters.gia_goi_y || extractedFilters.gia_tu || extractedFilters.gia_den);
    let hasNewDates = Boolean(extractedFilters.ngay_nhan || extractedFilters.ngay_tra);
    const explicitDurationM = !hasNewDates
      ? (durationOnlyText.match(/\b(?:di|o|luu tru|thue|dat|doi sang|doi thanh|chuyen sang)\s*(\d+|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|muoi)\s*(dem|ngay)\b/) ||
         durationOnlyText.trim().match(/^(\d+|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|muoi)\s*(dem|ngay)(?:\s+(?:nhe|nha|a|thoi))?$/))
      : null;
    const explicitDurationNights = explicitDurationM
      ? (/^\d+$/.test(explicitDurationM[1]) ? Number(explicitDurationM[1]) : (durationWordMap[explicitDurationM[1]] || 0))
      : 0;
    if (!hasNewDates && !prevDatesValid && explicitDurationNights > 0 && explicitDurationNights <= 30) {
      const autoCi = todayFloor.add(1, "day");
      extractedFilters.ngay_nhan = autoCi.format("YYYY-MM-DD");
      extractedFilters.ngay_tra = autoCi.add(explicitDurationNights, "day").format("YYYY-MM-DD");
      hasNewDates = true;
    }
    const sanitizedPrev: Partial<SearchBookingInput> = {
      ...rawPrev,
      ngay_nhan: !hasNewDates && prevDatesValid ? rawPrev.ngay_nhan : "",
      ngay_tra: !hasNewDates && prevDatesValid
        ? (explicitDurationNights > 0 && prevCi ? prevCi.add(explicitDurationNights, "day").format("YYYY-MM-DD") : rawPrev.ngay_tra)
        : "",
      gia_goi_y: !hasNewBudget && Number(rawPrev.gia_goi_y || 0) >= 1000 ? Number(rawPrev.gia_goi_y) : 0,
      gia_den: !hasNewBudget && Number(rawPrev.gia_den || 0) >= 1000 ? Number(rawPrev.gia_den) : 0,
      gia_tu: !hasNewBudget && Number(rawPrev.gia_tu || 0) >= 1000 ? Number(rawPrev.gia_tu) : 0
    };
    const locationAwareFilters = this.resetStaleLocationContext(sanitizedPrev, extractedFilters);
    const mergedFilters = searchBookingSchema.parse(this.applyConversationalRefinement(input.message, {
      ...sanitizedPrev,
      ...locationAwareFilters
    }, Boolean(input.filters)));
    if (mergedFilters.gia_tu > 0 && mergedFilters.gia_den > 0 && mergedFilters.gia_tu > mergedFilters.gia_den) {
      if (extractedFilters.gia_den && !extractedFilters.gia_tu) mergedFilters.gia_tu = 0;
      else if (extractedFilters.gia_tu && !extractedFilters.gia_den) mergedFilters.gia_den = 0;
      else {
        const lo = Math.min(mergedFilters.gia_tu, mergedFilters.gia_den);
        const hi = Math.max(mergedFilters.gia_tu, mergedFilters.gia_den);
        mergedFilters.gia_tu = lo;
        mergedFilters.gia_den = hi;
      }
    }

    if (nearbyRequest && input.location) {
      Object.assign(mergedFilters, {
        dia_diem: "", hotel_city: "", hotel_district: "", hotel_name: "", view_phong: extractedFilters.view_phong || "",
        user_lat: input.location.latitude, user_lng: input.location.longitude, sort_by: "distance"
      });
    } else if (extractedFilters.dia_diem || extractedFilters.hotel_city || !isFreshLocation(input.location)) {
      mergedFilters.user_lat = 0;
      mergedFilters.user_lng = 0;
    } else if (input.location && input.filters?.user_lat && input.filters?.user_lng) {
      mergedFilters.user_lat = input.location.latitude;
      mergedFilters.user_lng = input.location.longitude;
    }

    if (question === "attractions") {
      const place = mergedFilters.dia_diem || mergedFilters.hotel_city;
      const destinations = place ? await this.findDestinations(input.message, mergedFilters) : [];
      return {
        message: input.message, intent: "travel_guidance", requires_location: false,
        answer: {
          title: place ? `Điểm tham quan ở ${place}` : "Bạn muốn khám phá ở đâu?",
          body: destinations.length ? "Một vài điểm tham quan trong dữ liệu du lịch của Bento:"
            : place ? "Mình chưa có đủ thông tin tham quan tại khu vực này. Bạn muốn tìm hiểu điểm cụ thể nào?" : "Bạn cho mình biết tỉnh/thành hoặc khu vực muốn tham quan nhé.",
          bullets: destinations.map(item => `${item.name}${item.summary ? `: ${item.summary}` : ""}`)
        },
        extracted_filters: mergedFilters, recommendations: null, context_cards: [], quick_actions: [],
        dialogue_context: { topic: "destination", excluded_room_ids: [] },
        follow_up_prompts: place ? [`Tìm phòng ở ${place}`, `Lập lịch trình 1 ngày ở ${place}`] : []
      };
    }

    if (question === "weather") {
      const insight = this.findDestinationInsight(input.message, mergedFilters);
      const regional = getRegionalSeasonGuide(input.message, insight?.canonicalName || mergedFilters.dia_diem || mergedFilters.hotel_city || "");
      const place = insight?.canonicalName || regional?.place || mergedFilters.dia_diem || mergedFilters.hotel_city;
      const seasonBullets = [
        ...(insight?.visitThisMonth || regional?.notes || [
          "Mùa khô thường thuận lợi nhất cho hoạt động biển và tham quan ngoài trời; mùa mưa nên ưu tiên lịch trình linh hoạt buổi sáng."
        ]),
        `Chuẩn bị: ${(insight?.packing?.[0] || "Mang trang phục thoáng nhẹ, ô/áo mưa gấp gọn và kiểm tra dự báo khí tượng sát ngày khởi hành.")}`
      ].slice(0, 3);
      return {
        message: input.message,
        intent: "travel_guidance",
        requires_location: false,
        answer: {
          title: place ? `Đặc điểm mùa & thời tiết tham khảo tại ${place}` : "Tư vấn thời điểm du lịch",
          body: place
            ? `Dưới đây là đặc trưng khí hậu theo mùa tại ${place} trong cẩm nang du lịch Bento (bạn nên xem thêm dự báo thời tiết 3–5 ngày trước giờ khởi hành):`
            : "Bạn cho mình biết điểm đến dự định đi (VD: Đà Nẵng, Phú Quốc, Đà Lạt) để mình tư vấn mùa đẹp và lưu ý thời tiết sát nhất nhé!",
          bullets: place ? seasonBullets : []
        },
        extracted_filters: mergedFilters,
        recommendations: null,
        context_cards: [],
        quick_actions: place ? [{ label: `Tìm phòng ở ${place}`, href: this.buildBookingSearchHref(mergedFilters), primary: true }] : [],
        dialogue_context: { topic: "destination", excluded_room_ids: [] },
        follow_up_prompts: place ? [`Tìm phòng ở ${place}`, `Đi ${place} cần mang gì?`] : ["Đà Nẵng mùa nào đẹp?", "Phú Quốc tháng 12 thời tiết thế nào?"]
      };
    }

    if (question === "packing" || question === "itinerary") {
      const insight = this.findDestinationInsight(input.message, mergedFilters);
      const place = insight?.canonicalName || mergedFilters.dia_diem || mergedFilters.hotel_city;
      const packing = insight?.packing || ["Giấy tờ tùy thân, đồ dùng cá nhân, thuốc đang sử dụng và pin dự phòng.", "Giày đi bộ, nước uống và áo mưa gọn."];
      const avoid = insight?.avoid || ["Tránh xếp lịch quá dày; xác nhận giờ mở cửa và chi phí với nơi cung cấp dịch vụ."];
      const bullets = !place ? [] : question === "packing"
        ? [`Mang theo: ${packing.slice(0, 2).join(" ")}`, `Lưu ý: ${avoid.slice(0, 2).join(" ")}`]
        : [
            `Buổi sáng: ${insight?.activities[0] || "Ăn sáng, chọn một điểm tham quan gần nơi ở."}`,
            `Buổi trưa: ${insight?.activities[1] || "Ăn trưa và dành thời gian nghỉ ngơi."}`,
            `Buổi chiều: ${insight?.activities[2] || "Dạo quanh khu lưu trú, trở về trước giờ di chuyển tiếp."}`,
            "Buổi tối: Ăn tối gần nơi ở, nghỉ ngơi hoặc đi dạo tùy sức khỏe."
          ];
      return {
        message: input.message, intent: "travel_guidance", requires_location: false,
        answer: {
          title: question === "packing" ? `Chuẩn bị${place ? ` cho ${place}` : " chuyến đi"}` : `Lịch trình tham khảo${place ? ` tại ${place}` : ""}`,
          body: !place ? "Bạn muốn đi đâu để mình gợi ý sát hơn?" : question === "packing"
            ? "Đây là gợi ý chung, chưa phải dự báo thời tiết cho ngày bạn đi."
            : "Gợi ý một ngày, có thể điều chỉnh theo giờ xuất phát. Hãy kiểm tra thời tiết, giờ hoạt động và phương tiện trước khi đi.",
          bullets
        },
        extracted_filters: mergedFilters, recommendations: null, context_cards: [], quick_actions: [],
        dialogue_context: { topic: question, excluded_room_ids: [] },
        follow_up_prompts: place ? [question === "packing" ? `Lập lịch trình 1 ngày ở ${place}` : `Đi ${place} cần mang gì?`] : []
      };
    }

    const policyFaq = matchHotelPolicyFaq(input.message);
    if (policyFaq) {
      await this.logApiRequest("/api/ai/concierge", "POST", user?.maTaiKhoan ?? null, 200);
      return {
        message: input.message,
        intent: policyFaq.mappedIntent,
        requires_location: false,
        answer: {
          title: policyFaq.title,
          body: policyFaq.body,
          bullets: policyFaq.bullets
        },
        faq: { topic: policyFaq.topic, answer: policyFaq.body },
        extracted_filters: mergedFilters,
        recommendations: null,
        context_cards: [],
        quick_actions: [
          { label: "Tìm phòng phù hợp", href: this.buildBookingSearchHref(mergedFilters), primary: true },
          { label: "Gửi câu hỏi CSKH", href: "/feedback/new?mode=advisory" }
        ],
        dialogue_context: input.dialogue_context ?? { topic: "other", excluded_room_ids: [] },
        follow_up_prompts: policyFaq.followUpPrompts
      };
    }

    const requestedRoomFields = detectRequestedRoomFields(input.message);
    if (requestedRoomFields.length > 0 && !policyFaq) {
      let targetRoom: RoomFieldData | null = null;
      const activeRoomId = Number(input.dialogue_context?.last_room_id || 0);
      if (activeRoomId > 0 && !extractedFilters.hotel_city && !extractedFilters.dia_diem) {
        const dbRoom = await this.bookingService.getRoomById(activeRoomId).catch(() => null);
        if (dbRoom) {
          const [nearRes, activePromos, mem] = await Promise.all([
            query<{ nearbyPlaceName: string; nearbyDistanceKm: string | number | null; nearbyTravelMinutes: number | null }>(
              `SELECT dd.tendiadiem AS "nearbyPlaceName", ksd.khoangcachkm AS "nearbyDistanceKm", ksd.thoigiandichuyenphut AS "nearbyTravelMinutes"
               FROM khachsan_diadiem ksd
               INNER JOIN diadiemdulich dd ON dd.madiadiem = ksd.madiadiem
               WHERE ksd.makhachsan = $1
               ORDER BY ksd.khoangcachkm ASC NULLS LAST
               LIMIT 1`,
              [Number(dbRoom.maKhachSan)]
            ).catch(() => ({ rows: [] })),
            this.bookingService.getActivePromotions().catch(() => []),
            this.loadCustomerMemory(user?.maKhachHang ?? null)
          ]);
          const nearRow = nearRes.rows[0];
          const nearKm = nearRow?.nearbyDistanceKm != null ? Number(nearRow.nearbyDistanceKm) : NaN;
          const nearDistLabel = Number.isFinite(nearKm) && nearKm > 0
            ? (nearKm < 1 ? `${Math.round(nearKm * 1000)} m` : `${nearKm.toFixed(1)} km`)
            : "";
          const nearTimeLabel = Number(nearRow?.nearbyTravelMinutes || 0) > 0 ? `${Number(nearRow.nearbyTravelMinutes)} phút` : "";
          const dummyScored = activePromos.length
            ? this.scoreRoom(
                dbRoom,
                mergedFilters,
                mem,
                this.buildDecisionProfile(mergedFilters, mem, input.message, true),
                activePromos
              )
            : null;
          targetRoom = {
            ...dbRoom,
            nearbyPlaceName: nearRow?.nearbyPlaceName || null,
            nearbyDistanceLabel: nearDistLabel || null,
            nearbyTravelTimeLabel: nearTimeLabel || null,
            deal: dummyScored?.recommendation?.deal || null
          };
        }
      } else if (mergedFilters.hotel_city || mergedFilters.dia_diem) {
        const recSnap = await this.recommendRooms(mergedFilters, user ?? null, {
          message: input.message,
          hasContext: Boolean(input.filters),
          allowRelaxation: true
        }).catch(() => null);
        if (recSnap?.top_pick) {
          targetRoom = {
            ...recSnap.top_pick,
            deal: recSnap.top_pick.recommendation?.deal || null
          };
        }
      }

      const fieldReply = buildRoomFieldAnswer(targetRoom, requestedRoomFields, input.message, mergedFilters);
      const fieldQuickActions: AIQuickAction[] = [];
      if (targetRoom?.id) {
        fieldQuickActions.push({
          label: "Đặt ngay phòng này",
          href: `/booking/rooms/${targetRoom.id}`,
          primary: true
        });
        if (fieldReply.directionsUrl) {
          fieldQuickActions.push({
            label: "Xem bản đồ chỉ đường ↗",
            href: fieldReply.directionsUrl
          });
        } else {
          fieldQuickActions.push({
            label: "Xem chi tiết phòng",
            href: `/booking/rooms/${targetRoom.id}/detail`
          });
        }
      }
      await this.logApiRequest("/api/ai/concierge", "POST", user?.maTaiKhoan ?? null, 200);
      return {
        message: input.message,
        intent: "conversation",
        requires_location: false,
        answer: {
          title: fieldReply.title,
          body: fieldReply.body,
          bullets: fieldReply.bullets
        },
        extracted_filters: mergedFilters,
        recommendations: null,
        context_cards: [],
        quick_actions: fieldQuickActions,
        dialogue_context: {
          topic: targetRoom?.id ? "booking" : (input.dialogue_context?.topic ?? "other"),
          last_room_id: targetRoom?.id ? Number(targetRoom.id) : (input.dialogue_context?.last_room_id ?? null),
          excluded_room_ids: input.dialogue_context?.excluded_room_ids ?? []
        },
        follow_up_prompts: targetRoom?.id
          ? ["Địa chỉ ở đâu?", "Diện tích và loại giường?", "Tối đa mấy người?"].filter((p) => this.normalizeForAi(p) !== this.normalizeForAi(input.message)).slice(0, 2)
          : ["Tìm phòng Đà Nẵng", "Tìm phòng Vũng Tàu"]
      };
    }

    let intent = nearbyRequest || alternative === "room" ? "booking" : this.detectIntent(input.message, extractedFilters);
    // Keep explicit policy/context routes; learned NLU handles general or broad room matches.
    const tripBooking = intent === "booking" && Boolean(extractedFilters.ngay_nhan || extractedFilters.hotel_city || extractedFilters.dia_diem);
    if (!nearbyRequest && alternative !== "room" && learned && !(tripBooking && learned !== "booking")
      && ["booking", "checkin", "checkout", "payment", "refund", "service", "account"].includes(learned)
      && (intent === "general" || intent === "booking" || intent === learned)) {
      intent = learned as AIIntent;
      routing.used = true;
    }
    // "thêm thuê xe máy" / "bỏ đưa đón" while booking: keep the room card so "Đặt ngay" carries the new services.
    const hasPriorBookingSlots = Boolean(
      rawPrev.hotel_city ||
      rawPrev.dia_diem ||
      rawPrev.ngay_nhan ||
      Number(rawPrev.so_khach || 0) > 0 ||
      Number(rawPrev.gia_den || 0) > 0 ||
      Number(rawPrev.gia_goi_y || 0) > 0 ||
      (rawPrev.user_lat && rawPrev.user_lng)
    );
    const bookingContext =
      ((input.dialogue_context?.topic === "booking" || hasPriorBookingSlots) &&
        Boolean(mergedFilters.hotel_city || mergedFilters.dia_diem || mergedFilters.ngay_nhan)) ||
      Boolean(input.dialogue_context?.last_room_id);
    const providedContact = this.hasProvidedGuestContactInfo(input.message);
    const removingServicesOnly = isServiceRemovalUtterance(input.message);
    const addingOrUpdatingServices = serviceRequests.added.length > 0 || serviceRequests.changed;
    const requestedRoomCode = this.extractRequestedRoomCode(input.message);
    const normalizedMessage = ` ${this.normalizeForAi(input.message).replace(/[^a-z0-9]+/g, " ")} `;
    const normTrimmed = normMsgClean.trim();
    const hasBookConfirmVerb = /\b(dat|book|chot|lay|chon|giu\s*cho|giu|thue)\b/.test(normTrimmed);
    const hasCurrentRoomTarget =
      /\b(?:(?:cai|can|chiec)\s+)?(?:phong|can|villa|biet\s+thu|resort|homestay|penthouse|cho)\s+(?:nay|do|day|vua\s+roi|vua\s+goi\s+y|goi\s+y|de\s+xuat|dang\s+xem|tren)\b/.test(normTrimmed) ||
      /\b(?:cai|can)\s+(?:nay|do|day)\b/.test(normTrimmed);
    const hasImmediateBookCue =
      /\b(dat\s+ngay|dat\s+luon|chot\s+luon|chot\s+ngay|chot\s+don|chot\s+phong|ngay\s+lap\s+tuc|tien\s+hanh\s+dat|mo\s+(?:form|bieu\s+mau)\s+dat)\b/.test(normTrimmed) ||
      (hasBookConfirmVerb && /\b(ngay|ngay\s+lap\s+tuc|luon|lien)\b/.test(normTrimmed));
    const isDirectBookConfirmation =
      (hasPriorBookingSlots || Boolean(input.dialogue_context?.last_room_id)) &&
      !extractedFilters.hotel_city &&
      !extractedFilters.dia_diem &&
      !extractedFilters.ngay_nhan &&
      !extractedFilters.so_khach &&
      !alternative &&
      !input.message.trim().endsWith("?") &&
      !/\bđừng\b/iu.test(input.message) &&
      !/\b(khong|ko|chua|dung\s+(?:dat|book|chot)|huy|bo|phong\s+khac|doi\s+phong|re\s+hon|mem\s+hon|thap\s+hon|cao\s+cap|so\s+sanh|dia\s+chi|o\s+dau|bao\s+nhieu|dich\s+vu|an\s+sang|buffet|tour|khuyen\s+mai)\b/.test(normTrimmed) &&
      ((hasBookConfirmVerb && (hasCurrentRoomTarget || hasImmediateBookCue)) ||
        /\b(?:(?:chuyen\s+sang|sang|vao)\s+(?:buoc\s+)?dien\s+thong\s+tin|xac\s+nhan\s+giu\s+cho)\b/.test(normTrimmed) ||
        /^(?:(?:u|uh|ok|oke|oki|vang|da|dong\s+y|dung\s+roi|ung\s+y\s+roi|vay|thoi)\s+)*(?:(?:cho\s+(?:toi|minh|anh|chi|em)|(?:toi|minh|anh|chi|em)\s+(?:muon|can|dong\s+y|se|chot))\s+)?(?:dat|book|chot|lay|chon|giu\s+cho)(?:\s+(?:phong|can|villa|resort|homestay))?(?:\s+(?:nay|do|day))?(?:\s+(?:cho|giup|ho)\s+(?:toi|minh|anh|chi|em))?(?:\s+(?:di|luon|ngay|lien|nhe|nha|a|voi))*$/.test(normTrimmed));
    if (isDirectBookConfirmation) {
      intent = "booking";
    }
    const isServiceQuestionText =
      input.message.trim().endsWith("?") ||
      / (co nhung dich vu|co dich vu gi|co dich vu nao|dich vu bo sung nao|nhung dich vu nao|danh sach dich vu) /.test(normalizedMessage);
    if (isServiceQuestionText && (hasPriorBookingSlots || input.dialogue_context?.last_room_id)) {
      // Casual "khách sạn có dịch vụ bổ sung nào?" refers to the currently viewed property (Villa/Resort/Homestay/Hotel), not a filter change to HOTEL!
      mergedFilters.loai_luu_tru = String(rawPrev.loai_luu_tru || "");
      mergedFilters.loai_phong = String(rawPrev.loai_phong || "");
    }
    const explicitUnmatchedServiceOrder =
      !addingOrUpdatingServices &&
      !removingServicesOnly &&
      !isServiceQuestionText &&
      /\b(?:them|dat|chon|lay|kem|order|goi)\s+(?:(?:\d{1,2}|mot|hai|ba|bon|nam)\s+(?:suat|xuat|phan|lan|chiec|goi)\s+)?(?:dich\s*vu|dv)\b/.test(
        normMsgClean
      );
    if (
      (intent === "service" || addingOrUpdatingServices || explicitUnmatchedServiceOrder) &&
      bookingContext &&
      !isServiceQuestionText &&
      (addingOrUpdatingServices ||
        explicitUnmatchedServiceOrder ||
        / (them|can|dat|lay|muon|kem|(?<!di )bo(?! sung)|huy|xoa|tat|khong can|khong lay|khong dung|khong them|khoi) /.test(normalizedMessage))
    ) {
      intent = "booking";
    }
    if ((removingServicesOnly || addingOrUpdatingServices || explicitUnmatchedServiceOrder) && intent === "general") {
      intent = bookingContext ? "booking" : "service";
    }
    if (providedContact && (bookingContext || Object.values(extractedFilters).some(Boolean))) {
      intent = "booking";
    }
    if (
      requestedRoomCode &&
      (intent === "general" || intent === "booking") &&
      (bookingContext ||
        hasPriorBookingSlots ||
        input.dialogue_context?.topic === "booking" ||
        input.dialogue_context?.topic === "clarification" ||
        Boolean(mergedFilters.hotel_city || mergedFilters.dia_diem))
    ) {
      intent = "booking";
    }
    if (intent === "general") {
      const hasNewCriteria = Object.values(extractedFilters).some(value => Boolean(value)) || explicitDurationNights > 0;
      const refinement = this.detectRefinementIntent(
        input.message,
        input.dialogue_context?.topic === "booking" || hasPriorBookingSlots
      );
      if (hasNewCriteria || refinement) intent = "booking";
      else if (providedContact) {
        return {
          message: input.message, intent: "conversation", requires_location: false,
          answer: { title: "Đã ghi nhớ thông tin nhận phòng", body: "Mình đã lưu sẵn thông tin bạn vừa nhập để tự động điền khi mở biểu mẫu đặt phòng. Giờ bạn muốn tìm phòng ở khu vực nào, ngày mấy và cho bao nhiêu người?", bullets: [] },
          extracted_filters: input.filters ?? {}, dialogue_context: input.dialogue_context ?? { topic: "booking", excluded_room_ids: [] },
          recommendations: null, context_cards: [], quick_actions: [], follow_up_prompts: ["Tìm phòng Đà Nẵng 2 người", "Tìm phòng Vũng Tàu cuối tuần"]
        };
      }
      else {
        const hasActiveRoomContext = Boolean(hasPriorBookingSlots || input.dialogue_context?.last_room_id);
        const wordCount = input.message.trim().split(/\s+/).length;
        const missingDatesHint = !rawPrev.ngay_nhan ? "nhập ngày lưu trú (VD: “ngày 17-18” hoặc “20/12 - 22/12”)" : "đổi ngày lưu trú (VD: “17-18”)";
        const clarifyBody = hasActiveRoomContext
          ? `Mình chưa rõ ý vừa rồi của bạn. Với phòng đang gợi ý, bạn muốn ${missingDatesHint}, chỉnh số khách, đổi phòng khác, hỏi giá/địa chỉ, hay đặt ngay?`
          : wordCount <= 3
            ? "Bạn muốn tìm phòng ở tỉnh/thành nào và đi mấy người? (Ví dụ: \"Tìm phòng Đà Nẵng 2 đêm cho 2 người\" hoặc \"Vũng Tàu 2 người 17-18\")."
            : "Bạn cho mình biết điểm đến muốn nghỉ (VD: Đà Nẵng, Phú Quốc, Vũng Tàu, Đà Lạt) và số người đi để mình lọc phòng trống phù hợp ngay nhé!";
        return {
          message: input.message, intent: "conversation", conversation_kind: "clarification", requires_location: false,
          answer: {
            title: "",
            body: clarifyBody,
            bullets: hasActiveRoomContext
              ? ["Gõ hoặc nói “Ngày 17-18”, “3 người”, “Đổi phòng khác”, “Rẻ hơn”", "Hỏi “Địa chỉ ở đâu?”, “Giá bao nhiêu?” hoặc chọn “Đặt ngay”"]
              : ["Điểm đến bạn muốn đến?", "Chuyến đi bao nhiêu người?", "Ngân sách mỗi đêm?"]
          },
          extracted_filters: input.filters ?? {},
          dialogue_context: {
            topic: hasActiveRoomContext ? "booking" : "clarification",
            last_room_id: input.dialogue_context?.last_room_id ?? null,
            excluded_room_ids: input.dialogue_context?.excluded_room_ids ?? []
          },
          recommendations: null, context_cards: [], quick_actions: [],
          follow_up_prompts: hasActiveRoomContext
            ? ["Đổi phòng khác", "Rẻ hơn", "Địa chỉ ở đâu?"]
            : ["Tìm phòng Đà Nẵng", "Gợi ý biển đẹp tháng 12", "Phòng 2 người dưới 1 triệu"]
        };
      }
    }

    // Slot-filling turn before a destination/city is chosen (e.g. "chỉnh lại số người ở thành 3", "đi 5 ngày", "giá tầm 20 đến 30")
    if (
      intent === "booking" &&
      alternative !== "room" &&
      !nearbyRequest &&
      !mergedFilters.hotel_city &&
      !mergedFilters.dia_diem &&
      !mergedFilters.hotel_name &&
      !(mergedFilters.user_lat && mergedFilters.user_lng) &&
      !/\b(phong|khach san|hotel|resort|homestay|villa|penthouse|cho nghi|goi y)\b/.test(normMsgClean)
    ) {
      const recordedParts: string[] = [];
      if (Number(mergedFilters.so_khach) > 0) {
        recordedParts.push(`${Number(mergedFilters.so_khach)} khách`);
      }
      if (mergedFilters.ngay_nhan && mergedFilters.ngay_tra) {
        const stayNights = Math.max(1, dayjs(mergedFilters.ngay_tra).diff(dayjs(mergedFilters.ngay_nhan), "day"));
        recordedParts.push(
          `kỳ nghỉ ${stayNights} đêm (${dayjs(mergedFilters.ngay_nhan).format("DD/MM")} → ${dayjs(mergedFilters.ngay_tra).format("DD/MM")})`
        );
      }
      if (Number(mergedFilters.gia_tu) > 0 && Number(mergedFilters.gia_den) > 0) {
        recordedParts.push(
          `mức giá ${Number(mergedFilters.gia_tu).toLocaleString("vi-VN")} – ${Number(mergedFilters.gia_den).toLocaleString("vi-VN")} đ/đêm`
        );
      } else if (Number(mergedFilters.gia_den || mergedFilters.gia_goi_y) > 0) {
        recordedParts.push(
          `ngân sách khoảng ${Number(mergedFilters.gia_den || mergedFilters.gia_goi_y).toLocaleString("vi-VN")} đ/đêm`
        );
      }
      if (recordedParts.length > 0) {
        return {
          message: input.message,
          intent: "conversation",
          requires_location: false,
          answer: {
            title: "Đã ghi nhận thông tin chuyến đi",
            body: `Mình đã lưu yêu cầu ${recordedParts.join(", ")}. Bạn muốn tìm phòng ở tỉnh/thành hay điểm đến nào (ví dụ Đà Nẵng, Vũng Tàu, Phú Quốc, Đà Lạt)?`,
            bullets: []
          },
          extracted_filters: mergedFilters,
          dialogue_context: {
            topic: "booking",
            last_room_id: input.dialogue_context?.last_room_id ?? null,
            excluded_room_ids: input.dialogue_context?.excluded_room_ids ?? []
          },
          recommendations: null,
          context_cards: [],
          quick_actions: [],
          follow_up_prompts: ["Tìm phòng Vũng Tàu", "Tìm phòng Đà Nẵng"]
        };
      }
    }
    const faq = this.matchFaqAnswer(input.message, intent);
    const sentiment = this.detectSentiment(input.message);
    const isPureServiceMutation =
      (addingOrUpdatingServices || removingServicesOnly || explicitUnmatchedServiceOrder) &&
      !Object.values(extractedFilters).some(Boolean) &&
      !requestedRoomCode &&
      !alternative;
    const recommendations = await this.recommendRooms(mergedFilters, user ?? null, {
      sourceLabel: "Trợ lý đặt phòng",
      message: input.message,
      hasContext: Boolean(input.filters) || Boolean(input.dialogue_context?.last_room_id),
      excludedRoomIds: excludedIds,
      lastRoomId: input.dialogue_context?.last_room_id ?? null,
      preferredRoomCode: requestedRoomCode,
      preserveLastRoom:
        (intent !== "booking" || isDirectBookConfirmation || isPureServiceMutation) &&
        !requestedRoomCode &&
        alternative !== "room",
      // A fresh spoken/typed search that finds nothing must still end with a concrete (clearly labelled) nearest room instead of
      // an empty promise. Follow-ups, room codes and service edits keep strict behaviour.
      allowRelaxation:
        intent === "booking" &&
        !alternative &&
        !requestedRoomCode &&
        !isDirectBookConfirmation &&
        !isPureServiceMutation &&
        !input.dialogue_context?.last_room_id
    });
    if (alternative === "room" && !recommendations.top_pick) {
      return {
        message: input.message, intent: "conversation", requires_location: false,
        answer: { title: "", body: "Mình chưa có phòng khác đáp ứng bộ lọc này. Bạn muốn đổi khu vực hay bắt đầu tìm lại?", bullets: [] },
        extracted_filters: mergedFilters,
        dialogue_context: { topic: "booking", last_room_id: null, excluded_room_ids: excludedIds },
        recommendations: null, context_cards: [], quick_actions: [], follow_up_prompts: ["Điểm đến khác", "Bắt đầu lại"]
      };
    }
    if (!recommendations.top_pick && input.location && isFreshLocation(input.location)
      && (nearbyRequest || (mergedFilters.user_lat && mergedFilters.user_lng))) {
      const discovery = await nearbyPlacesService.discover(input.location);
      await this.logApiRequest("/api/ai/concierge", "POST", user?.maTaiKhoan ?? null, 200);
      return {
        message: input.message, intent: "nearby_discovery", requires_location: false,
        answer: {
          title: discovery.places.length ? "Nơi lưu trú gần bạn" : "Tìm thêm quanh bạn",
          body: discovery.places.length
            ? "Bento chưa có phòng khớp bộ lọc tại đây. Bạn có thể tham khảo các nơi lưu trú này."
            : discovery.status === "unavailable"
              ? "Nguồn bản đồ chưa phản hồi. Bạn có thể mở bản đồ để tìm tiếp quanh mình."
              : "Nguồn hiện tại chưa có địa điểm phù hợp. Bạn có thể tìm thêm trên bản đồ.",
          bullets: []
        },
        extracted_filters: mergedFilters, recommendations: null,
        external_discovery: discovery, context_cards: [], quick_actions: [], follow_up_prompts: []
      };
    }
    const assistant = removingServicesOnly && intent === "service"
      ? {
          answer: {
            title: "Đã bỏ dịch vụ bổ sung khỏi yêu cầu đặt phòng.",
            body: "Mình đã gỡ toàn bộ dịch vụ đi kèm ra khỏi đơn — hiện chỉ giữ tiền phòng tiêu chuẩn. Bạn có thể tiếp tục chọn phòng, chỉnh lại số người, ngày ở hoặc báo mình bất cứ lúc nào nếu muốn thêm lại dịch vụ nhé.",
            bullets: [
              "Đơn đặt phòng sẽ chỉ tính chi phí phòng lưu trú cơ bản.",
              "Có thể thêm lại ăn sáng, xe đón sân bay hoặc spa bất cứ lúc nào."
            ]
          },
          contextCards: [],
          quickActions: [
            { label: "Tìm phòng phù hợp", href: this.buildBookingSearchHref(mergedFilters), primary: true }
          ]
        }
      : isDirectBookConfirmation && recommendations.top_pick
        ? {
            answer: {
              title: `Sẵn sàng đặt ${recommendations.top_pick.loaiPhong || "Phòng"} ${recommendations.top_pick.soPhong} · ${recommendations.top_pick.khachSanDisplay || recommendations.top_pick.khachSan}`,
              body: "Mình đã giữ sẵn phòng đề xuất cùng ngày lưu trú, số khách và ưu đãi hiện tại. Bạn bấm nút “Đặt ngay” bên dưới để chuyển sang điền thông tin nhận phòng nhé!",
              bullets: []
            },
            contextCards: [],
            quickActions: [
              {
                label: "Mở biểu mẫu đặt phòng ngay",
                href: `/booking/rooms/${recommendations.top_pick.id}`,
                primary: true
              },
              {
                label: "Xem chi tiết phòng",
                href: `/booking/rooms/${recommendations.top_pick.id}/detail`
              }
            ]
          }
        : await this.buildSmartAnswer(input.message, intent, mergedFilters, recommendations, sentiment, recommendations.profile_memory);

    await this.logApiRequest("/api/ai/concierge", "POST", user?.maTaiKhoan ?? null, 200);

    const pickedSpecificRoom =
      Boolean(requestedRoomCode) &&
      Boolean(recommendations.top_pick) &&
      (/^__ORD_\d+__$/.test(requestedRoomCode!) ||
        this.matchRoomByRequestedCode([recommendations.top_pick!], requestedRoomCode!) !== null);

    const isAskingOverviewOrReason =
      Boolean(recommendations.top_pick) &&
      /\b(gioi thieu|noi ro hon|mo ta phong|review phong|chi tiet phong|thong tin chi tiet|vi sao|tai sao|ly do de xuat|uu diem phong|so sanh)\b/.test(
        normMsgClean
      ) &&
      !pickedSpecificRoom &&
      alternative !== "room";
    const overviewOrReasonIntro = (() => {
      if (!isAskingOverviewOrReason || !recommendations.top_pick) return "";
      const tp = recommendations.top_pick;
      const hLabel = tp.khachSanDisplay || tp.khachSan || "Khách sạn";
      const addrLabel = tp.diaChiDisplay || tp.diaChi || tp.tinhThanhDisplay || tp.tinhThanh || "";
      const reasons = (tp.recommendation?.reasons || []).slice(0, 2).join(" ");
      if (/\b(vi sao|tai sao|ly do|so sanh|uu diem)\b/.test(normMsgClean)) {
        return `Lý do đề xuất Phòng ${tp.soPhong} (${tp.loaiPhong}) tại ${hLabel}${tp.recommendation?.score ? ` — điểm phù hợp ${tp.recommendation.score}/99` : ""}: ${reasons || `Đáp ứng tốt sức chứa tối đa ${tp.soKhachToiDa} khách, giá ${Number(tp.gia || 0).toLocaleString("vi-VN")} đ/đêm và còn trống sẵn sàng đặt ngay.`}`;
      }
      return `Chi tiết Phòng ${tp.soPhong} (${tp.loaiPhong}) · ${hLabel}${addrLabel ? ` — Địa chỉ: ${addrLabel}` : ""}${tp.dienTich ? `, diện tích ${tp.dienTich} m²` : ""}${tp.loaiGiuong ? `, ${tp.loaiGiuong}` : ""}${tp.viewPhong ? `, view ${tp.viewPhong}` : ""}, tối đa ${tp.soKhachToiDa} khách, giá ${Number(tp.gia || 0).toLocaleString("vi-VN")} đ/đêm.`;
    })();

    const datesUpdatedInFollowUp =
      (hasPriorBookingSlots || Boolean(input.dialogue_context?.last_room_id)) &&
      Boolean(mergedFilters.ngay_nhan && mergedFilters.ngay_tra) &&
      (mergedFilters.ngay_nhan !== String(rawPrev.ngay_nhan || "") || mergedFilters.ngay_tra !== String(rawPrev.ngay_tra || ""));
    const updatedStayNights =
      datesUpdatedInFollowUp && mergedFilters.ngay_nhan && mergedFilters.ngay_tra
        ? Math.max(1, dayjs(mergedFilters.ngay_tra).diff(dayjs(mergedFilters.ngay_nhan), "day"))
        : 0;

    const addedServicesIntro =
      serviceRequests.added.length > 0
        ? `✓ Đã chèn dịch vụ vào đơn đặt phòng: ${serviceRequests.added
            .map(
              (s) =>
                `${s.name}${Number(s.quantity) > 1 ? ` ×${Number(s.quantity)}` : ""}${
                  Number(s.price) > 0 ? ` (${Number(s.price * Math.max(1, Number(s.quantity) || 1)).toLocaleString("vi-VN")} đ)` : ""
                }`
            )
            .join(", ")}.`
        : "";
    const unmatchedServiceIntro = explicitUnmatchedServiceOrder
      ? "Chưa tìm thấy đúng tên dịch vụ vừa nhập trong danh mục — bạn có thể bấm chọn nhanh một dịch vụ có sẵn bên dưới (Giặt ủi, Buffet ăn sáng, Spa 60’, Đưa đón sân bay...) để chèn thẳng vào đơn nhé."
      : "";

    return {
      message: input.message,
      requires_location: false,
      reply_intro: isDirectBookConfirmation && recommendations.top_pick
        ? "✓ Đã khóa sẵn lựa chọn phòng và tiêu chí chuyến đi của bạn."
        : addedServicesIntro
        ? addedServicesIntro
        : unmatchedServiceIntro
        ? unmatchedServiceIntro
        : pickedSpecificRoom && recommendations.top_pick
        ? `✓ Đã chuyển sang phòng ${recommendations.top_pick.soPhong} (${recommendations.top_pick.khachSanDisplay || recommendations.top_pick.khachSan}) theo lựa chọn của bạn.`
        : alternative === "room" && recommendations.top_pick
          ? `✓ Đã đổi sang phòng ${recommendations.top_pick.soPhong} (${recommendations.top_pick.khachSanDisplay || recommendations.top_pick.khachSan}).`
          : overviewOrReasonIntro
            ? overviewOrReasonIntro
          : (removingServicesOnly || (serviceRequests.changed && serviceRequests.items.length === 0)) && intent === "booking"
            ? "✓ Đã bỏ dịch vụ bổ sung ra khỏi yêu cầu đặt phòng của bạn."
            : serviceRequests.changed && intent === "booking"
              ? "✓ Đã cập nhật danh sách dịch vụ đi kèm cho đơn đặt phòng của bạn."
            : providedContact
              ? "✓ Đã lưu sẵn thông tin người nhận phòng — form đặt phòng sẽ tự động điền cho bạn."
              : datesUpdatedInFollowUp
                ? `✓ Đã cập nhật lịch lưu trú: ${dayjs(mergedFilters.ngay_nhan).format("DD/MM/YYYY")} → ${dayjs(mergedFilters.ngay_tra).format("DD/MM/YYYY")} (${updatedStayNights} đêm)${Number(extractedFilters.so_khach) > 0 && Number(extractedFilters.so_khach) !== Number(rawPrev.so_khach || 0) ? ` · ${mergedFilters.so_khach} khách` : ""}.`
                : hasPriorBookingSlots && Number(extractedFilters.so_khach) > 0 && Number(extractedFilters.so_khach) !== Number(rawPrev.so_khach || 0)
                  ? `✓ Đã cập nhật số lượng khách: ${mergedFilters.so_khach} người.`
                  : hasGreetingPrefix(input.message)
                    ? (["Chào bạn! Mình xem giúp bạn nhé.", "Xin chào! Để mình tìm cho bạn.", "Hey! Mình đây, tìm phòng ngay nhé!"][Math.floor(Math.random() * 3)])
                    : "",
      intent,
      sentiment,
      answer: assistant.answer,
      context_cards: assistant.contextCards,
      quick_actions: assistant.quickActions,
      faq,
      extracted_filters: mergedFilters,
      dialogue_context: {
        topic:
          intent === "booking" || (intent === "service" && input.dialogue_context?.topic === "booking")
            ? "booking"
            : intent === "location" || intent === "inspiration"
              ? "destination"
              : "other",
        last_room_id: recommendations.top_pick
          ? Number(recommendations.top_pick.id)
          : (intent === "service" ? (input.dialogue_context?.last_room_id ?? null) : null),
        excluded_room_ids:
          alternative === "room"
            ? excludedIds
            : (intent === "service" ? (input.dialogue_context?.excluded_room_ids ?? []) : excludedIds)
      },
      follow_up_prompts: this.buildFollowUpPrompts(mergedFilters, recommendations.top_pick, intent),
      cta: {
        label: "Mở danh sách phòng phù hợp",
        href: this.buildBookingSearchHref(mergedFilters)
      },
      recommendations
    };
  }

  async recommendRooms(
    rawFilters: unknown,
    user?: SessionUser | null,
    options?: {
      sourceLabel?: string;
      message?: string;
      hasContext?: boolean;
      excludedRoomIds?: number[];
      lastRoomId?: number | null;
      preferredRoomCode?: string | null;
      preserveLastRoom?: boolean;
      allowRelaxation?: boolean;
    }
  ) {
    const filters = searchBookingSchema.parse(rawFilters ?? {});
    if (filters.ngay_nhan && !filters.ngay_tra) {
      filters.ngay_tra = dayjs(filters.ngay_nhan).add(1, "day").format("YYYY-MM-DD");
    } else if (!filters.ngay_nhan && filters.ngay_tra) {
      filters.ngay_nhan = dayjs(filters.ngay_tra).subtract(1, "day").format("YYYY-MM-DD");
    }
    const nearby = Boolean(filters.user_lat && filters.user_lng);
    const [initialRoomsPayload, memory, activePromotions] = await Promise.all([
      this.bookingService.searchRooms(filters),
      this.loadCustomerMemory(user?.maKhachHang ?? null),
      this.bookingService.getActivePromotions()
    ]);
    let roomsPayload = initialRoomsPayload;
    let fallbackLevel: "strict" | "relaxed" = "strict";

    if (!roomsPayload.items.length && !nearby && options?.allowRelaxation !== false) {
      for (const candidate of this.buildRelaxedFilterCandidates(filters)) {
        const relaxedPayload = await this.bookingService.searchRooms(searchBookingSchema.parse(candidate));
        if (relaxedPayload.items.length) {
          roomsPayload = relaxedPayload;
          fallbackLevel = "relaxed";
          break;
        }
      }
    }

    const decisionProfile = this.buildDecisionProfile(filters, memory, options?.message || "", Boolean(options?.hasContext));
    const normalizedMsg = this.normalizeForAi(options?.message || "");
    const isCheaperTurn = Boolean(options?.hasContext && decisionProfile.refinementIntent?.startsWith("Tìm phương án tiết kiệm hơn"));
    const isCheapestJump = /(re nhat|thap nhat|gia thap nhat|gia re nhat|it tien nhat)/.test(normalizedMsg);
    const isHigherTurn = Boolean(options?.hasContext && decisionProfile.refinementIntent?.startsWith("Nâng cấp chất lượng phòng"));

    let lastRoomPrice = 0;
    if ((isCheaperTurn || isHigherTurn) && options?.lastRoomId) {
      const inPayload = roomsPayload.items.find((item) => Number(item.id) === Number(options.lastRoomId));
      if (inPayload) {
        lastRoomPrice = Number(inPayload.gia || 0);
      } else {
        const prevRow = await query<{ gia: string | number }>("SELECT gia FROM phong WHERE maphong = $1 LIMIT 1", [Number(options.lastRoomId)]);
        lastRoomPrice = Number(prevRow.rows[0]?.gia || 0);
      }
    }

    let candidateItems = roomsPayload.items
      .filter((room) => !options?.excludedRoomIds?.includes(Number(room.id)))
      .filter((room) => !nearby || (room.userDistanceKm != null && Number(room.userDistanceKm) <= 25));

    if (isCheaperTurn && lastRoomPrice > 0) {
      const strictlyCheaper = candidateItems.filter((room) => Number(room.gia || 0) < lastRoomPrice);
      if (strictlyCheaper.length) {
        candidateItems = strictlyCheaper;
      } else if (options?.lastRoomId) {
        candidateItems = candidateItems.filter((room) => Number(room.id) !== Number(options.lastRoomId));
      }
    } else if (isHigherTurn && lastRoomPrice > 0) {
      const strictlyHigher = candidateItems.filter((room) => Number(room.gia || 0) > lastRoomPrice);
      if (strictlyHigher.length) {
        candidateItems = strictlyHigher;
      }
    }

    const scoredRooms = candidateItems
      .map((room) => this.scoreRoom(room, filters, memory, decisionProfile, activePromotions))
      .sort((left, right) => {
        if (nearby && filters.sort_by === "distance") {
          return Number(left.userDistanceKm) - Number(right.userDistanceKm) || right.recommendation.score - left.recommendation.score;
        }
        if (filters.sort_by === "price_asc") {
          if (nearby) {
            return Number(left.gia) - Number(right.gia) || Number(left.userDistanceKm) - Number(right.userDistanceKm);
          }
          if (isCheaperTurn && !isCheapestJump && lastRoomPrice > 0) {
            // Step down cleanly while prioritizing strong fit; remaining cheaper rooms appear sorted right below.
            const leftStepFit = Number(left.gia) <= lastRoomPrice * 0.88 ? 1 : 0;
            const rightStepFit = Number(right.gia) <= lastRoomPrice * 0.88 ? 1 : 0;
            if (leftStepFit !== rightStepFit) return rightStepFit - leftStepFit;
            return right.recommendation.score - left.recommendation.score || Number(left.gia) - Number(right.gia);
          }
          return Number(left.gia) - Number(right.gia) || right.recommendation.score - left.recommendation.score;
        }
        return right.recommendation.score - left.recommendation.score;
      });

    const normalPricedRooms = scoredRooms.filter((room) => !this.hasSuspiciousRoomPrice(room));
    let rankedRooms = nearby ? scoredRooms : normalPricedRooms.length ? normalPricedRooms : scoredRooms;
    if (options?.preferredRoomCode) {
      const ordMatch = options.preferredRoomCode.match(/^__ORD_(\d+)__$/);
      if (ordMatch) {
        const idx = Number(ordMatch[1]);
        const targetRoom = rankedRooms[idx];
        if (targetRoom) {
          rankedRooms = [targetRoom, ...rankedRooms.filter((r) => Number(r.id) !== Number(targetRoom.id))];
        }
      } else {
        const matchedPreferred = this.matchRoomByRequestedCode(rankedRooms, options.preferredRoomCode);
        if (matchedPreferred) {
          rankedRooms = [matchedPreferred, ...rankedRooms.filter((r) => Number(r.id) !== Number(matchedPreferred.id))];
        }
      }
    } else if (options?.preserveLastRoom && options?.lastRoomId && !isCheaperTurn && !isHigherTurn) {
      const pinnedLast = rankedRooms.find((r) => Number(r.id) === Number(options.lastRoomId));
      if (pinnedLast) {
        rankedRooms = [pinnedLast, ...rankedRooms.filter((r) => Number(r.id) !== Number(pinnedLast.id))];
      } else {
        const dbLast = await this.bookingService.getRoomById(Number(options.lastRoomId)).catch(() => null);
        if (dbLast) {
          const scoredLast = this.scoreRoom(dbLast, filters, memory, decisionProfile, activePromotions);
          rankedRooms = [scoredLast, ...rankedRooms.filter((r) => Number(r.id) !== Number(scoredLast.id))];
        }
      }
    }
    const topPick = rankedRooms[0] ?? null;
    const remainingPool = rankedRooms.slice(1);
    const alternatives = isCheaperTurn
      ? [...remainingPool].sort((a, b) => Number(a.gia) - Number(b.gia) || b.recommendation.score - a.recommendation.score).slice(0, 4)
      : remainingPool.slice(0, 4);
    const bookingDecision = await this.buildBookingDecisionPlan(filters, decisionProfile, topPick, alternatives, fallbackLevel);

    if (options?.sourceLabel) {
      await this.logApiRequest("/api/booking/recommendations", "GET", user?.maTaiKhoan ?? null, 200);
    }

    return {
      filters: roomsPayload.filters,
      decision_profile: decisionProfile,
      booking_decision: bookingDecision,
      profile_memory: memory,
      top_pick: topPick,
      alternatives,
      total_candidates: scoredRooms.length,
      source: options?.sourceLabel ?? "Gợi ý đặt phòng",
      fallback_level: fallbackLevel,
      relaxed_note: fallbackLevel === "relaxed" && topPick ? this.describeRelaxedGap(filters, topPick) : null,
      empty_state: scoredRooms.length
        ? null
        : {
            headline: "Chua co phong phu hop ngay luc nay",
            suggestions: [
              "Thu mo rong ngan sach hoac giam bo loc view/loai giuong.",
              "Neu lich qua chat, hay doi sang ngay khac hoac khach san khac trong cung thanh pho."
            ]
          }
    };
  }

  async analytics() {
    const [requestStats, dailyTrend, hotelBreakdown, topServices] = await Promise.all([
      query<{
        endpoint: string;
        total: number;
      }>(
        `
          SELECT endpoint, COUNT(*)::int AS total
          FROM api_request_log
          WHERE endpoint IN ('/api/ai/concierge', '/api/booking/recommendations')
          GROUP BY endpoint
          ORDER BY endpoint ASC
        `
      ),
      query<{
        day: string;
        total: number;
      }>(
        `
          SELECT TO_CHAR(requestat AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day,
                 COUNT(*)::int AS total
          FROM api_request_log
          WHERE endpoint IN ('/api/ai/concierge', '/api/booking/recommendations')
            AND requestat >= NOW() - INTERVAL '14 days'
          GROUP BY 1
          ORDER BY 1 ASC
        `
      ),
      query<{
        hotelName: string;
        total: number;
      }>(
        `
          SELECT ks.tenkhachsan AS "hotelName", COUNT(DISTINCT gd.magiaodich)::int AS total
          FROM giaodich gd
          INNER JOIN chitietgiaodich ct ON ct.magiaodich = gd.magiaodich
          INNER JOIN phong p ON p.maphong = ct.maphong
          INNER JOIN khachsan ks ON ks.makhachsan = p.makhachsan
          GROUP BY ks.tenkhachsan
          ORDER BY total DESC, ks.tenkhachsan ASC
          LIMIT 6
        `
      ),
      query<{
        serviceName: string;
        total: number;
        revenue: number;
      }>(
        `
          SELECT dv.tendichvu AS "serviceName",
                 COUNT(*)::int AS total,
                 COALESCE(SUM(ctdv.thanhtien), 0)::numeric AS revenue
          FROM chitietdichvu ctdv
          INNER JOIN dichvu dv ON dv.madichvu = ctdv.madichvu
          GROUP BY dv.tendichvu
          ORDER BY revenue DESC, total DESC
          LIMIT 5
        `
      )
    ]);

    const conciergeCount = requestStats.rows.find((item) => item.endpoint === "/api/ai/concierge")?.total ?? 0;
    const recommendationCount = requestStats.rows.find((item) => item.endpoint === "/api/booking/recommendations")?.total ?? 0;
    const totalAiRequests = conciergeCount + recommendationCount;
    const totalServiceOrders = topServices.rows.reduce((sum, item) => sum + Number(item.total || 0), 0);
    const topServiceRevenue = topServices.rows.reduce((sum, item) => sum + Number(item.revenue || 0), 0);
    const peakDay = dailyTrend.rows.reduce<{ day: string; total: number } | null>((current, item) => {
      const total = Number(item.total || 0);
      if (!current || total > current.total) return { day: item.day, total };
      return current;
    }, null);
    const topHotel = hotelBreakdown.rows[0] ?? null;
    const topService = topServices.rows[0] ?? null;

    return {
      generatedAt: new Date().toISOString(),
      provider: {
        mode: "local",
        provider: intentModelMode() !== "off" && intentClassifier.status().available ? `local-ml-${intentModelMode() === "shadow" ? "shadow" : "hybrid"}` : "local-heuristic",
        adapterReady: true,
        intentModel: { ...intentClassifier.status(), mode: intentModelMode() },
        semanticModel: semanticShadow.status(),
        summary: "Nhận diện ý định bằng mô hình học máy cục bộ kết hợp luật dự phòng. Xếp hạng phòng và kiểm tra nghiệp vụ vẫn dựa trên dữ liệu, quy tắc; mô hình được đánh giá trên dữ liệu khởi tạo, chưa phải hội thoại khách thật."
      },
      summary: {
        totalAiRequests,
        conciergeCount,
        recommendationCount,
        conciergeShare: totalAiRequests ? Math.round((conciergeCount / totalAiRequests) * 100) : 0,
        recommendationShare: totalAiRequests ? Math.round((recommendationCount / totalAiRequests) * 100) : 0,
        topServiceConversions: totalServiceOrders,
        topServiceRevenue,
        topHotelName: topHotel?.hotelName ?? null,
        topHotelBookings: Number(topHotel?.total ?? 0),
        topServiceName: topService?.serviceName ?? null,
        peakDay: peakDay?.day ?? null,
        peakDayRequests: peakDay?.total ?? 0,
        activeTrendDays: dailyTrend.rows.length
      },
      endpointBreakdown: [
        {
          label: "Trợ lý đặt phòng",
          endpoint: "/api/ai/concierge",
          total: conciergeCount,
          share: totalAiRequests ? Math.round((conciergeCount / totalAiRequests) * 100) : 0,
          detail: "Khách nhập nhu cầu bằng tiếng Việt, hệ thống trích điểm đến, ngày ở, số khách, ngân sách, view và gợi ý phòng phù hợp."
        },
        {
          label: "Gợi ý đặt phòng",
          endpoint: "/api/booking/recommendations",
          total: recommendationCount,
          share: totalAiRequests ? Math.round((recommendationCount / totalAiRequests) * 100) : 0,
          detail: "Gợi ý phòng dựa trên ngày ở, ngân sách, số khách, loại phòng, view và lịch sử khách."
        }
      ],
      dailyTrend: dailyTrend.rows,
      hotelBreakdown: hotelBreakdown.rows,
      topServices: topServices.rows.map((item) => ({
        ...item,
        revenue: Number(item.revenue || 0)
      })),
      nextActions: [
        totalAiRequests
          ? "So sánh tỉ lệ khách nhắn hỏi phòng trực tiếp và lượt gợi ý tự động để biết nhu cầu tư vấn thực tế."
          : "Chưa phát sinh lượt hỏi đáp mới: có thể mở thử hộp tư vấn chọn phòng để tạo dữ liệu mẫu.",
        topServices.rows.length
          ? "Ưu tiên giới thiệu các dịch vụ có doanh thu cao ngay trên trang đặt phòng hoặc gói ưu đãi đi kèm."
          : "Chưa có đơn đặt dịch vụ đi kèm để thống kê doanh thu.",
        "Bộ xử lý tiếng Việt đang chạy trực tiếp trên máy chủ nội bộ nên luôn phản hồi nhanh, không bị gián đoạn bởi bên thứ ba."
      ]
    };
  }

  private extractGroupBookingHint(message: string, filters?: Partial<SearchBookingInput> | null) {
    const norm = this.normalizeForAi(message);
    const wordMap: Record<string, number> = { hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
    const roomCountMatch = norm.match(/\b(?:dat|can|thue|lay|chon|book)\s+(\d{1,2}|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|muoi)\s+phong\b/)
      || norm.match(/\b(\d{1,2}|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|muoi)\s+phong\s+(?:cho|o|tai|nghi|gan)\b/);
    const explicitMulti = /\b(dat nhieu phong|dat theo doan|dat phong doan|nhieu phong cung luc|gop nhieu phong)\b/.test(norm);
    const rawCount = roomCountMatch ? (Number(roomCountMatch[1]) || wordMap[roomCountMatch[1]] || 0) : 0;
    const guests = Number(filters?.so_khach || 0);
    if (rawCount < 2 && !explicitMulti && guests < 7) return null;
    const requestedRooms = rawCount >= 2 ? rawCount : (guests >= 7 ? Math.ceil(guests / 3) : 2);
    const params = new URLSearchParams();
    if (filters?.dia_diem) params.set("dia_diem", String(filters.dia_diem));
    if (filters?.hotel_city) params.set("hotel_city", String(filters.hotel_city));
    if (filters?.ngay_nhan) params.set("ngay_nhan", String(filters.ngay_nhan));
    if (filters?.ngay_tra) params.set("ngay_tra", String(filters.ngay_tra));
    if (guests > 0) params.set("so_khach", String(guests));
    const qs = params.toString();
    return {
      requested_rooms: requestedRooms,
      href: `/booking/multi${qs ? `?${qs}` : ""}`
    };
  }

  private async extractFiltersFromMessage(message: string): Promise<Partial<SearchBookingInput>> {
    const [cities, knownHotels] = await Promise.all([
      this.getKnownCities(),
      this.getKnownHotels()
    ]);
    const segments = splitSelfCorrectionSegments(message);
    if (segments.length <= 1) {
      return this.extractSingleSegmentFilters(segments[0] ?? message, cities, knownHotels);
    }
    let accumulated: Partial<SearchBookingInput> = {};
    for (const seg of segments) {
      const segFilters = this.extractSingleSegmentFilters(seg, cities, knownHotels);
      const locationAdjusted = this.resetStaleLocationContext(accumulated, segFilters);
      const hadOnlyUpperBound = Boolean(accumulated.gia_den && !accumulated.gia_tu);
      const hadOnlyLowerBound = Boolean(accumulated.gia_tu && !accumulated.gia_den);
      const hasBareReplacementPrice = Boolean(
        segFilters.gia_goi_y &&
        !segFilters.gia_den &&
        !segFilters.gia_tu &&
        !/\b(tam|khoang|co|quanh|xap xi|around)\b/.test(this.normalizeForAi(seg))
      );
      if (hasBareReplacementPrice && hadOnlyUpperBound) {
        locationAdjusted.gia_den = segFilters.gia_goi_y;
      } else if (hasBareReplacementPrice && hadOnlyLowerBound) {
        locationAdjusted.gia_tu = segFilters.gia_goi_y;
      }
      const nextAcc: Partial<SearchBookingInput> = { ...accumulated };
      if (segFilters.gia_goi_y || segFilters.gia_den || segFilters.gia_tu) {
        delete nextAcc.gia_tu;
        delete nextAcc.gia_den;
        delete nextAcc.gia_goi_y;
      }
      if (segFilters.ngay_nhan || segFilters.ngay_tra) {
        delete nextAcc.ngay_nhan;
        delete nextAcc.ngay_tra;
      }
      accumulated = { ...nextAcc, ...locationAdjusted };
    }
    return accumulated;
  }

  private extractSingleSegmentFilters(
    rawSegment: string,
    cities: string[],
    knownHotels: Array<{ name: string; city: string | null }> = []
  ): Partial<SearchBookingInput> {
    const message = expandVietnameseChatShorthand(rawSegment);
    const text = message
      .toLowerCase()
      .replace(/\bngyaf\b|\bngayf\b|\bngaỳ\b/gi, "ngày")
      .replace(/\bdemf\b|\bddeem\b|\bddem\b/gi, "đêm")
      .replace(/\bnguoif\b|\bnguowif\b|\bngừoi\b/gi, "người")
      .replace(/\bbúp\s*phê\b|\bbúp\s*bê\b/gi, "buffet")
      .replace(/\bmát\s*xa\b|\bmát\s*sa\b/gi, "massage")
      .replace(/\brì\s*sọt\b|\bri\s*sọt\b/gi, "resort")
      .replace(/\bhô\s*mây\b|\bhôm\s*tây\b|\bhôm\s*xây\b/gi, "homestay")
      .replace(/\bpen\s*hau\b|\bpen\s*hâu\b/gi, "penthouse")
      .replace(/\bvì\s*là\b(?=\s*(?:\d|phòng|bơ|bê|bvt|bdn|bhcm|biển|hồ|vườn))/gi, "villa")
      .replace(/\bđờ\s*lắc\b|\bđi\s*lắc\b/gi, "deluxe")
      .replace(/\bviệt\s*quy\s*rờ\b|\bquy\s*rờ\b/gi, "qr");
    const normalizedText = this.normalizeForAi(text);
    const filters: Partial<SearchBookingInput> = {};

    // Match explicit hotel / brand name first so words inside proper hotel names
    // (e.g. "Villa" in "Villa Song", "Penthouse" in "Park Hyatt Saigon Sky Penthouse")
    // do not falsely restrict room-type or stay-type filters.
    const matchedHotel = matchRealisticHotelInText(message, knownHotels);
    let textForRoomAttrs = normalizedText;
    if (matchedHotel) {
      filters.hotel_name = matchedHotel.hotelName;
      if (matchedHotel.city) {
        filters.hotel_city = matchedHotel.city;
      }
      for (const phrase of matchedHotel.matchedPhrases) {
        if (phrase) {
          const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          textForRoomAttrs = textForRoomAttrs.replace(new RegExp(`\\b${esc}\\b`, "g"), " ");
        }
      }
      textForRoomAttrs = textForRoomAttrs.replace(/\s+/g, " ").trim();
    }

    // ── Budget range: "2-3 triệu", "tầm 2 triệu đến 1 triệu", "từ 500 ngàn đến 1 triệu rưỡi", "từ 20 ngàn đến 50 ngàn" ──
    const budgetUnitPat = String.raw`tr|triệu|trieu|củ|cu|k|nghin|nghìn|ngan|ngàn|cành|canh|xị|xi`;
    const budgetRangeMatch = text.match(
      new RegExp(
        String.raw`(?:tu|từ|khoang|khoảng|tầm|tam)?\s*(\d+(?:[.,]\d+)?)\s*(?:(${budgetUnitPat})(?![a-zà-ỹ]))?(?:\s*(rưỡi|ruoi|\d))?\s*(?:-|đến|den|tới|toi|xuống|xuong|về|ve|~)\s*(\d+(?:[.,]\d+)?)\s*(${budgetUnitPat})(?:\s*(rưỡi|ruoi|\d))?(?![a-zà-ỹ0-9])`,
        "iu"
      )
    );
    const parseBudgetUnit = (val: string, unit: string, frac?: string) => {
      const raw = Number(val.replace(",", "."));
      const u = unit?.toLowerCase() || "";
      const f = frac?.toLowerCase() || "";
      if (["tr", "triệu", "trieu", "củ", "cu"].includes(u)) {
        const extra = f === "rưỡi" || f === "ruoi" ? 500_000 : /^\d$/.test(f) ? Number(f) * 100_000 : 0;
        return Math.round(raw * 1_000_000) + extra;
      }
      if (["k", "nghin", "nghìn", "ngan", "ngàn", "cành", "canh"].includes(u)) {
        const extra = f === "rưỡi" || f === "ruoi" ? 500 : 0;
        return Math.round(raw * 1_000) + extra;
      }
      if (["xị", "xi"].includes(u)) return Math.round(raw * 100_000);
      return Math.round(raw);
    };
    if (budgetRangeMatch) {
      const rawLo = parseBudgetUnit(budgetRangeMatch[1], budgetRangeMatch[2] || budgetRangeMatch[5], budgetRangeMatch[3]);
      const rawHi = parseBudgetUnit(budgetRangeMatch[4], budgetRangeMatch[5], budgetRangeMatch[6]);
      const lo = Math.min(rawLo, rawHi);
      const hi = Math.max(rawLo, rawHi);
      if (lo > 0 && hi > 0) {
        filters.gia_tu = lo;
        filters.gia_den = hi;
        filters.gia_goi_y = Math.round((lo + hi) / 2);
      }
    } else {
      // Shorthand unitless price range explicitly labeled by "giá / tầm giá / mức giá / ngân sách" (e.g. "giá tầm 20 đến 30")
      const bareLabeledPriceRange = text.match(
        /(?:giá|gia|tầm\s*giá|tam\s*gia|mức\s*giá|muc\s*gia|ngân\s*sách|ngan\s*sach)\s*(?:phòng\s*)?(?:tầm|tam|khoảng|khoang|cỡ|co|từ|tu)?\s*(\d{1,4})\s*(?:-|đến|den|tới|toi|~)\s*(\d{1,4})(?!\s*(?:\/|tháng|thang|ngày|ngay|đêm|dem|người|nguoi|khách|khach|phòng|phong|sao|%))(?![a-zà-ỹ0-9])/iu
      );
      if (bareLabeledPriceRange) {
        const n1 = Number(bareLabeledPriceRange[1]);
        const n2 = Number(bareLabeledPriceRange[2]);
        const loRaw = Math.min(n1, n2);
        const hiRaw = Math.max(n1, n2);
        const scale = hiRaw <= 9 ? 1_000_000 : hiRaw <= 999 ? 1_000 : 1;
        if (loRaw > 0 && hiRaw > 0) {
          filters.gia_tu = loRaw * scale;
          filters.gia_den = hiRaw * scale;
          filters.gia_goi_y = Math.round(((loRaw + hiRaw) * scale) / 2);
        }
      }
    }

    const isNegatedKeyword = (kwPat: string) =>
      new RegExp(String.raw`\b(?:khong|ko|dung|tranh|tru|bo)\s+(?:lay\s+|chon\s+|o\s+|can\s+|muon\s+|thue\s+|dat\s+)?(?:phong\s+|hang\s+|loai\s+)?(?:${kwPat})\b`).test(normalizedText);

    if (/\b(villa|biet thu|nguyen can)\b/.test(textForRoomAttrs) && !isNegatedKeyword("villa|biet thu|nguyen can")) filters.loai_phong = "Villa";
    else if ((textForRoomAttrs.includes("penthouse") || textForRoomAttrs.includes("penhouse")) && !isNegatedKeyword("penthouse|penhouse")) filters.loai_phong = "Penthouse";
    else if (textForRoomAttrs.includes("deluxe") && !isNegatedKeyword("deluxe")) filters.loai_phong = "Deluxe";
    else if (/\b(suite|hang sup)\b/.test(textForRoomAttrs) && !isNegatedKeyword("suite|hang sup")) filters.loai_phong = "Suite";
    else if (textForRoomAttrs.includes("superior") && !isNegatedKeyword("superior")) filters.loai_phong = "Superior";
    else if (textForRoomAttrs.includes("studio") && !isNegatedKeyword("studio")) filters.loai_phong = "Studio";
    else if (textForRoomAttrs.includes("family") && !isNegatedKeyword("family")) filters.loai_phong = "Family";
    else if (textForRoomAttrs.includes("standard") && !isNegatedKeyword("standard")) filters.loai_phong = "Standard";
    else if (textForRoomAttrs.includes("vip") && !isNegatedKeyword("vip")) filters.loai_phong = "VIP";

    if (!filters.hotel_name) {
      if (/(resort|khu nghi duong)/.test(textForRoomAttrs) && !isNegatedKeyword("resort|khu nghi duong")) filters.loai_luu_tru = "RESORT";
      else if (/(homestay|home stay|nha dan)/.test(textForRoomAttrs) && !isNegatedKeyword("homestay|home stay|nha dan")) filters.loai_luu_tru = "HOMESTAY";
      else if (/(penthouse|penhouse|can ho cao cap|tang cao)/.test(textForRoomAttrs) && !isNegatedKeyword("penthouse|penhouse|can ho cao cap")) filters.loai_luu_tru = "PENTHOUSE";
      else if (/(hotel|khach san)/.test(textForRoomAttrs) && !isNegatedKeyword("hotel|khach san")) filters.loai_luu_tru = "HOTEL";
    }

    if (/\bking\b/.test(normalizedText) && !isNegatedKeyword("giuong king|king")) filters.loai_giuong = "King";
    else if (/\bqueen\b/.test(normalizedText) && !isNegatedKeyword("giuong queen|queen")) filters.loai_giuong = "Queen";
    else if (/\b(twin|2 giuong|hai giuong)\b/.test(normalizedText) && !isNegatedKeyword("twin|2 giuong|hai giuong")) filters.loai_giuong = "Twin";
    else if (/\b(giuong don|single)\b/.test(normalizedText) && !isNegatedKeyword("giuong don|single")) filters.loai_giuong = "Single";
    else if (/\b(giuong doi|double)\b/.test(normalizedText) && !isNegatedKeyword("giuong doi|double")) filters.loai_giuong = "Double";

    const wantsBeachTrip = /(\bdi bien\b|du lich bien|nghi bien|tam bien|ra bien|gan bien|sat bien|view bien|bien dep|beach|sea|ocean|muon.*bien|can.*bien|tim.*bien)/.test(normalizedText)
      && !/(khong|ko|không|chua|chưa).*(bien|beach|sea|ocean)/.test(normalizedText);

    if (/\b(view|huong|nhin ra)\s+(bien|sea|ocean)\b|\b(sea|ocean)\s*view\b/.test(normalizedText)) filters.view_phong = "Biển";
    else if (/\b(view|huong|nhin ra)\s+(ho boi|be boi|pool)\b|\bpool\s*view\b/.test(normalizedText)) filters.view_phong = "Hồ bơi";
    else if (/\b(view|huong|nhin ra)\s+(rung thong)\b/.test(normalizedText)) filters.view_phong = "Rừng thông";
    else if (/\b(view|huong|nhin ra)\s+(hoang hon|sunset)\b/.test(normalizedText)) filters.view_phong = "Hoàng hôn";
    else if (/\b(view|huong|nhin ra)\s+(pho co)\b/.test(normalizedText)) filters.view_phong = "Phố cổ";
    else if (/\b(view|huong|nhin ra)\s+(cho noi)\b/.test(normalizedText)) filters.view_phong = "Chợ nổi";
    else if (/\b(view|huong|nhin ra)\s+(song|river)\b|\briver\s*view\b/.test(normalizedText)) filters.view_phong = "Sông";
    else if (/\b(view|huong|nhin ra)\s+(ho|lake)\b|\blake\s*view\b/.test(normalizedText)) filters.view_phong = "Hồ";
    else if (/\b(view|huong|nhin ra)\s+(vuon|san vuon|garden)\b|\bgarden\s*view\b/.test(normalizedText)) filters.view_phong = "Vườn";
    else if (/\b(view|huong|nhin ra)\s+(thanh pho|pho|skyline|city)\b|\bcity\s*view\b/.test(normalizedText)) filters.view_phong = "Thành phố";

    if (!filters.hotel_name && !filters.loai_luu_tru && /(nghi duong bien|resort bien|sat bien|view bien|o bien)/.test(normalizedText)) {
      filters.loai_luu_tru = "RESORT";
    }

    const destinationAliases: Array<{ pattern: RegExp; value: string; city: string; district?: string }> = [
      { pattern: /(nui ong cam|ong cam|nui cam|thien cam son|that son|chua van linh|phat di lac)/, value: "Núi Ông Cấm", city: "An Giang" },
      { pattern: /(ha tien|mui nai|thach dong|nui da dung)/, value: "Hà Tiên", city: "Kien Giang", district: "Ha Tien" },
      { pattern: /(cho noi cai rang|cai rang)/, value: "Chợ nổi Cái Răng", city: "Can Tho" },
      { pattern: /(ba na|bana|cau vang)/, value: "Bà Nà Hills", city: "Da Nang" },
      { pattern: /(my khe|bien my khe)/, value: "Biển Mỹ Khê", city: "Da Nang" },
      { pattern: /(hoi an|pho co hoi an)/, value: "Phố cổ Hội An", city: "Quang Nam" },
      { pattern: /(nha trang|tran phu)/, value: "Biển Trần Phú Nha Trang", city: "Khanh Hoa" },
      { pattern: /(vinwonders|vinpearl)/, value: "VinWonders Nha Trang", city: "Khanh Hoa" },
      { pattern: /(ho xuan huong|cho dem da lat|da lat)/, value: "Đà Lạt", city: "Lam Dong" },
      { pattern: /\b(sa pa|sapa|fansipan)\b/, value: "Sa Pa", city: "Lao Cai" },
      { pattern: /\b(moc chau)\b/, value: "Mộc Châu", city: "Son La" },
      { pattern: /(phu quoc|duong dong|bai sao|an thoi)/, value: "Dương Đông Phú Quốc", city: "Kien Giang", district: "Phu Quoc" },
      { pattern: /\b(con dao|con lon|dam trau|dat doc)\b/, value: "Côn Đảo", city: "Ba Ria - Vung Tau", district: "Con Dao" },
      { pattern: /\b(ho tram|xuyen moc)\b/, value: "Hồ Tràm", city: "Ba Ria - Vung Tau", district: "Xuyen Moc" },
      { pattern: /\b(long hai|long dien)\b/, value: "Long Hải", city: "Ba Ria - Vung Tau", district: "Long Dien" },
      { pattern: /\b(vung tau|bai sau|bai truoc|thuy van|nghinh phong)\b/, value: "Vũng Tàu", city: "Ba Ria - Vung Tau", district: "Vung Tau" },
      { pattern: /\bba ria\b/, value: "Vũng Tàu", city: "Ba Ria - Vung Tau" },
      { pattern: /(nguyen hue|cho ben thanh|sai gon|ho chi minh|hcm)/, value: "Phố đi bộ Nguyễn Huệ", city: "Ho Chi Minh" },
      // ── Destinations mới bổ sung ──
      { pattern: /\b(quy nhon|eo gio|bai xep|ghenh rang|ky co)\b/, value: "Quy Nhơn", city: "Binh Dinh" },
      { pattern: /\b(phu yen|ganh da dia|vung ro|tuy hoa|mui dien)\b/, value: "Phú Yên", city: "Phu Yen" },
      { pattern: /\b(hue|kinh thanh hue|dai noi|lang tu duc|cho dong ba)\b/, value: "Kinh thành Huế", city: "Hue" },
      { pattern: /\b(cat ba|dao cat ba|lan ha)\b/, value: "Đảo Cát Bà", city: "Hai Phong", district: "Cat Hai" },
      { pattern: /\bdo son\b/, value: "Đồ Sơn", city: "Hai Phong", district: "Do Son" },
      { pattern: /\bhai phong\b/, value: "Hải Phòng", city: "Hai Phong" },
      { pattern: /\b(ninh binh|trang an|tam coc|bich dong|hang mua)\b/, value: "Tràng An Ninh Bình", city: "Ninh Binh" },
      { pattern: /\b(phan thiet|mui ne|doi cat|suoi tien)\b/, value: "Mũi Né Phan Thiết", city: "Binh Thuan" },
      { pattern: /\b(ha long|vinh ha long|sung sot|halong)\b/, value: "Vịnh Hạ Long", city: "Quang Ninh" },
      { pattern: /\b(song han|cau rong|ban dao son tra)\b/, value: "Cầu Rồng Đà Nẵng", city: "Da Nang" },
      { pattern: /\b(ho guom|pho co ha noi|hoan kiem|lang bac)\b/, value: "Hồ Gươm Hà Nội", city: "Ha Noi" },
      { pattern: /\b(ninh kieu|ben ninh kieu)\b/, value: "Bến Ninh Kiều", city: "Can Tho" },
    ];
    const matchedDestination = !matchedHotel?.city
      ? destinationAliases.find((item) => item.pattern.test(normalizedText))
      : undefined;
    if (matchedDestination) {
      filters.dia_diem = matchedDestination.value;
      if (matchedDestination.city) {
        filters.hotel_city = matchedDestination.city;
      }
      if (matchedDestination.district) {
        filters.hotel_district = matchedDestination.district;
      }
    } else if (!filters.hotel_name && wantsBeachTrip) {
      filters.dia_diem = "Biển Mỹ Khê";
      filters.hotel_city = "Da Nang";
      filters.sort_by = "ai";
    }

    const namedCity = !matchedHotel?.city ? matchBookingRegion(message, cities) : null;
    if (namedCity) {
      if (filters.hotel_city && this.normalizeForAi(filters.hotel_city) !== this.normalizeForAi(namedCity)) filters.dia_diem = "";
      filters.hotel_city = namedCity;
    }

    // ── Guest count: digits ("2 người") + Vietnamese spoken words ("hai người", "ba người", "mười hai người") ──
    const vnNumberWords: Record<string, number> = {
      "một": 1, "mot": 1,
      "hai": 2,
      "ba": 3,
      "bốn": 4, "bon": 4, "tư": 4,
      "năm": 5, "lăm": 5, "lam": 5,
      "sáu": 6, "sau": 6,
      "bảy": 7, "bẩy": 7, "bay": 7,
      "tám": 8, "tam": 8,
      "chín": 9, "chin": 9,
      "mười": 10, "muoi": 10, "chục": 10
    };
    const parseSpokenCount = (rawCount: string): number => {
      const cleaned = rawCount.trim().toLowerCase().replace(/\s+/g, " ");
      if (/^\d+$/.test(cleaned)) return Number(cleaned);
      const teen = cleaned.match(/^(?:mười|muoi)\s+(một|mot|hai|ba|bốn|bon|tư|lăm|lam|năm|sáu|sau|bảy|bay|tám|tam|chín|chin)$/);
      if (teen) return 10 + (vnNumberWords[teen[1]] || 0);
      const twenty = cleaned.match(/^hai\s+(?:mươi|muoi)(?:\s+(mốt|mot|hai|ba|bốn|bon|tư|lăm|lam|sáu|sau|bảy|bay|tám|tam|chín|chin))?$/);
      if (twenty) return 20 + (twenty[1] === "mốt" ? 1 : (vnNumberWords[twenty[1] || ""] || 0));
      return vnNumberWords[cleaned] || 0;
    };
    const countToken = String.raw`(?:\d+|(?:hai|ba|bốn|năm|sáu|bảy|tám|chín)\s+mươi(?:\s+(?:mốt|hai|ba|bốn|tư|lăm|sáu|bảy|tám|chín))?|mười(?:\s+(?:một|hai|ba|bốn|tư|lăm|năm|sáu|bảy|tám|chín))?|một|hai|ba|bốn|tư|năm|sáu|bảy|bẩy|tám|chín)`;
    const parseExtendedSpokenCount = (rawCount: string): number => {
      const direct = parseSpokenCount(rawCount);
      if (direct > 0) return direct;
      const cleaned = rawCount.trim().toLowerCase().replace(/\s+/g, " ");
      const tensM = cleaned.match(/^(hai|ba|bốn|bon|tư|năm|nam|sáu|sau|bảy|bay|tám|tam|chín|chin)\s+(?:mươi|muoi|chục|chuc)(?:\s+(mốt|mot|hai|ba|bốn|bon|tư|lăm|lam|sáu|sau|bảy|bay|tám|tam|chín|chin))?$/);
      if (tensM) {
        const tensBase = (vnNumberWords[tensM[1]] || 0) * 10;
        const onesVal = tensM[2] === "mốt" ? 1 : (vnNumberWords[tensM[2] || ""] || 0);
        return tensBase + onesVal;
      }
      const hundredM = cleaned.match(/^(một|mot|hai|ba|bốn|bon|năm|nam|sáu|sau|bảy|bay|tám|tam|chín|chin)\s+(?:trăm|tram)$/);
      if (hundredM) return (vnNumberWords[hundredM[1]] || 0) * 100;
      return 0;
    };

    // Composite family / couple + children: "2 người lớn 1 trẻ em", "hai vợ chồng và 1 bé", "vợ chồng mình với 2 con nhỏ"
    const adultsPlusKidsMatch = text.match(
      new RegExp(
        String.raw`(?:(${countToken})\s*(?:người\s+lớn|nguoi\s+lon)|(?:hai|2)?\s*(?:vợ\s+chồng(?:\s+mình)?|vo\s+chong(?:\s+minh)?))\s*(?:và|va|với|voi|cùng|cung|kèm|kem|,|\+)?\s*(${countToken})\s*(?:trẻ\s+em|tre\s+em|trẻ\s+nhỏ|tre\s+nho|em\s+bé|em\s+be|bé|be|đứa\s+con|dua\s+con|con\s+nhỏ|con\s+nho|con|cháu)(?![a-zà-ỹ])`,
        "iu"
      )
    );
    const multiCouplesMatch = text.match(new RegExp(String.raw`(${countToken})\s*(?:cặp\s+vợ\s+chồng|cap\s+vo\s+chong|cặp\s+đôi|cap\s+doi)(?![a-zà-ỹ])`, "iu"));
    const guestMatch = text.match(new RegExp(String.raw`(?:^|[\s,;(])(${countToken})\s*(?:người(?:\s+lớn|\s+ở)?|nguoi(?:\s+lon|\s+o)?|khách|khach|pax)(?![a-zà-ỹ])`, "iu"));
    // Noun-first & verb-preposition forms: "chỉnh lại số người ở lên ba", "chỉnh lại số người ở thành 3", "sửa số khách xuống hai", "số người là 4"
    const nounFirstGuestMatch = text.match(
      new RegExp(
        String.raw`(?:số\s*(?:lượng\s*)?(?:người|khách)(?:\s*(?:ở|đi|lưu\s*trú))?|so\s*(?:luong\s*)?(?:nguoi|khach)(?:\s*(?:o|di|luu\s*tru))?|lượng\s*khách|luong\s*khach)\s*(?:chỉnh(?:\s*lại)?|chinh(?:\s*lai)?|sửa(?:\s*lại)?|sua(?:\s*lai)?|đổi(?:\s*lại)?|doi(?:\s*lai)?|tăng|tang|nâng|nang|giảm|giam|hạ|ha|cập\s*nhật|cap\s*nhat)?\s*(?:lên|len|xuống|xuong|thành|thanh|sang|còn|con|là|la|:|=)?\s*(${countToken})(?![\s]*(?:triệu|trieu|tr\b|củ|cu\b|k\b|nghìn|nghin|ngàn|ngan|đêm|dem|ngày|ngay|phòng|phong|sao|tháng|thang|%))(?![a-zà-ỹ0-9])`,
        "iu"
      )
    );
    const verbFirstGuestMatch = text.match(
      new RegExp(
        String.raw`(?:chỉnh|chinh|sửa|sua|đổi|doi|cập\s*nhật|cap\s*nhat|tăng|tang|nâng|nang|giảm|giam|hạ|ha)(?:\s*lại|\s*lai)?\s*(?:số\s*(?:lượng\s*)?(?:người|khách)(?:\s*ở|\s*đi)?\s*|so\s*(?:luong\s*)?(?:nguoi|khach)(?:\s*o|\s*di)?\s*)?(?:lên|len|xuống|xuong|thành|thanh|sang|còn|con|là|la)\s*(${countToken})(?:\s*(?:người(?:\s*ở)?|nguoi(?:\s*o)?|khách|khach|pax))?(?![\s]*(?:triệu|trieu|tr\b|củ|cu\b|k\b|nghìn|nghin|ngàn|ngan|đêm|dem|ngày|ngay|phòng|phong|sao|tháng|thang|%))(?![a-zà-ỹ0-9])`,
        "iu"
      )
    );
    // "mình/tôi và N bạn/người" → N+1
    const meAndFriendsMatch = text.match(new RegExp(String.raw`(?:minh|tôi|mình)\s+(?:và|va|với|voi|cùng|cung)\s+(${countToken})\s*(?:ban|bạn|nguoi|người)(?![a-zà-ỹ])`, "iu"));
    // "cả nhà N người", "nhóm N người", "đoàn N người"
    const groupMatch = text.match(new RegExp(String.raw`(?:cả nhà|ca nha|nhóm|nhom|đoàn|doan|gia đình|gia dinh)\s+(${countToken})\s*(?:nguoi|người|khach|khách)?(?![a-zà-ỹ])`, "iu"));
    if (adultsPlusKidsMatch) {
      const adults = adultsPlusKidsMatch[1] ? parseExtendedSpokenCount(adultsPlusKidsMatch[1]) : 2;
      const kids = parseExtendedSpokenCount(adultsPlusKidsMatch[2]);
      if (adults + kids > 0) filters.so_khach = adults + kids;
    } else if (multiCouplesMatch && parseExtendedSpokenCount(multiCouplesMatch[1]) >= 1) {
      filters.so_khach = parseExtendedSpokenCount(multiCouplesMatch[1]) * 2;
    } else if (groupMatch && parseExtendedSpokenCount(groupMatch[1]) > 0) {
      filters.so_khach = parseExtendedSpokenCount(groupMatch[1]);
    } else if (meAndFriendsMatch && parseExtendedSpokenCount(meAndFriendsMatch[1]) > 0) {
      filters.so_khach = parseExtendedSpokenCount(meAndFriendsMatch[1]) + 1;
    } else if (nounFirstGuestMatch && parseExtendedSpokenCount(nounFirstGuestMatch[1]) > 0) {
      filters.so_khach = parseExtendedSpokenCount(nounFirstGuestMatch[1]);
    } else if (verbFirstGuestMatch && parseExtendedSpokenCount(verbFirstGuestMatch[1]) > 0) {
      filters.so_khach = parseExtendedSpokenCount(verbFirstGuestMatch[1]);
    } else if (guestMatch && parseExtendedSpokenCount(guestMatch[1]) > 0) {
      filters.so_khach = parseExtendedSpokenCount(guestMatch[1]);
    } else if (/\b(di mot minh|di 1 minh|o mot minh|o 1 minh|mot minh|1 minh|doc hanh|cong tac mot minh|cong tac 1 minh)\b/.test(normalizedText)) {
      filters.so_khach = 1;
    } else if (/\b(dan|dua|cung)\s+(?:bo me|ba ma|ong ba)\b/.test(normalizedText)) {
      filters.so_khach = 3;
    } else if (/\bcho\s+(?:bo me|ba ma|ong ba)\b/.test(normalizedText)) {
      filters.so_khach = 2;
    } else if (/(cap doi|couple|trang mat|honeymoon|hai vo chong|2 vo chong|vo chong minh|vo chong toi|hai dua|2 dua|nguoi yeu|ban gai|ban trai|ba xa|ong xa|nua kia|crush|hen ho|ky niem ngay cuoi)/.test(normalizedText)) {
      filters.so_khach = 2;
    } else if (/(gia dinh|family|co tre em|có trẻ em|em be|bo me|phu huynh|ong ba lon tuoi|nguoi lon tuoi|nguoi gia)/.test(normalizedText)) {
      filters.so_khach = 4;
    }

    // Shorthand Vietnamese currency: "1tr5" / "1 triệu 5" / "2 củ 8" / "nửa triệu" / "nửa củ" / "500 ngàn" / "hai mươi ngàn"
    const halfMillionMatch = !budgetRangeMatch && /\b(?:nửa|nua)\s*(?:triệu|trieu|củ|cu)\b/iu.test(text);
    const fewHundredThousandMatch = !budgetRangeMatch && !halfMillionMatch && /\b(?:vài|vai)\s*(?:trăm|tram)\s*(?:nghìn|nghin|ngàn|ngan|k|cành|canh)?\b/iu.test(text);
    const shorthandMillionFraction = !budgetRangeMatch && !halfMillionMatch && text.match(/(?:^|[\s,;(])(\d{1,2}|một|mot|hai|ba|bốn|bon|năm|nam|sáu|sau|bảy|bay|tám|tam|chín|chin)\s*(?:tr|triệu|trieu|củ|cu)\s*(rưỡi|ruoi|\d{1,3}|một|mot|hai|ba|bốn|bon|năm|nam|lăm|lam|sáu|sau|bảy|bay|tám|tam|chín|chin)(?![a-zà-ỹ0-9])/iu);
    const budgetMatch = !budgetRangeMatch && !halfMillionMatch && !shorthandMillionFraction && text.match(/(\d+(?:[.,]\d+)?)\s*(tr|triệu|trieu|củ|cu|k|nghin|nghìn|ngan|ngàn|cành|canh|xị|xi|vnđ|vnd|đồng|dong|đ)(?![a-zà-ỹ])/iu);
    const spokenMillionMatch = !budgetRangeMatch && !halfMillionMatch && !shorthandMillionFraction && !budgetMatch && text.match(new RegExp(String.raw`(?:^|[\s,;(])(${countToken})\s*(?:triệu|trieu|củ|cu)(?![a-zà-ỹ])`, "iu"));
    const spokenThousandToken = String.raw`(?:(?:một|hai|ba|bốn|năm|sáu|bảy|tám|chín)\s+trăm|(?:hai|ba|bốn|tư|năm|sáu|bảy|tám|chín)\s+(?:mươi|chục)(?:\s+(?:mốt|hai|ba|bốn|tư|lăm|sáu|bảy|tám|chín))?|mười(?:\s+(?:một|hai|ba|bốn|tư|lăm|năm|sáu|bảy|tám|chín))?|một|hai|ba|bốn|năm|sáu|bảy|tám|chín)`;
    const spokenThousandMatch = !budgetRangeMatch && !halfMillionMatch && !shorthandMillionFraction && !budgetMatch && !spokenMillionMatch && text.match(new RegExp(String.raw`(?:^|[\s,;(])(${spokenThousandToken})\s*(?:nghìn|nghin|ngàn|ngan|cành|canh)(?![a-zà-ỹ])`, "iu"));
    let parsedBudget = 0;
    if (halfMillionMatch) {
      parsedBudget = 500_000;
    } else if (fewHundredThousandMatch) {
      parsedBudget = 600_000;
      filters.gia_den = 800_000;
    } else if (shorthandMillionFraction) {
      const whole = parseExtendedSpokenCount(shorthandMillionFraction[1]);
      const tailRaw = shorthandMillionFraction[2].toLowerCase();
      let extra = 0;
      if (tailRaw === "rưỡi" || tailRaw === "ruoi") {
        extra = 500_000;
      } else if (/^\d+$/.test(tailRaw)) {
        extra = tailRaw.length === 1 ? Number(tailRaw) * 100_000 : tailRaw.length === 2 ? Number(tailRaw) * 10_000 : Number(tailRaw) * 1_000;
      } else {
        extra = parseExtendedSpokenCount(tailRaw) * 100_000;
      }
      if (whole > 0) parsedBudget = whole * 1_000_000 + extra;
    } else if (budgetMatch) {
      const raw = Number(budgetMatch[1].replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
      const unit = budgetMatch[2].toLowerCase();
      if (["tr", "triệu", "trieu", "củ", "cu"].includes(unit)) {
        parsedBudget = Math.round(raw * 1_000_000);
      } else if (["k", "nghin", "nghìn", "ngan", "ngàn", "cành", "canh"].includes(unit)) {
        parsedBudget = Math.round(raw * 1_000);
      } else if (["xị", "xi"].includes(unit)) {
        parsedBudget = Math.round(raw * 100_000);
      } else if (raw >= 1000) {
        parsedBudget = Math.round(raw);
      }
    } else if (spokenMillionMatch) {
      const base = parseExtendedSpokenCount(spokenMillionMatch[1]);
      if (base > 0) parsedBudget = base * 1_000_000;
    } else if (spokenThousandMatch) {
      const base = parseExtendedSpokenCount(spokenThousandMatch[1]);
      if (base > 0) parsedBudget = base * 1_000;
    } else if (!filters.gia_tu && !filters.gia_den) {
      // Shorthand unitless single price explicitly labeled by "giá / tầm giá / mức giá / ngân sách" (e.g. "giá tầm 20", "giá khoảng 30", "giá dưới 25")
      const bareSingleLabeledPrice = text.match(
        /(?:giá|gia|tầm\s*giá|tam\s*gia|mức\s*giá|muc\s*gia|ngân\s*sách|ngan\s*sach)\s*(?:phòng\s*)?(?:tầm|tam|khoảng|khoang|cỡ|co|dưới|duoi|trên|tren|quanh)?\s*(\d{1,3})(?!\s*(?:\/|[.,]\d|tháng|thang|ngày|ngay|đêm|dem|người|nguoi|khách|khach|phòng|phong|sao|%|m2|mét|met|tuổi|tuoi|giờ|gio|phút|phut))(?![a-zà-ỹ0-9])/iu
      );
      if (bareSingleLabeledPrice) {
        const n = Number(bareSingleLabeledPrice[1]);
        if (n >= 1 && n <= 9) parsedBudget = n * 1_000_000;
        else if (n >= 10 && n <= 999) parsedBudget = n * 1_000;
      }
    }
    if (parsedBudget > 0) {
      filters.gia_goi_y = parsedBudget;
      if (/(duoi|toi da|khong qua|khong vuot qua|quay dau|do lai|tro xuong|nho hon|<=|under|max)/.test(normalizedText)) {
        filters.gia_den = parsedBudget;
      } else if (/(tren|toi thieu|it nhat|tro len|>=|over|min\b)/.test(normalizedText)) {
        filters.gia_tu = parsedBudget;
      }
    } else if (!filters.sort_by && /\b(re re|gia re|gia mem|hat de|sinh vien|binh dan|tiet kiem|re hon|thap hon|gia thap|mem hon|re nhat|thap nhat)\b/.test(normalizedText)) {
      filters.sort_by = "price_asc";
    }

    const isoDates = [...message.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)].map((item) => item[1]);
    if (isoDates[0]) filters.ngay_nhan = isoDates[0];
    if (isoDates[1]) filters.ngay_tra = isoDates[1];
    // "từ ngày 10 tháng 12 đến ngày 20 tháng 12", "10/12 - 20/12", "từ 10 đến 20 tháng 12"...
    const spokenRange = filters.ngay_nhan ? null : parseVietnameseDateRange(message);
    if (spokenRange) {
      filters.ngay_nhan = spokenRange.checkin;
      if (spokenRange.checkout) filters.ngay_tra = spokenRange.checkout;
    }

    const durationScanText = text.replace(
      /\b(?:\d+(?:[.,]\d+)?|một|mot|hai|ba|bốn|bon|năm|nam|sáu|sau|bảy|bay|tám|tam|chín|chin|mười|muoi)\s*(?:triệu|trieu|tr|củ|cu|k|nghìn|nghin|ngàn|ngan|cành|canh|xị|xi|vnđ|vnd|đồng|dong|đ)\s*(?:\/|một|mot|1|mỗi|moi)?\s*(?:đêm|dem|ngày|ngay)\b/giu,
      " "
    );
    const nightMatch = durationScanText.match(new RegExp(String.raw`(?:^|[\s,;(])(${countToken})\s*(?:đêm|dem|night|nights)(?![a-zà-ỹ])`, "iu"));
    const dayDurationMatch = !nightMatch && durationScanText.match(new RegExp(String.raw`(?<!từ\s)(?<!đến\s)(?<!mùng\s)(?:^|[\s,;(])(${countToken})\s*(?:ngày|ngay)(?!\s*\d)(?![a-zà-ỹ])`, "iu"));
    const requestedNights = nightMatch
      ? Math.max(1, parseSpokenCount(nightMatch[1]))
      : dayDurationMatch
        ? Math.max(1, parseSpokenCount(dayDurationMatch[1]))
        : 0;
    const today = dayjs().startOf("day");
    const setRange = (checkin: ReturnType<typeof dayjs>, nights: number) => {
      filters.ngay_nhan = checkin.format("YYYY-MM-DD");
      filters.ngay_tra = checkin.add(Math.max(1, nights), "day").format("YYYY-MM-DD");
    };

    // ── Extended date parsing ──
    // "thứ N tuần này/sau" + "chủ nhật tuần này/sau": thứ 2=1, ..., thứ 7=6, chủ nhật=0
    const thuMatch = normalizedText.match(/\b(?:thu\s+(2|3|4|5|6|7|hai|ba|tu|nam|sau|bay)|(chu nhat|cn))\b/);
    const dayOfWeekMap: Record<string, number> = { "2": 1, "hai": 1, "3": 2, "ba": 2, "4": 3, "tu": 3, "5": 4, "nam": 4, "6": 5, "sau": 5, "7": 6, "bay": 6, "chu nhat": 0, "cn": 0 };
    // "dịp 30/4", "30/4-1/5", "Noel", "Giáng sinh", "Tết dương lịch", "Valentine", "Quốc khánh"
    const holidayMatch = text.match(/\b(30\/4|1\/5|2\/9|1\/1|14\/2|24\/12|25\/12)\b/);
    const namedHolidayMatch = normalizedText.match(/\b(noel|giang sinh|tet duong lich|tet tay|valentine|le tinh nhan|quoc khanh|giai phong)\b/);
    // "tháng N [năm Y]": tháng 12, tháng 3 năm sau (only when NOT preceded by an explicit day like "31 tháng 4" or "20 đến 15 tháng 12")
    const monthMatch = !/(?:\d{1,2}|ngay|mung)\s+thang\s+\d{1,2}\b/.test(normalizedText)
      ? normalizedText.match(/\bthang\s+(\d{1,2})(?:\s+nam\s+(\d{4}))?\b/)
      : null;
    // "cuối tháng [này]", "đầu tháng [sau]"
    const endMonthMatch = normalizedText.match(/\b(cuoi|dau|giua)\s+thang(\s+(nay|sau))?\b/);

    if (!filters.ngay_nhan && /\b(hom nay|toi nay|dem nay|chieu nay|trua nay|today|tonight)\b/.test(normalizedText)) {
      setRange(today, requestedNights || 1);
    } else if (
      !filters.ngay_nhan &&
      (/\b(ngay mai|toi mai|dem mai|sang mai|trua mai|chieu mai|bua mai|tomorrow)\b/.test(normalizedText) ||
        /\b(?:di|o|nhan(?:\s+phong)?|dat(?:\s+phong)?|tu)\s+mai\b/.test(normalizedText) ||
        /^mai(?:\s+\d+\s*(?:dem|ngay|nguoi|khach))?$/.test(normalizedText.trim()))
    ) {
      setRange(today.add(1, "day"), requestedNights || 1);
    } else if (!filters.ngay_nhan && /\b(ngay kia|moi kia|ngay mot|bua kia|di mot|o mot)\b/.test(normalizedText)) {
      setRange(today.add(2, "day"), requestedNights || 1);
    } else if (!filters.ngay_nhan && /(cuoi tuan sau|weekend sau|next weekend)/.test(normalizedText)) {
      const daysUntilSaturday = (6 - today.day() + 7) % 7;
      setRange(today.add(daysUntilSaturday + 7, "day"), requestedNights || 2);
    } else if (!filters.ngay_nhan && /\b(cuoi tuan nay|weekend nay|cuoi tuan|weekend)\b/.test(normalizedText) && !/\bcuoi tuan truoc\b/.test(normalizedText)) {
      const daysUntilSaturday = (6 - today.day() + 7) % 7;
      setRange(today.add(daysUntilSaturday || 7, "day"), requestedNights || 2);
    } else if (!filters.ngay_nhan && /\bdau tuan sau\b/.test(normalizedText)) {
      const daysUntilMonday = ((1 - today.day() + 7) % 7) || 7;
      setRange(today.add(daysUntilMonday, "day"), requestedNights || 2);
    } else if (!filters.ngay_nhan && /\bgiua tuan sau\b/.test(normalizedText)) {
      let daysUntilWed = (3 - today.day() + 7) % 7;
      if (daysUntilWed <= 2) daysUntilWed += 7;
      setRange(today.add(daysUntilWed, "day"), requestedNights || 2);
    } else if (!filters.ngay_nhan && thuMatch) {
      // "thứ 7 tuần này", "thứ 6 tuần sau", "thứ 7 - chủ nhật", "t6 đến cn"
      const dowKey = thuMatch[1] || thuMatch[2] || "";
      const targetDow = dayOfWeekMap[dowKey] ?? -1;
      if (targetDow >= 0) {
        const afterFirstDow = normalizedText.slice((thuMatch.index ?? 0) + thuMatch[0].length);
        const secondDowM = afterFirstDow.match(/^\s*(?:-|den|toi|qua|va)?\s*(?:thu\s+(2|3|4|5|6|7|hai|ba|tu|nam|sau|bay)|(chu nhat|cn))\b/);
        const endDowKey = secondDowM ? (secondDowM[1] || secondDowM[2] || "") : "";
        const endDow = endDowKey ? (dayOfWeekMap[endDowKey] ?? -1) : -1;
        const spanFromDowPair = endDow >= 0 && endDow !== targetDow ? ((endDow - targetDow + 7) % 7) : 0;
        const isNextWeek = /tuan sau|tuần sau/.test(normalizedText);
        let diff = (targetDow - today.day() + 7) % 7;
        if (diff === 0) diff = 7; // same weekday → next occurrence
        if (isNextWeek && targetDow !== 0) diff += 7;
        else if (isNextWeek && targetDow === 0 && today.day() !== 0) diff += 7;
        setRange(today.add(diff, "day"), requestedNights || spanFromDowPair || (targetDow === 0 ? 1 : 2));
      }
    } else if (!filters.ngay_nhan && (holidayMatch || namedHolidayMatch)) {
      const holidayDates: Record<string, [number, number, number]> = {
        "30/4": [3, 30, 3],
        "giai phong": [3, 30, 3],
        "1/5": [4, 1, 3],
        "2/9": [8, 2, 3],
        "quoc khanh": [8, 2, 3],
        "1/1": [0, 1, 2],
        "tet duong lich": [0, 1, 2],
        "tet tay": [0, 1, 2],
        "14/2": [1, 14, 1],
        "valentine": [1, 14, 1],
        "le tinh nhan": [1, 14, 1],
        "24/12": [11, 24, 2],
        "25/12": [11, 25, 2],
        "noel": [11, 24, 2],
        "giang sinh": [11, 24, 2]
      };
      const key = holidayMatch?.[1] || namedHolidayMatch?.[1] || "";
      const [mon, day, defaultNights] = holidayDates[key] ?? [];
      if (mon !== undefined) {
        let d = dayjs().month(mon).date(day).startOf("day");
        if (d.isBefore(today)) d = d.add(1, "year");
        setRange(d, requestedNights || defaultNights || 2);
      }
    } else if (!filters.ngay_nhan && monthMatch) {
      const mon = Number(monthMatch[1]) - 1;
      const yr = monthMatch[2] ? Number(monthMatch[2]) : (today.month() > mon ? today.year() + 1 : today.year());
      if (mon >= 0 && mon <= 11) {
        const checkin = dayjs().year(yr).month(mon).date(1).startOf("month");
        setRange(checkin.isAfter(today) ? checkin : today.add(1, "day"), requestedNights || 2);
      }
    } else if (!filters.ngay_nhan && endMonthMatch) {
      const part = endMonthMatch[1]; // cuoi|dau|giua
      const isNext = /sau/.test(endMonthMatch[3] || "");
      const ref = isNext ? today.add(1, "month") : today;
      const checkin = part === "cuoi"
        ? ref.endOf("month").subtract(3, "day")
        : part === "dau"
          ? ref.startOf("month").add(1, "day")
          : ref.date(15);
      setRange(checkin.isBefore(today) ? today.add(1, "day") : checkin, requestedNights || 2);
    } else if (!filters.ngay_nhan && /(dip le|dip tet|le tet|tet nguyen dan|tet|mung 1 tet)/.test(normalizedText)) {
      // Tết nguyên đán — approximate late January / early February next year
      const tetYear = today.month() > 1 ? today.year() + 1 : today.year();
      setRange(dayjs(`${tetYear}-01-28`), requestedNights || 5);
    }

    if (filters.ngay_nhan && !filters.ngay_tra && requestedNights) {
      filters.ngay_tra = dayjs(filters.ngay_nhan).add(requestedNights, "day").format("YYYY-MM-DD");
    } else if (spokenRange && !filters.ngay_tra && holidayMatch) {
      filters.ngay_tra = dayjs(filters.ngay_nhan).add(3, "day").format("YYYY-MM-DD");
    } else if (filters.ngay_nhan && !filters.ngay_tra) {
      filters.ngay_tra = dayjs(filters.ngay_nhan).add(1, "day").format("YYYY-MM-DD");
    }

    const parsedNights = filters.ngay_nhan && filters.ngay_tra
      ? Math.max(1, dayjs(filters.ngay_tra).diff(dayjs(filters.ngay_nhan), "day"))
      : 0;
    if (parsedBudget > 0 && parsedNights > 0 && /(tong|tat ca|ca chuyen|ca ky|total|all in|all-in)/.test(normalizedText)) {
      const nightlyBudget = Math.max(1, Math.floor(parsedBudget / parsedNights));
      filters.gia_goi_y = nightlyBudget;
      if (filters.gia_den) filters.gia_den = nightlyBudget;
    }

    return filters;
  }

  private applyConversationalRefinement(
    message: string,
    rawFilters: Partial<SearchBookingInput>,
    hasContext: boolean
  ): Partial<SearchBookingInput> {
    const text = this.normalizeForAi(message);
    const filters = { ...rawFilters };
    const currentBudget = Number(filters.gia_goi_y || filters.gia_den || 0);
    const hasExplicitBudget = /(\d+(?:[.,]\d+)?)\s*(tr|triệu|trieu|củ|cu|k|nghin|nghìn|ngan|ngàn|cành|canh|xị|xi|vnđ|vnd|đồng|dong|đ)(?![a-zà-ỹ])|\b(nửa|nua)\s*(triệu|trieu|củ|cu)\b/iu.test(message);
    const isFollowUp = hasContext && this.detectRefinementIntent(message, true) !== null;

    if (/(khong can|bo|bỏ|khỏi|khong uu tien|không ưu tiên).*(view|bien|biển)/.test(text)) {
      filters.view_phong = "";
    }

    if (/(khong can|bo|bỏ|khỏi).*(gan bien|gần biển|bien|biển|dia diem|địa điểm)/.test(text)) {
      filters.dia_diem = "";
    }

    if (!isFollowUp) {
      return filters;
    }

    const mentionsBothCheaperAndHigher =
      /(re hon|rẻ hơn|thap hon|thấp hơn)/.test(text) &&
      /(cao cap hon|cao cấp hơn|cao hon|cao hơn|dat hon|đắt hơn)/.test(text);

    if (!mentionsBothCheaperAndHigher && !hasExplicitBudget && /(re hon|rẻ hơn|thap hon|thấp hơn|gia thap|giá thấp|re nhat|rẻ nhất|thap nhat|thấp nhất|mem hon|mềm hơn|tiet kiem hon|tiết kiệm hơn|gia tot hon|giá tốt hơn|it tien hon|ít tiền hơn|binh dan hon|bình dân hơn|giam xuong|giảm xuống)/.test(text)) {
      if (currentBudget > 0) {
        const minBudgetFloor = currentBudget < 100000 ? 5000 : 100000;
        const reducedBudget = Math.max(minBudgetFloor, Math.round(currentBudget * 0.85));
        filters.gia_goi_y = reducedBudget;
        filters.gia_den = reducedBudget;
      }
      if (!/(villa|suite|penthouse|standard|superior|deluxe|family)/.test(text)) {
        filters.loai_phong = "";
      }
      filters.gia_tu = 0;
      filters.sort_by = "price_asc";
    }

    if (!mentionsBothCheaperAndHigher && !hasExplicitBudget && /(cao cap hon|cao cấp hơn|cao hon|cao hơn|dat hon|đắt hơn|sang hon|sang hơn|vip hon|vip hơn|tot hon|tốt hơn|xin hon|xịn hơn)/.test(text)) {
      if (currentBudget > 0) {
        filters.gia_tu = Math.max(0, Math.round(currentBudget * 0.75));
        filters.gia_den = Math.round(currentBudget * 1.45);
        filters.gia_goi_y = Math.round(currentBudget * 1.2);
      }
      if (!filters.loai_phong || /standard/i.test(filters.loai_phong)) {
        filters.loai_phong = "Suite";
      }
      filters.sort_by = "ai";
    }

    if (/(gan hon|gần hơn|sat hon|sát hơn|sat bien|sát biển|gan bien hon|gần biển hơn|gan trung tam hon|gần trung tâm hơn)/.test(text)) {
      filters.sort_by = "distance";
    }

    if (/(rong hon|rộng hơn|thoai mai hon|thoải mái hơn|family|gia dinh|gia đình|tre em|trẻ em)/.test(text)) {
      if (!filters.loai_phong || /standard|deluxe/i.test(filters.loai_phong)) {
        filters.loai_phong = "Family";
      }
      if (Number(filters.so_khach || 0) < 3 && /(gia dinh|gia đình|tre em|trẻ em)/.test(text)) {
        filters.so_khach = 4;
      }
      filters.sort_by = "capacity_fit";
    }

    // ── Sprint 2+: Điều chỉnh số đêm & số người (hỗ trợ cả chữ số lẫn tiếng nói "hai đêm", "ba người") ──
    const spokenDigitWordMap: Record<string, number> = {
      mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10
    };
    const parseDeltaNum = (tok: string) => (/^\d+$/.test(tok) ? parseInt(tok, 10) : (spokenDigitWordMap[tok] || 0));
    const numTokPat = String.raw`(\d+|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|muoi)`;

    const addNightsMatch = text.match(new RegExp(String.raw`\b(them|thêm|tang them|keo dai them)\s+${numTokPat}\s*(dem|đêm|ngay|ngày)\b`));
    const setNightsMatch = text.match(new RegExp(String.raw`\b(doi sang|đổi sang|doi thanh|chuyen sang|dat|đặt|di|đi|o|ở|luu tru|lưu trú)\s+${numTokPat}\s*(dem|đêm|ngay|ngày)\b`));
    const subNightsMatch = text.match(new RegExp(String.raw`\b(bot|bớt|giam|giảm|rut ngan)\s+${numTokPat}\s*(dem|đêm|ngay|ngày)\b`));

    if (filters.ngay_nhan) {
      const checkin = dayjs(filters.ngay_nhan);
      const currentNights = filters.ngay_tra
        ? Math.max(1, dayjs(filters.ngay_tra).diff(checkin, "day")) : 1;

      if (addNightsMatch && parseDeltaNum(addNightsMatch[2]) > 0) {
        const extra = parseDeltaNum(addNightsMatch[2]);
        filters.ngay_tra = checkin.add(currentNights + extra, "day").format("YYYY-MM-DD");
      } else if (setNightsMatch && parseDeltaNum(setNightsMatch[2]) > 0) {
        const nights = Math.max(1, parseDeltaNum(setNightsMatch[2]));
        filters.ngay_tra = checkin.add(nights, "day").format("YYYY-MM-DD");
      } else if (subNightsMatch && parseDeltaNum(subNightsMatch[2]) > 0) {
        const sub = parseDeltaNum(subNightsMatch[2]);
        const newNights = Math.max(1, currentNights - sub);
        filters.ngay_tra = checkin.add(newNights, "day").format("YYYY-MM-DD");
      }
    }

    const addGuestMatch = text.match(new RegExp(String.raw`\b(them|thêm|tang them|tăng thêm)\s+${numTokPat}\s*(nguoi|người|khach|khách)\b`));
    const subGuestMatch = text.match(new RegExp(String.raw`\b(bot|bớt|giam bot|giảm bớt)\s+${numTokPat}\s*(nguoi|người|khach|khách)\b`));
    const setGuestMatch = text.match(new RegExp(String.raw`\b(doi sang|đổi sang|doi thanh|đổi thành|chuyen sang|chinh lai|chỉnh lại|sua lai|sửa lại|tang len|tăng lên|nang len|giam xuong|giảm xuống|con)\s+${numTokPat}\s*(nguoi|người|khach|khách)\b`));
    const setNounGuestMatch = text.match(new RegExp(String.raw`\b(?:so nguoi|số người|so khach|số khách)(?:\s*(?:o|ở|di|đi))?\s*(?:len|lên|xuong|xuống|thanh|thành|sang|con|còn|la|là)?\s*${numTokPat}\b`));

    const curGuests = Number(filters.so_khach || 0);
    if (addGuestMatch && parseDeltaNum(addGuestMatch[2]) > 0) {
      filters.so_khach = curGuests + parseDeltaNum(addGuestMatch[2]);
    } else if (subGuestMatch && parseDeltaNum(subGuestMatch[2]) > 0) {
      filters.so_khach = Math.max(1, curGuests - parseDeltaNum(subGuestMatch[2]));
    } else if (setGuestMatch && parseDeltaNum(setGuestMatch[2]) > 0) {
      filters.so_khach = Math.max(1, parseDeltaNum(setGuestMatch[2]));
    } else if (setNounGuestMatch && parseDeltaNum(setNounGuestMatch[1]) > 0) {
      filters.so_khach = Math.max(1, parseDeltaNum(setNounGuestMatch[1]));
    }

    return filters;
  }

  private resetStaleLocationContext(
    previousFilters: Partial<SearchBookingInput>,
    extractedFilters: Partial<SearchBookingInput>
  ): Partial<SearchBookingInput> {
    const nextFilters = { ...extractedFilters };
    const previousDestination = this.normalizeForAi(previousFilters.dia_diem || "");
    const previousCity = this.normalizeForAi(previousFilters.hotel_city || "");
    const previousHotel = this.normalizeForAi(previousFilters.hotel_name || "");
    const nextDestination = this.normalizeForAi(nextFilters.dia_diem || "");
    const nextCity = this.normalizeForAi(nextFilters.hotel_city || "");
    const nextHotel = this.normalizeForAi(nextFilters.hotel_name || "");
    const hasNewDestination = Boolean(nextDestination && nextDestination !== previousDestination);
    const hasNewCity = Boolean(nextCity && nextCity !== previousCity);
    const hasNewHotel = Boolean(nextHotel && nextHotel !== previousHotel);

    if (hasNewDestination || hasNewCity || hasNewHotel) {
      nextFilters.user_lat = 0;
      nextFilters.user_lng = 0;
      nextFilters.hotel_district = extractedFilters.hotel_district || "";
      nextFilters.hotel_name = extractedFilters.hotel_name || "";
      nextFilters.loai_phong = extractedFilters.loai_phong || "";
      nextFilters.loai_giuong = extractedFilters.loai_giuong || "";
      nextFilters.view_phong = extractedFilters.view_phong || "";
      nextFilters.loai_luu_tru = extractedFilters.loai_luu_tru || "";
    }

    if (hasNewHotel && !nextDestination && previousDestination) {
      nextFilters.dia_diem = "";
    }

    if (nextCity && !nextDestination && previousDestination) {
      nextFilters.dia_diem = "";
    }

    if (hasNewDestination && !nextCity && previousCity) {
      nextFilters.hotel_city = "";
    }

    return nextFilters;
  }

  private detectRefinementIntent(message: string, hasContext = false): string | null {
    const text = this.normalizeForAi(message);
    if (!hasContext) return null;

    if (/(re hon|rẻ hơn|thap hon|thấp hơn|gia thap|giá thấp|gia re|giá rẻ|gia mem|giá mềm|re nhat|rẻ nhất|thap nhat|thấp nhất|mem hon|mềm hơn|tiet kiem|tiết kiệm|gia tot hon|giá tốt hơn|it tien|ít tiền|binh dan|bình dân|giam xuong|giảm xuống)/.test(text)) {
      return "Tìm phương án tiết kiệm hơn từ nhu cầu trước";
    }

    if (/(cao cap|cao cấp|cao hon|cao hơn|dat hon|đắt hơn|sang hon|sang hơn|sang trong|vip hon|vip hơn|tot hon|tốt hơn|xin hon|xịn hơn)/.test(text)) {
      return "Nâng cấp chất lượng phòng từ nhu cầu trước";
    }

    if (/(gan hon|gần hơn|sat hon|sát hơn|sat bien|sát biển|gan bien|gần biển|gan trung tam|gần trung tâm)/.test(text)) {
      return "Ưu tiên vị trí gần hơn từ nhu cầu trước";
    }

    if (/(doi ngay|đổi ngày|doi sang|đổi sang|doi thanh|chuyen sang|chinh lai|chỉnh lại|sua lai|sửa lại|so nguoi|số người|so khach|số khách|them\s+(?:\d+|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\s*(?:dem|ngay|nguoi|khach)|bot\s+(?:\d+|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\s*(?:dem|ngay|nguoi|khach)|cuoi tuan|cuối tuần|ngay mai|ngày mai|ngay kia|ngày kia)/.test(text)) {
      return "Đổi thời gian hoặc quy mô lưu trú từ nhu cầu trước";
    }

    if (/(rong hon|rộng hơn|rong rai|thoang mat|yen tinh|family|gia dinh|gia đình|tre em|trẻ em)/.test(text)) {
      return "Ưu tiên phòng rộng hơn hoặc phù hợp gia đình";
    }

    if (/(so sanh|khac nhau|vi sao|tai sao|ly do|tot nhat|gioi thieu|noi ro hon|mo ta phong|review phong|chi tiet phong|thong tin chi tiet|dat ngay|dat luon|chot luon|chot cai nay|lay cai nay|chon cai nay|dat cai nay|ung cai nay|xem chi tiet|mo chi tiet|xem hinh|xem anh)/.test(text)) {
      return "Xem chi tiết, so sánh hoặc chốt phương án phòng đang gợi ý";
    }

    if (/(khong can|bo|bỏ|khỏi|khong uu tien|không ưu tiên)/.test(text)) {
      return "Loại bỏ một điều kiện từ nhu cầu trước";
    }

    return null;
  }

  private detectTravelerIntent(message: string, filters: Partial<SearchBookingInput>): BookingDecisionProfile["travelerIntent"] {
    const text = this.normalizeForAi(message);

    if (/(gia dinh|family|tre em|em be|bo me|phu huynh|nhom dong)/.test(text) || Number(filters.so_khach || 0) >= 4) {
      return "family";
    }

    if (/(cap doi|couple|honeymoon|trang mat|ky niem|lang man|romantic|nguoi yeu|ban gai|ban trai|ba xa|ong xa|hen ho|chill)/.test(text)) {
      return "couple";
    }

    if (/(cong tac|business|di lam|hop|meeting|hoi nghi|gan san bay|gan trung tam)/.test(text)) {
      return "business";
    }

    if (/(spa|nghi duong|thu gian|wellness|massage|yen tinh|yoga|chua lanh)/.test(text)) {
      return "wellness";
    }

    if (/(bien|beach|sea|ocean|tam bien|ngam hoang hon|dao|hai san)/.test(text)) {
      return "beach";
    }

    if (/(an uong|am thuc|hai san|cho dem|quan ngon|food|foodie|dac san)/.test(text)) {
      return "foodie";
    }

    if (/(leo nui|trekking|kham pha|phuot|tham quan nhieu|hang dong|song nuoc|trai nghiem)/.test(text)) {
      return "adventure";
    }

    if (/(vip|cao cap|sang|luxury|suite|penthouse|dep nhat|tot nhat|view dep)/.test(text)) {
      return "luxury";
    }

    if (/(re hon|thap hon|gia thap|re nhat|thap nhat|gia re|tiet kiem|mem hon|budget|duoi|khong qua)/.test(text)) {
      return "saving";
    }

    return "unknown";
  }

  private buildExperienceTags(intent: BookingDecisionProfile["travelerIntent"], filters: Partial<SearchBookingInput>, message: string) {
    const tags = new Set<string>();
    const text = this.normalizeForAi(message);

    if (intent !== "unknown") tags.add(intent);
    if (filters.view_phong) tags.add(`view:${filters.view_phong}`);
    if (filters.loai_luu_tru) tags.add(`stay:${filters.loai_luu_tru}`);
    if (filters.loai_phong) tags.add(`room:${filters.loai_phong}`);
    if (Number(filters.so_khach || 0) > 0) tags.add(`guests:${filters.so_khach}`);
    if (/(gan bien|bien|sea|ocean)/.test(text)) tags.add("near:beach");
    if (/(gan trung tam|trung tam|center|central)/.test(text)) tags.add("near:center");
    if (/(ma giam|khuyen mai|uu dai|voucher|coupon)/.test(text)) tags.add("deal-seeking");
    if (/(checkin som|check-in som|tra phong muon|late checkout)/.test(text)) tags.add("flexible-time");
    if (/(ho boi|hồ bơi|pool|be boi|bể bơi)/.test(text)) tags.add("amenity:pool");
    if (/(an sang|ăn sáng|breakfast|buffet)/.test(text)) tags.add("amenity:breakfast");
    if (/(spa|massage|xong hoi|xông hơi|jacuzzi)/.test(text)) tags.add("amenity:spa");
    if (/(dua don|đưa đón|san bay|sân bay|airport|xe dua)/.test(text)) tags.add("amenity:transfer");
    if (/(tre em|trẻ em|em be|bé|be|kid|kids)/.test(text)) tags.add("audience:kids");
    if (/(nguoi lon tuoi|người lớn tuổi|ong ba|ông bà|bo me|bố mẹ)/.test(text)) tags.add("audience:elderly");
    if (/(yen tinh|yên tĩnh|khong on|không ồn|nghi ngoi|nghỉ ngơi)/.test(text)) tags.add("mood:quiet");
    if (/(cho dem|chợ đêm|an uong|ăn uống|hai san|hải sản|am thuc|ẩm thực)/.test(text)) tags.add("mood:food");
    if (/(nghi le|nghỉ lễ|le|lễ|cao diem|cao điểm|cuoi tuan|cuối tuần)/.test(text)) tags.add("trip:peak");
    if (/(2 ngay 1 dem|2 ngày 1 đêm|ngan ngay|ngắn ngày|cuoi tuan|cuối tuần)/.test(text)) tags.add("trip:short");

    return Array.from(tags).slice(0, 12);
  }

  private hasProvidedGuestContactInfo(message: string): boolean {
    const raw = String(message || "").trim();
    if (!raw || raw.endsWith("?")) return false;
    if (/[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}/.test(raw) || /\ba\s*(?:còng|cong)\b/i.test(raw)) return true;
    if (/\b0[35789]\d{8}\b/.test(raw.replace(/[\s.-]/g, ""))) return true;
    if (/\b\d{12}\b/.test(raw.replace(/[\s.-]/g, ""))) return true;
    if (/(?:cccd|cmnd|căn\s*cước|chứng\s*minh)\s*(?:số|là|:)?\s*\d{9,12}/i.test(raw)) return true;
    if (/(?:họ\s*(?:và\s*)?tên|tên\s*(?:khách|người\s*nhận|tôi|mình)?\s*(?:là|:))\s*[A-Za-zÀ-ỹ]{2,}/i.test(raw)) return true;
    return false;
  }

  private detectIntent(message: string, filters?: Partial<SearchBookingInput>): AIIntent {
    const text = this.normalizeForAi(message);
    // A trip with a place or dates is a booking request even if it also mentions services or "nhận/trả phòng".
    const hasTripCriteria = Boolean(filters && (filters.dia_diem || filters.hotel_city || filters.ngay_nhan));
    const bookingDecisionSignal = /((tim|can|muon|goi y|tu van).*(phong|hotel|khach san|resort|homestay|penthouse|villa|view|giuong|gan bien|gan trung tam)|(\d+)\s*(nguoi|khach|pax).*(phong|hotel|khach san|resort|homestay|villa)|ngan sach|duoi\s*\d+|tren\s*\d+)/;

    if (this.isTravelInspirationRequest(text)) return "inspiration";
    if (/(tour|lich trinh|hanh trinh|tham quan|ve tham quan|goi du lich|combo du lich)/.test(text)) return "tour";
    if (/(tin tuc|viral|dia diem hot|diem den hot|blog|bai viet|binh luan|cam xuc|review diem den)/.test(text)) return "news";
    if (!hasTripCriteria && /(check[- ]?in|nhan phong|gio nhan phong)/.test(text)) return "checkin";
    if (!hasTripCriteria && /(check[- ]?out|tra phong|gio tra phong)/.test(text)) return "checkout";
    if (!hasTripCriteria && !this.hasProvidedGuestContactInfo(message) && /(ekyc|cccd|cmnd|xac thuc|dinh danh|selfie)/.test(text)) return "ekyc";
    if (/(thanh toan|payment|sepay|vietqr|qr|coc|tra tien|chuyen khoan)/.test(text)) return "payment";
    if (/(hoan tien|refund|huy phong|huy dat)/.test(text) || (!hasTripCriteria && /(doi lich|doi ngay)/.test(text))) return "refund";
    if (!hasTripCriteria && /(dich vu|spa|dua don|an sang|nha hang|massage|thue xe|san bay)/.test(text)) return "service";
    if (hasTripCriteria && /(dich vu|spa|dua don|an sang|massage|thue xe|san bay|nhan phong|tra phong)/.test(text)) return "booking";
    if (/(tai khoan|dang nhap|dang ky|mat khau|ho so|lich su|dat phong cua toi)/.test(text)) return "account";
    if (bookingDecisionSignal.test(text)) return "booking";
    if (/(ma giam|giam gia|khuyen mai|uu dai|voucher|coupon|code)/.test(text)) return "promotion";
    if (/(doi tac|dang co so|dang khach san|dang phong|chu khach san|dai ly|hop tac|kenh ban phong)/.test(text)) return "partner";
    if (/(gan toi|vi tri|ban do|map|khoang cach|duong di|gan dia diem|gan trung tam)/.test(text)) return "location";
    if (/(di|tim|can|muon).*(\d+)\s*(nguoi|khach|pax)/.test(text)) return "booking";
    if (/\b(phong|hotel|khach san|resort|homestay|penthouse|villa|luu tru|cho nghi|cho o|nghi duong|dat phong|gia|view|giuong)\b/.test(text)) return "booking";
    if (hasTripCriteria && (Number(filters?.so_khach || 0) > 0 || Boolean(filters?.ngay_nhan) || /\b(?:\d+|mot|hai|ba|bon|nam|sau)\s*(?:nguoi|khach|pax|dem)\b/.test(text))) return "booking";
    if (this.findDestinationInsight(message)) return "location";

    return "general";
  }

  private isTravelInspirationRequest(text: string) {
    const explicitBooking = /(phong|hotel|khach san|resort|homestay|penthouse|villa|dat phong|ngan sach|gia|duoi|tren|\d+\s*(nguoi|khach|pax)|check[- ]?in|check[- ]?out)/.test(text);
    if (explicitBooking) return false;

    return /(toi muon di bien|muon di bien|di bien|du lich bien|nghi bien|tam bien|ra bien|bien dep|beach|sea|ocean|cac noi dang hot|noi nao dang hot|diem den hot|dia diem hot|dang hot|viral|nghi le di dau|le di dau|dip le di dau|cuoi tuan di dau|nen di dau|di dau choi|goi y diem den|muon di choi|du lich o dau)/.test(text);
  }

  private async buildSmartAnswer(
    message: string,
    intent: AIIntent,
    filters: SearchBookingInput,
    recommendations: Awaited<ReturnType<AIService["recommendRooms"]>>,
    sentiment?: "frustrated" | "excited" | "urgent" | "neutral",
    memory?: { hasMemory: boolean; city: string | null; roomType: string | null }
  ): Promise<{
    answer: { title: string; body: string; bullets: string[] };
    contextCards: AIContextCard[];
    quickActions: AIQuickAction[];
  }> {
    switch (intent) {
      case "inspiration":
        return this.buildTravelInspirationAnswer(message, filters, recommendations);
      case "tour":
        return this.buildTourAnswer(message, filters);
      case "news":
        return this.buildNewsAnswer(message, filters);
      case "promotion":
        return this.buildPromotionAnswer();
      case "partner":
        return this.buildPartnerAnswer();
      case "location":
        return this.buildLocationAnswer(message, filters, recommendations);
      case "checkin":
      case "checkout":
      case "ekyc":
      case "payment":
      case "refund":
      case "service":
      case "account":
        return this.buildGuideAnswer(intent, filters, recommendations);
      case "booking":
      case "general":
      default:
        return this.buildBookingAnswer(filters, recommendations, intent, sentiment, memory);
    }
  }

  private async buildTourAnswer(message: string, filters: SearchBookingInput) {
    const normalized = this.normalizeForAi(message);
    const tourPayload = await this.tourService.listPackages({
      q: message,
      dia_diem: filters.dia_diem || "",
      hotel_city: filters.hotel_city || "",
      gia_den: filters.gia_goi_y || filters.gia_den || 0
    }, 4);
    const tours = tourPayload.packages.length
      ? tourPayload.packages
      : (await this.tourService.getFeaturedPackages(4));

    const cards: AIContextCard[] = tours.slice(0, 4).map((tour) => ({
      type: "tour",
      title: tour.name,
      subtitle: `${tour.destinationName || tour.destinationCity || "Điểm đến"} · ${tour.duration}`,
      meta: tour.includes || tour.type,
      badge: tour.type,
      price: `${tour.priceFormatted} / khách`,
      href: tour.bookingHref,
      imageUrl: tour.imageUrl
    }));

    const destinationLabel = filters.dia_diem || filters.hotel_city || (normalized.includes("can tho") ? "Cần Thơ" : "");

    return {
      answer: {
        title: destinationLabel ? `Có tour phù hợp cho ${destinationLabel}.` : "Mình gợi ý vài gói tour đang phù hợp.",
        body: "Bạn có thể chọn tour theo điểm đến, thời lượng, ngân sách và số người. Khi đã ưng lịch trình, gửi yêu cầu tour để nhân viên chốt ngày đi và chi tiết đón/trả.",
        bullets: [
          "Nên ghép tour với phòng gần điểm tham quan để giảm thời gian di chuyển.",
          "Nếu đi gia đình, ưu tiên tour có đưa đón và thời lượng rõ ràng.",
          "Có thể hỏi tiếp: 'tour nào hợp cho 4 người ở Cần Thơ?'"
        ]
      },
      contextCards: cards,
      quickActions: [
        { label: "Xem tất cả tour", href: "/tours", primary: true },
        { label: "Tìm phòng gần điểm tour", href: this.buildBookingSearchHref(filters) },
        { label: "Gợi ý tour gia đình", prompt: "Gợi ý tour phù hợp cho gia đình có trẻ em" }
      ]
    };
  }

  private async buildNewsAnswer(message: string, filters: SearchBookingInput) {
    const text = this.normalizeForAi(message);
    const articles = await this.newsService.listArticles();
    const matched = articles.filter((article) => {
      const haystack = this.normalizeForAi([
        article.title,
        article.location,
        article.category,
        article.summary,
        article.tags.join(" ")
      ].join(" "));
      return (filters.hotel_city && haystack.includes(this.normalizeForAi(filters.hotel_city)))
        || (filters.dia_diem && haystack.includes(this.normalizeForAi(filters.dia_diem)))
        || text.split(/\s+/).some((word) => word.length >= 5 && haystack.includes(word));
    });
    const picked = (matched.length ? matched : articles).slice(0, 4);

    return {
      answer: {
        title: "Có tin tức điểm đến để bạn tham khảo trước khi đặt.",
        body: "Mình đang ưu tiên các bài có ảnh, điểm viral, cảm xúc và bình luận để khách hiểu điểm đến trước khi chọn phòng hoặc tour.",
        bullets: [
          "Tin tức phù hợp để xem điểm nào đang hot và nên đi khung giờ nào.",
          "Sau khi xem bài, bạn có thể tìm phòng gần địa điểm đó ngay.",
          "Có thể thả cảm xúc hoặc bình luận ở trang tin tức."
        ]
      },
      contextCards: picked.map((article) => ({
        type: "news" as const,
        title: article.title,
        subtitle: `${article.location} · ${article.category}`,
        meta: `${article.viralScore} hot score · ${article.comments.length} bình luận`,
        badge: "Tin tức",
        href: `/news/${encodeURIComponent(article.slug)}`,
        imageUrl: article.imageUrl
      })),
      quickActions: [
        { label: "Mở trang tin tức", href: "/news", primary: true },
        { label: "Tìm phòng theo điểm đến", href: this.buildBookingSearchHref(filters) },
        { label: "Điểm nào đang hot?", prompt: "Điểm đến nào đang hot và nên đặt phòng khu nào?" }
      ]
    };
  }

  private async buildTravelInspirationAnswer(
    message: string,
    filters: SearchBookingInput,
    recommendations: Awaited<ReturnType<AIService["recommendRooms"]>>
  ) {
    const text = this.normalizeForAi(message);
    const mode: "beach" | "hot" | "holiday" = /(bien|beach|sea|ocean)/.test(text)
      ? "beach"
      : /(nghi le|dip le|le di dau|cuoi tuan|ngay nghi)/.test(text)
        ? "holiday"
        : "hot";
    const top = recommendations.top_pick;
    const cards = await this.buildInspirationCards(mode, top);
    const roomHint = top
      ? `Phòng nên xem trước: ${top.khachSan} · ${top.soPhong}, ${top.tinhThanh}, giá khoảng ${Number(top.gia || 0).toLocaleString("vi-VN")} đ / đêm.`
      : "Sau khi chọn điểm đến, bạn chỉ cần bổ sung số khách, ngày ở và ngân sách để hệ thống lọc phòng sát hơn.";

    const copy = {
      beach: {
        title: "Nếu muốn đi biển, mình gợi ý vài hướng dễ chốt.",
        body: "Mình ưu tiên các nơi có dữ liệu phòng trong hệ thống, dễ di chuyển và có thể chuyển nhanh sang bước đặt phòng. Nếu chưa rõ đi đâu, nên bắt đầu bằng biển Mỹ Khê/Đà Nẵng vì có nhiều phương án lưu trú, sau đó so với Hà Tiên, Phú Quốc hoặc Nha Trang.",
        bullets: [
          "Biển Mỹ Khê/Đà Nẵng: dễ đặt phòng, hợp 2-3 ngày, có thể ghép Bà Nà hoặc Hội An.",
          "Hà Tiên/Mũi Nai: hợp nghỉ ngắn, đồ ăn địa phương, lịch trình nhẹ và ít phải chạy nhiều điểm.",
          "Phú Quốc/Nha Trang: hợp nghỉ dưỡng rõ hơn, nên chốt sớm nếu đi cuối tuần hoặc dịp lễ.",
          roomHint
        ],
        actions: [
          { label: "Xem phòng biển Mỹ Khê", href: "/booking/search?dia_diem=Bi%E1%BB%83n%20M%E1%BB%B9%20Kh%C3%AA&hotel_city=Da%20Nang&view_phong=Bi%E1%BB%83n", primary: true },
          { label: "So sánh các biển", prompt: "So sánh biển Mỹ Khê, Hà Tiên, Phú Quốc và Nha Trang để chọn nơi phù hợp" },
          { label: "Tìm phòng biển dưới 2 triệu", prompt: "Tìm phòng biển dưới 2 triệu cho 2 người, ưu tiên sạch đẹp và dễ di chuyển" }
        ]
      },
      hot: {
        title: "Các nơi đang được quan tâm có thể chia theo kiểu đi.",
        body: "Nếu muốn chọn nhanh, nên xem điểm đến theo mục đích: đi trải nghiệm, đi nghỉ dưỡng, đi check-in hay đi gia đình. Mình sẽ gắn luôn phòng/tour gần điểm đó để bạn không phải tự lọc lại từ đầu.",
        bullets: [
          "Trải nghiệm văn hóa: Chợ nổi Cái Răng, Hội An.",
          "Check-in/gia đình: Đà Nẵng - Bà Nà Hills.",
          "Nghỉ dưỡng biển: Phú Quốc, Mỹ Khê hoặc Hà Tiên/Mũi Nai.",
          roomHint
        ],
        actions: [
          { label: "Xem điểm đang hot", href: "/news", primary: true },
          { label: "Tìm phòng gần điểm hot", prompt: "Tìm phòng gần điểm đến đang hot, ưu tiên dễ di chuyển và giá hợp lý" },
          { label: "Gợi ý cuối tuần", prompt: "Cuối tuần này nên đi đâu, có phòng nào dễ chốt?" }
        ]
      },
      holiday: {
        title: "Nếu đi dịp nghỉ lễ, nên chọn điểm dễ di chuyển và còn nhiều phương án phòng.",
        body: "Dịp nghỉ lễ thường đông, nên ưu tiên nơi có nhiều lựa chọn lưu trú, chính sách hủy rõ và không phải di chuyển quá nhiều trong ngày đầu. Mình sẽ gợi ý theo độ dài chuyến đi trước, rồi mới chốt phòng.",
        bullets: [
          "2 ngày 1 đêm: Hà Tiên/Mũi Nai, Cần Thơ hoặc Đà Lạt nếu muốn lịch trình nhẹ.",
          "3 ngày 2 đêm: Đà Nẵng - Mỹ Khê - Hội An hoặc Phú Quốc nếu muốn nghỉ dưỡng biển.",
          "Đi gia đình: ưu tiên khách sạn/resort có hồ bơi, ăn sáng, dịch vụ đưa đón và chính sách hủy rõ.",
          roomHint
        ],
        actions: [
          { label: "Tìm phòng dịp lễ", href: this.buildBookingSearchHref({ ...filters, sort_by: "ai" }), primary: true },
          { label: "Lập lịch 2 ngày 1 đêm", prompt: "Gợi ý lịch trình nghỉ lễ 2 ngày 1 đêm, dễ đi và có phòng phù hợp" },
          { label: "Đi gia đình dịp lễ", prompt: "Gợi ý nơi đi nghỉ lễ cho gia đình có trẻ em, cần phòng sạch và tiện di chuyển" }
        ]
      }
    }[mode];

    return {
      answer: {
        title: copy.title,
        body: copy.body,
        bullets: copy.bullets
      },
      contextCards: cards.slice(0, 6),
      quickActions: copy.actions
    };
  }

  private async buildInspirationCards(mode: "beach" | "hot" | "holiday", topPick: ScoredRoom | null): Promise<AIContextCard[]> {
    const beachCards: AIContextCard[] = [
      {
        type: "destination",
        title: "Biển Mỹ Khê",
        subtitle: "Đà Nẵng · biển dễ chốt phòng",
        meta: "Hợp khách muốn đi biển nhưng chưa biết chọn đâu; dễ ghép Bà Nà, Hội An, ăn uống và resort ven biển.",
        badge: "Dễ chốt",
        href: "/booking/search?dia_diem=Bi%E1%BB%83n%20M%E1%BB%B9%20Kh%C3%AA&hotel_city=Da%20Nang&view_phong=Bi%E1%BB%83n",
        imageUrl: "/uploads/destinations/da-nang-ba-na.jpg"
      },
      {
        type: "destination",
        title: "Hà Tiên - Mũi Nai",
        subtitle: "Kiên Giang · nghỉ ngắn ngày",
        meta: "Biển nhẹ, đồ ăn địa phương, hợp lịch trình 2 ngày 1 đêm hoặc nối tuyến miền Tây.",
        badge: "Nghỉ ngắn",
        href: "/booking/search?dia_diem=H%C3%A0%20Ti%C3%AAn&hotel_city=Kien%20Giang&view_phong=Bi%E1%BB%83n",
        imageUrl: "/uploads/destinations/phu-quoc.jpg"
      },
      {
        type: "destination",
        title: "Phú Quốc",
        subtitle: "Kiên Giang · nghỉ dưỡng biển đảo",
        meta: "Hợp khách muốn resort, sunset, tour đảo và lịch trình ít phải di chuyển.",
        badge: "Nghỉ dưỡng",
        href: "/booking/search?dia_diem=D%C6%B0%C6%A1ng%20%C4%90%C3%B4ng%20Ph%C3%BA%20Qu%E1%BB%91c&hotel_city=Kien%20Giang&view_phong=Bi%E1%BB%83n",
        imageUrl: "/uploads/destinations/phu-quoc.jpg"
      },
      {
        type: "destination",
        title: "Nha Trang",
        subtitle: "Khánh Hòa · biển thành phố",
        meta: "Hợp nhóm thích biển, ăn uống, tour đảo và nhiều hoạt động trong cùng một thành phố.",
        badge: "Nhiều hoạt động",
        href: "/booking/search?dia_diem=Bi%E1%BB%83n%20Tr%E1%BA%A7n%20Ph%C3%BA%20Nha%20Trang&hotel_city=Khanh%20Hoa&view_phong=Bi%E1%BB%83n",
        imageUrl: "/uploads/destinations/nha-trang.jpg"
      }
    ];
    const holidayCards: AIContextCard[] = [
      beachCards[0],
      {
        type: "destination",
        title: "Đà Lạt",
        subtitle: "Lâm Đồng · đi chậm, mát, dễ nghỉ",
        meta: "Hợp cặp đôi, gia đình hoặc nhóm bạn muốn cà phê, chợ đêm, hồ Tuyền Lâm và lịch trình nhẹ.",
        badge: "Mát mẻ",
        href: "/booking/search?dia_diem=%C4%90%C3%A0%20L%E1%BA%A1t&hotel_city=Lam%20Dong",
        imageUrl: "/uploads/destinations/sa-pa.jpg"
      },
      {
        type: "destination",
        title: "Chợ nổi Cái Răng",
        subtitle: "Cần Thơ · miền Tây cuối tuần",
        meta: "Hợp lịch trình sáng sớm, ăn uống địa phương và nghỉ ngắn ít ngày.",
        badge: "Trải nghiệm",
        href: "/booking/search?dia_diem=Ch%E1%BB%A3%20n%E1%BB%95i%20C%C3%A1i%20R%C4%83ng&hotel_city=Can%20Tho",
        imageUrl: "/uploads/destinations/can-tho-cai-rang.jpg"
      },
      beachCards[1]
    ];
    const hotArticles = await this.newsService.getFeaturedArticles(4);
    const hotCards: AIContextCard[] = hotArticles.map((article) => ({
      type: "news" as const,
      title: article.location,
      subtitle: `${article.category} · ${article.viralScore} hot score`,
      meta: article.summary,
      badge: "Đang hot",
      href: `/news/${encodeURIComponent(article.slug)}`,
      imageUrl: article.imageUrl
    }));
    const roomCard: AIContextCard[] = topPick ? [{
      type: "room",
      title: `${topPick.khachSan} · ${topPick.soPhong}`,
      subtitle: `${topPick.loaiLuuTruTen || "Lưu trú"} · ${topPick.loaiPhong} · ${topPick.tinhThanh}`,
      meta: topPick.recommendation.summary,
      badge: "Phòng nên xem",
      price: `${Number(topPick.gia || 0).toLocaleString("vi-VN")} đ / đêm`,
      href: `/booking/rooms/${topPick.id}/detail`
    }] : [];

    if (mode === "beach") return [...(await this.enrichDestinationCardsWithRoomHints(beachCards)), ...roomCard];
    if (mode === "holiday") return [...(await this.enrichDestinationCardsWithRoomHints(holidayCards)), ...roomCard];
    return [...(await this.enrichDestinationCardsWithRoomHints(hotCards)), ...roomCard];
  }

  private async enrichDestinationCardsWithRoomHints(cards: AIContextCard[]): Promise<AIContextCard[]> {
    return Promise.all(cards.map(async (card) => {
      if (!card.href || !card.href.startsWith("/booking/search")) return card;

      try {
        const url = new URL(card.href, "http://bento.local");
        const filters = searchBookingSchema.parse({
          dia_diem: url.searchParams.get("dia_diem") || "",
          hotel_city: url.searchParams.get("hotel_city") || "",
          view_phong: url.searchParams.get("view_phong") || "",
          so_khach: 2,
          sort_by: "ai"
        });
        const payload = await this.bookingService.searchRooms(filters);
        const room = payload.items.find((item) => !this.hasSuspiciousRoomPrice(item));
        if (!room) return card;

        const roomHint = `Gợi ý xem trước: ${room.khachSan} · ${room.soPhong}, từ ${Number(room.gia || 0).toLocaleString("vi-VN")} đ / đêm.`;
        return {
          ...card,
          price: `${Number(room.gia || 0).toLocaleString("vi-VN")} đ / đêm`,
          meta: [card.meta, roomHint].filter(Boolean).join(" ")
        };
      } catch {
        return card;
      }
    }));
  }

  private async buildPromotionAnswer() {
    await expireOutdatedPromotions();
    const result = await query<{
      id: number;
      maGiamGia: string | null;
      tenChuongTrinh: string;
      ngayBatDau: string | null;
      ngayKetThuc: string | null;
      mucUuDai: number;
      loaiUuDai: string;
      doiTuong: string | null;
    }>(
      `
        SELECT
          makhuyenmai AS id,
          magiamgia AS "maGiamGia",
          tenchuongtrinh AS "tenChuongTrinh",
          ngaybatdau AS "ngayBatDau",
          ngayketthuc AS "ngayKetThuc",
          mucuudai AS "mucUuDai",
          loaiuudai AS "loaiUuDai",
          doituong AS "doiTuong"
        FROM khuyenmai
        WHERE trangthai = 'DangApDung'
          AND (ngaybatdau IS NULL OR ngaybatdau <= CURRENT_DATE)
          AND (ngayketthuc IS NULL OR ngayketthuc >= CURRENT_DATE)
        ORDER BY ngayketthuc ASC NULLS LAST, makhuyenmai DESC
        LIMIT 5
      `
    );
    const promotions = result.rows;

    return {
      answer: {
        title: promotions.length ? "Đây là các mã giảm giá còn hạn." : "Hiện chưa có mã giảm giá đang mở.",
        body: promotions.length
          ? "Bạn có thể nhập mã khi tạo đặt phòng. Mã hết hạn sẽ được hệ thống tự khóa và không hiển thị trong luồng đặt phòng."
          : "Bạn vẫn có thể đặt phòng theo giá niêm yết, hoặc quay lại mục khuyến mãi khi hệ thống mở chương trình mới.",
        bullets: promotions.length
          ? [
              "Ưu tiên mã có ngày kết thúc gần nếu điều kiện phù hợp.",
              "Khi check-out hoặc tạo booking, hệ thống sẽ kiểm tra trạng thái mã trước khi áp dụng.",
              "Nếu mã không nhận, hãy kiểm tra hạn dùng và điều kiện tối thiểu."
            ]
          : ["Có thể nhập nhu cầu tìm phòng theo ngân sách để thay thế ưu đãi."]
      },
      contextCards: promotions.map((promo) => ({
        type: "promotion" as const,
        title: promo.maGiamGia || promo.tenChuongTrinh,
        subtitle: promo.tenChuongTrinh,
        meta: `Hạn: ${promo.ngayBatDau ? dayjs(promo.ngayBatDau).format("DD/MM/YYYY") : "Không giới hạn"} - ${promo.ngayKetThuc ? dayjs(promo.ngayKetThuc).format("DD/MM/YYYY") : "Không giới hạn"}`,
        badge: String(promo.loaiUuDai).toUpperCase() === "PERCENT" ? `${Number(promo.mucUuDai)}%` : formatMoney(promo.mucUuDai),
        href: "/booking/search"
      })),
      quickActions: [
        { label: "Tìm phòng áp mã", href: "/booking/search", primary: true },
        { label: "Hỏi mã phù hợp", prompt: "Mã giảm giá nào phù hợp cho chuyến đi 2 đêm?" }
      ]
    };
  }

  private buildPartnerAnswer() {
    return {
      answer: {
        title: "Bento Booking là nền tảng nhiều cơ sở lưu trú toàn quốc.",
        body: "Khách sạn, resort, homestay, penthouse, villa hoặc đại lý lưu trú có thể làm việc với hệ thống để đăng cơ sở, phòng, giá, ảnh, vị trí bản đồ, tiện ích và chính sách bán phòng.",
        bullets: [
          "Đối tác cần chuẩn bị thông tin pháp lý, địa chỉ, tọa độ, ảnh, loại phòng và bảng giá.",
          "Sau khi được duyệt, cơ sở sẽ xuất hiện trong tìm kiếm, bản đồ, gợi ý đặt phòng và luồng đặt phòng.",
          "Quản lý có thể theo dõi phòng, booking, khuyến mãi, hoàn tiền và vận hành tập trung."
        ]
      },
      contextCards: [
        {
          type: "guide" as const,
          title: "Quy trình đăng cơ sở",
          subtitle: "Gửi thông tin -> duyệt dữ liệu -> mở bán phòng -> theo dõi booking",
          meta: "Dành cho đối tác lưu trú",
          badge: "Partner",
          href: "/#travel-partner"
        }
      ],
      quickActions: [
        { label: "Xem mục đối tác", href: "/#travel-partner", primary: true },
        { label: "Gửi email đối tác", href: "mailto:partners@bentobooking.vn" },
        { label: "Cần chuẩn bị gì?", prompt: "Đối tác khách sạn cần chuẩn bị gì để đăng cơ sở lên hệ thống?" }
      ]
    };
  }

  private async buildLocationAnswer(
    message: string,
    filters: SearchBookingInput,
    recommendations: Awaited<ReturnType<AIService["recommendRooms"]>>
  ) {
    const destinationInsight = this.findDestinationInsight(message, filters);
    if (destinationInsight) {
      return this.buildDestinationTripAnswer(destinationInsight, filters, recommendations);
    }

    const destinations = await this.findDestinations(message, filters);
    const cards: AIContextCard[] = destinations.map((item) => ({
      type: "destination",
      title: item.name,
      subtitle: `${item.type || "Điểm đến"} · ${item.city || "Việt Nam"}`,
      meta: item.summary || item.address || "Có thể tìm cơ sở lưu trú gần khu vực này.",
      badge: "Bản đồ",
      href: `/booking/search?dia_diem=${encodeURIComponent(item.name)}`
    }));
    const top = recommendations.top_pick;
    if (top) {
      cards.unshift({
        type: "room",
        title: `${top.khachSan} · ${top.soPhong}`,
        subtitle: `${top.loaiLuuTruTen || "Lưu trú"} · ${top.tinhThanh}`,
        meta: top.userDistanceLabel ? `Cách vị trí của bạn khoảng ${top.userDistanceLabel}` : top.recommendation.summary,
        price: `${Number(top.gia || 0).toLocaleString("vi-VN")} đ / đêm`,
        badge: "Gần phù hợp",
        href: `/booking/rooms/${top.id}/detail`
      });
    }

    return {
      answer: {
        title: "Bạn có thể tìm phòng theo vị trí và bản đồ.",
        body: "Bật quyền truy cập vị trí để hệ thống tính khoảng cách từ bạn đến cơ sở lưu trú, hoặc nhập địa điểm như Chợ nổi Cái Răng, Bà Nà Hills, Biển Mỹ Khê để xem hotel/resort/homestay gần đó.",
        bullets: [
          "Nút 'Dùng vị trí của tôi' sẽ ưu tiên nơi gần bạn nhất.",
          "Mỗi cơ sở có bản đồ, tọa độ và link xem đường đi.",
          "Nếu đi du lịch, nên so sánh khoảng cách tới điểm tham quan và trung tâm."
        ]
      },
      contextCards: cards.slice(0, 4),
      quickActions: [
        { label: "Mở tìm phòng gần địa điểm", href: this.buildBookingSearchHref({ ...filters, sort_by: "distance" }), primary: true },
        { label: "Tìm gần Chợ nổi Cái Răng", prompt: "Tìm phòng gần Chợ nổi Cái Răng cho 2 người" },
        { label: "Tìm gần Biển Mỹ Khê", prompt: "Tìm resort gần Biển Mỹ Khê" }
      ]
    };
  }

  private buildDestinationTripAnswer(
    insight: DestinationInsight,
    filters: SearchBookingInput,
    recommendations: Awaited<ReturnType<AIService["recommendRooms"]>>
  ) {
    const rooms = [
      recommendations.top_pick,
      ...recommendations.alternatives
    ].filter((room): room is ScoredRoom => Boolean(room));
    const uniqueRooms = Array.from(new Map(rooms
      .filter((room) => this.isRoomRelevantToDestination(room, insight))
      .map((room) => [room.id, room])).values()).slice(0, 3);
    const searchFilters = {
      ...filters,
      dia_diem: insight.canonicalName,
      hotel_city: filters.hotel_city || insight.city,
      sort_by: "distance" as const
    };
    const primaryRoomIsFallback = uniqueRooms[0] ? this.isRoomFallbackForDestination(uniqueRooms[0], insight) : false;
    const bookingHref = primaryRoomIsFallback && uniqueRooms[0]
      ? this.buildBookingSearchHref({ ...filters, dia_diem: "", hotel_city: uniqueRooms[0].tinhThanh, sort_by: "ai" })
      : this.buildBookingSearchHref(searchFilters);
    const hotelBullet = uniqueRooms[0]
      ? primaryRoomIsFallback
        ? `Phương án đặt phòng thay thế nên xem: ${uniqueRooms[0].khachSan} · ${uniqueRooms[0].soPhong} ở ${uniqueRooms[0].tinhThanh}. ${insight.fallbackBookingNote || "Đây là lựa chọn mở rộng theo tuyến đi, không phải khách sạn sát điểm đến."}`
        : `Gợi ý lưu trú nên xem trước: ${uniqueRooms[0].khachSan} · ${uniqueRooms[0].soPhong}${uniqueRooms[0].nearbyPlaceName ? `, gần ${uniqueRooms[0].nearbyPlaceName}${uniqueRooms[0].nearbyDistanceLabel ? ` khoảng ${uniqueRooms[0].nearbyDistanceLabel}` : ""}` : `, thuộc khu vực ${uniqueRooms[0].tinhThanh}`}.`
      : `Kho phòng chưa có cơ sở sát ${insight.canonicalName}; hệ thống sẽ mở rộng sang ${insight.suggestedStayAreas.join(", ")} để bạn vẫn có phương án lưu trú thực tế.`;

    const contextCards: AIContextCard[] = [
      {
        type: "destination",
        title: insight.canonicalName,
        subtitle: `${insight.category} · ${insight.region}`,
        meta: insight.summary,
        badge: "Điểm đến",
        href: this.buildBookingSearchHref(searchFilters),
        imageUrl: insight.imageUrl
      },
      ...uniqueRooms.map((room) => ({
        type: "room" as const,
        title: `${room.khachSan} · ${room.soPhong}`,
        subtitle: `${room.loaiLuuTruTen || "Lưu trú"} · ${room.loaiPhong} · ${room.tinhThanh}`,
        meta: this.isRoomFallbackForDestination(room, insight)
          ? `${insight.fallbackBookingNote || "Phương án mở rộng theo tuyến đi khi chưa có phòng sát điểm đến."} ${room.recommendation.summary}`
          : room.nearbyPlaceName
          ? `Gần ${room.nearbyPlaceName}${room.nearbyDistanceLabel ? ` khoảng ${room.nearbyDistanceLabel}` : ""}. ${room.recommendation.summary}`
          : `${room.recommendation.summary} Ưu tiên khu ${insight.suggestedStayAreas.join(", ")} để di chuyển thuận hơn.`,
        badge: this.isRoomFallbackForDestination(room, insight) ? "Phương án thay thế" : room.recommendation.label,
        price: `${Number(room.gia || 0).toLocaleString("vi-VN")} đ / đêm`,
        href: `/booking/rooms/${room.id}/detail`
      })),
      {
        type: "guide",
        title: `${this.currentMonthLabel()} nên đi như thế nào?`,
        subtitle: insight.visitThisMonth[0] || "Nên kiểm tra thời tiết và đi vào khung giờ sáng.",
        meta: insight.visitThisMonth.slice(1).join(" "),
        badge: "Thời điểm"
      },
      {
        type: "guide",
        title: "Hoạt động nên thử",
        subtitle: insight.activities.slice(0, 2).join(" · "),
        meta: insight.activities.slice(2).join(" "),
        badge: "Lịch trình"
      },
      {
        type: "guide",
        title: "Cần mang và cần tránh",
        subtitle: insight.packing.slice(0, 2).join(" · "),
        meta: `Tránh: ${insight.avoid.slice(0, 2).join("; ")}.`,
        badge: "Chuẩn bị"
      }
    ];

    return {
      answer: {
        title: insight.canonicalName,
        body: insight.summary,
        bullets: [
          `Vị trí: ${insight.region}; nên ưu tiên lưu trú ở ${insight.suggestedStayAreas.join(", ")}.`,
          hotelBullet,
          `Chỉ dẫn tham quan: ${insight.routeNotes.join(" ")}`,
          `Điểm đáng xem: ${insight.highlights.slice(0, 3).join(" ")}`,
          `Đi ${this.currentMonthLabel().toLowerCase()}: ${insight.visitThisMonth.join(" ")}`,
          `Cần mang: ${insight.packing.join(" ")} Tránh: ${insight.avoid.join(" ")}`
        ]
      },
      contextCards: contextCards.slice(0, 6),
      quickActions: [
        { label: primaryRoomIsFallback ? "Xem phương án đặt phòng" : `Xem phòng gần ${insight.canonicalName}`, href: bookingHref, primary: true },
        { label: "Lập lịch trình 1 ngày", prompt: `Lập lịch trình 1 ngày đi ${insight.canonicalName}, kèm giờ đi, hoạt động, ăn uống và lưu ý thời tiết` },
        { label: "Tối ưu phòng để đặt", prompt: `Tư vấn phòng phù hợp nhất gần ${insight.canonicalName} cho 2 người, ưu tiên di chuyển thuận và giá hợp lý` },
        { label: "Cần mang gì?", prompt: `Đi ${insight.canonicalName} ${this.currentMonthLabel().toLowerCase()} cần mang gì và tránh gì?` }
      ]
    };
  }

  private buildGuideAnswer(
    intent: Exclude<AIIntent, "booking" | "inspiration" | "tour" | "news" | "promotion" | "partner" | "location" | "general">,
    filters: SearchBookingInput,
    recommendations: Awaited<ReturnType<AIService["recommendRooms"]>>
  ) {
    const guides: Record<typeof intent, { title: string; body: string; bullets: string[]; actions: AIQuickAction[] }> = {
      checkin: {
        title: "Check-in cần booking hợp lệ và giấy tờ tùy thân.",
        body: "Khi đến cơ sở lưu trú, lễ tân đối chiếu CCCD/Hộ chiếu bản gốc, kiểm tra trạng thái đặt phòng và cập nhật khách sang đã check-in.",
        bullets: ["Chuẩn bị CCCD/CMND hoặc Hộ chiếu và mã Booking.", "Cập nhật đầy đủ SĐT & số giấy tờ trong hồ sơ cá nhân.", "Nếu đến sớm, hỏi CSKH hoặc lễ tân về điều kiện nhận phòng sớm."],
        actions: [{ label: "Đặt phòng của tôi", href: "/customer/bookings", primary: true }, { label: "Hồ sơ cá nhân", href: "/customer/profile" }]
      },
      checkout: {
        title: "Check-out sẽ chốt tiền phòng, dịch vụ và phụ thu.",
        body: "Lễ tân kiểm tra dịch vụ phát sinh, phụ thu/bồi thường nếu có, sau đó chốt thanh toán và cập nhật trạng thái phòng.",
        bullets: ["Kiểm tra hóa đơn trước khi thanh toán.", "Dịch vụ đặt thêm sẽ được cộng vào giao dịch.", "Nếu cần gia hạn giờ trả phòng, nên báo sớm."],
        actions: [{ label: "Đặt phòng của tôi", href: "/customer/bookings", primary: true }]
      },
      ekyc: {
        title: "Đối chiếu giấy tờ tùy thân khi nhận phòng.",
        body: "Khách hàng cập nhật số CCCD/Hộ chiếu trong hồ sơ cá nhân và xuất trình giấy tờ gốc tại quầy Lễ tân khi làm thủ tục Check-in.",
        bullets: ["Cập nhật chính xác họ tên và số CCCD trong hồ sơ.", "Mang theo giấy tờ tùy thân còn hiệu lực khi đến nhận phòng.", "Liên hệ CSKH nếu cần điều chỉnh thông tin người đại diện."],
        actions: [{ label: "Cập nhật hồ sơ", href: "/customer/profile", primary: true }, { label: "Đặt phòng của tôi", href: "/customer/bookings" }]
      },
      payment: {
        title: "Thanh toán đặt phòng dùng QR/VietQR và kiểm tra trạng thái tự động.",
        body: "Với đặt phòng trực tuyến, hệ thống tạo QR cọc theo giao dịch. Khi tiền về đúng nội dung, booking được xác nhận theo quy trình.",
        bullets: ["Không tự sửa nội dung chuyển khoản.", "Giữ lại biên nhận nếu cần đối chiếu.", "Mã giảm giá chỉ áp dụng khi còn hạn và đúng điều kiện."],
        actions: [{ label: "Tìm phòng để đặt", href: "/booking/search", primary: true }, { label: "Xem mã giảm giá", prompt: "Có mã giảm giá nào còn hạn không?" }]
      },
      refund: {
        title: "Hủy/hoàn tiền phụ thuộc trạng thái booking và chính sách.",
        body: "Hệ thống có luồng duyệt hoàn tiền riêng để quản lý kiểm tra yêu cầu, số tiền, lý do và trạng thái xử lý.",
        bullets: ["Nên gửi yêu cầu càng sớm càng tốt.", "Booking đã sử dụng dịch vụ có thể cần kiểm tra thủ công.", "Điều kiện hoàn phụ thuộc chính sách của cơ sở lưu trú."],
        actions: [{ label: "Đặt phòng của tôi", href: "/customer/bookings", primary: true }, { label: "Hỏi chính sách hủy", prompt: "Chính sách hủy phòng và hoàn tiền hoạt động như thế nào?" }]
      },
      service: {
        title: "Danh mục dịch vụ bổ sung tại khách sạn",
        body: recommendations.booking_decision?.serviceSuggestions?.length
          ? `Khách sạn hiện hỗ trợ các dịch vụ bổ sung đi kèm phòng: ${recommendations.booking_decision.serviceSuggestions
              .map((s) => `${s.name} (${s.priceFormatted})`)
              .join(", ")}. Bạn có thể bấm nút cộng dịch vụ hoặc nói “Thêm dịch vụ ăn sáng” để chèn thẳng vào đơn.`
          : "Khách sạn hỗ trợ đặt thêm ăn sáng buffet, xe đưa đón sân bay, thuê xe máy/xe đạp, tiệc BBQ hải sản, spa thư giãn và giặt ủi gắn trực tiếp vào đơn đặt phòng.",
        bullets: recommendations.booking_decision?.serviceSuggestions?.length
          ? recommendations.booking_decision.serviceSuggestions.slice(0, 4).map((s) => `${s.name}: ${s.priceFormatted} — ${s.reason}`)
          : [
              "Nên chọn sẵn dịch vụ khi tạo đơn để cơ sở chuẩn bị chu đáo trước giờ nhận phòng.",
              "Chi phí dịch vụ bổ sung được cộng minh bạch vào tổng hóa đơn.",
              "Có thể thêm hoặc gỡ dịch vụ bất cứ lúc nào trước khi thanh toán."
            ],
        actions: recommendations.top_pick
          ? [
              { label: `Đặt phòng ${recommendations.top_pick.soPhong}`, href: `/booking/rooms/${recommendations.top_pick.id}`, primary: true },
              { label: "Mở trang dịch vụ", href: "/service?from=customer" }
            ]
          : [
              { label: "Mở dịch vụ", href: "/service?from=customer", primary: true },
              { label: "Gợi ý dịch vụ", prompt: "Gợi ý dịch vụ phù hợp cho kỳ nghỉ 2 đêm" }
            ]
      },
      account: {
        title: "Tài khoản giúp theo dõi đặt phòng và lịch sử lưu trú.",
        body: "Khách có thể đăng nhập để xem đặt phòng cá nhân, cập nhật hồ sơ, đặt dịch vụ bổ sung và nhận tư vấn trực tuyến.",
        bullets: ["Dùng đúng email/SĐT khi đặt phòng để hệ thống nhận diện hồ sơ.", "Cập nhật thông tin liên hệ để CSKH phản hồi nhanh.", "Nếu quên mật khẩu, liên hệ CSKH để hỗ trợ."],
        actions: [{ label: "Đăng nhập", href: "/auth/login", primary: true }, { label: "Đăng ký", href: "/auth/register" }]
      }
    };
    const guide = guides[intent];
    const cards: AIContextCard[] = recommendations.top_pick ? [{
      type: "room",
      title: `Gợi ý phòng: ${recommendations.top_pick.khachSanDisplay || recommendations.top_pick.khachSan}`,
      subtitle: `${recommendations.top_pick.loaiPhong} · ${recommendations.top_pick.soPhong}`,
      meta: recommendations.top_pick.recommendation.summary,
      price: `${Number(recommendations.top_pick.gia || 0).toLocaleString("vi-VN")} đ / đêm`,
      href: `/booking/rooms/${recommendations.top_pick.id}/detail`
    }] : [];

    return {
      answer: { title: guide.title, body: guide.body, bullets: guide.bullets },
      contextCards: cards,
      quickActions: guide.actions
    };
  }

  private async buildBookingAnswer(
    filters: SearchBookingInput,
    recommendations: Awaited<ReturnType<AIService["recommendRooms"]>>,
    intent: AIIntent,
    sentiment?: "frustrated" | "excited" | "urgent" | "neutral",
    memory?: { hasMemory: boolean; city: string | null; roomType: string | null }
  ) {
    const top = recommendations.top_pick;
    const decision = recommendations.booking_decision;
    const nearby = Boolean(filters.user_lat && filters.user_lng);
    const destinationLabel = nearby ? "vị trí của bạn" : filters.dia_diem || filters.hotel_city || "";
    const missing = [
      destinationLabel ? "" : "điểm đến",
      filters.so_khach > 0 ? "" : "số khách",
      filters.gia_goi_y > 0 || filters.gia_tu > 0 || filters.gia_den > 0 ? "" : "ngân sách",
      filters.ngay_nhan && filters.ngay_tra ? "" : "ngày nhận/trả"
    ].filter(Boolean);
    const relaxedRooms = top || nearby ? [] : await this.loadRelaxedRoomCards(filters);
    const sentimentPrefix =
      sentiment === "frustrated" ? "Mình hiểu, để mình thử lại với bộ lọc rộng hơn. " :
      sentiment === "urgent" ? "Mình xử lý nhanh! " :
      sentiment === "excited" ? "Tuyệt! Mình tìm ngay. " :
      "";
    // Memory-aware personalized note
    const personalNote = memory?.hasMemory && memory.city
      ? ` (theo gu của bạn ở ${memory.city})`
      : memory?.hasMemory && memory.roomType
        ? ` (theo sở thích phòng ${memory.roomType})`
        : "";
    // Missing info hint — surfaces when 2+ key fields missing and no top pick
    const missingHint = !top && missing.length >= 2
      ? `Để gợi ý chính xác hơn, mình cần thêm: ${missing.slice(0, 2).join(" và ")}. `
      : "";
    const contextCards: AIContextCard[] = [
      ...(top ? [{
        type: "room" as const,
        title: `${top.khachSan} · ${top.soPhong}`,
        subtitle: `${top.loaiLuuTruTen || "Lưu trú"} · ${top.loaiPhong} · ${top.tinhThanh}`,
        meta: [top.recommendation.reasons[0], top.recommendation.decisionNotes[0]].filter(Boolean).join(" "),
        badge: top.recommendation.label,
        price: `${Number(top.gia || 0).toLocaleString("vi-VN")} đ / đêm`,
        href: `/booking/rooms/${top.id}/detail`
      }] : []),
      ...recommendations.alternatives.slice(0, intent === "general" ? 2 : 3).map((room) => ({
        type: "room" as const,
        title: `${room.khachSan} · ${room.soPhong}`,
        subtitle: `${room.loaiLuuTruTen || "Lưu trú"} · ${room.loaiPhong} · ${room.tinhThanh}`,
        meta: room.recommendation.summary,
        badge: room.recommendation.label,
        price: `${Number(room.gia || 0).toLocaleString("vi-VN")} đ / đêm`,
        href: `/booking/rooms/${room.id}/detail`
      }))
    ];

    const relaxedPick = Boolean(top && !nearby && recommendations.fallback_level === "relaxed");
    const relaxedNote = relaxedPick ? String((recommendations as { relaxed_note?: string | null }).relaxed_note || "") : "";
    return {
      answer: {
        title: relaxedPick
          ? `Chưa có phòng đúng hết yêu cầu${destinationLabel ? ` ở ${destinationLabel}` : ""} — đây là phòng gần nhất`
          : top
          ? nearby ? "Khách sạn gần bạn" : `Gợi ý cho bạn${personalNote}`
          : destinationLabel
            ? `Mình chưa thấy phòng khớp chính xác ở ${destinationLabel}.`
            : "Mình có thể tư vấn phòng theo nhu cầu của bạn.",
        body: sentimentPrefix + missingHint + (relaxedPick
          ? `${top!.loaiPhong} · tối đa ${top!.soKhachToiDa} khách · ${top!.tinhThanh}. Điểm chưa khớp: ${relaxedNote}.`
          : top
          ? nearby
            ? `Cách bạn khoảng ${top.userDistanceLabel || `${Number(top.userDistanceKm).toFixed(1)} km`} theo đường thẳng. Chưa tính tuyến đường thực tế.`
            : `${top.loaiPhong} · tối đa ${top.soKhachToiDa} khách · ${top.tinhThanh}.`
          : nearby
            ? "Chưa có phòng phù hợp trong bán kính 25 km. Bạn muốn tìm ở khu vực nào khác?"
          : relaxedRooms.length
            ? `Điều kiện ${destinationLabel ? `ở ${destinationLabel} ` : ""}hơi chặt nên mình hiển thị vài lựa chọn gần nhất để bạn cân nhắc nới ngân sách, đổi loại lưu trú hoặc mở rộng khu vực.`
            : destinationLabel
              ? `Mình đã ghi nhận điểm đến ${destinationLabel}${filters.so_khach > 0 ? ` cho ${filters.so_khach} khách` : ""}, nhưng kho phòng hiện tại chưa có kết quả phù hợp. Bạn có thể mở danh sách để kiểm tra bộ lọc hoặc đổi sang tỉnh/thành lân cận.`
              : "Bạn có thể hỏi bằng tiếng Việt tự nhiên: muốn ở khu vực nào, mấy người, ngân sách bao nhiêu, thích hotel/resort/homestay hay penthouse, cần gần điểm nào."),
        bullets: top
          ? [
              ...(filters.ngay_nhan && filters.ngay_tra ? [] : ["Chọn ngày nhận/trả để kiểm tra phòng trống và tổng tiền."]),
              ...(filters.ngay_nhan && filters.ngay_tra && top.recommendation.decisionNotes[0] ? [top.recommendation.decisionNotes[0]] : [])
            ].slice(0, 2)
          : nearby ? []
          : destinationLabel
            ? [
                relaxedRooms.length ? "Không có kết quả khớp tuyệt đối, hệ thống đã tự nới một phần bộ lọc để có phương án thay thế." : (missing.length ? `Nên bổ sung: ${missing.join(", ")}.` : "Có thể lọc sâu theo view, loại giường và loại lưu trú."),
                "Mở danh sách phòng để kiểm tra bộ lọc đã áp dụng.",
                `Có thể đổi sang khu vực gần ${destinationLabel} hoặc chọn loại lưu trú rộng hơn.`
              ]
            : [
                relaxedRooms.length ? "Không có kết quả khớp tuyệt đối, hệ thống đã tự nới một phần bộ lọc để có phương án thay thế." : (missing.length ? `Nên bổ sung: ${missing.join(", ")}.` : "Có thể lọc sâu theo view, loại giường và loại lưu trú."),
                "Nếu bật vị trí, hệ thống có thể ưu tiên phòng gần bạn.",
                "Nếu chưa rõ nhu cầu, hãy nhập kiểu 'cần phòng 2 đêm cuối tuần gần biển cho 2 người'."
              ]
      },
      contextCards: contextCards.slice(0, 4).concat(top ? [] : relaxedRooms).slice(0, 4),
      quickActions: [
        { label: top ? "Xem chi tiết phòng" : "Mở danh sách phòng", href: top ? `/booking/rooms/${top.id}/detail` : this.buildBookingSearchHref(filters), primary: true },
        { label: "So sánh phương án", prompt: "So sánh các phòng phù hợp và nói rõ nên đặt phòng nào" },
        { label: "Kiểm tra bước đặt", prompt: "Tôi cần chuẩn bị gì để đặt phòng này và check-in nhanh?" }
      ]
    };
  }

  private async loadRelaxedRoomCards(filters: SearchBookingInput): Promise<AIContextCard[]> {
    const candidates: Array<Partial<SearchBookingInput>> = [
      {
        dia_diem: filters.dia_diem,
        hotel_city: filters.hotel_city,
        so_khach: filters.so_khach,
        sort_by: "ai"
      },
      {
        hotel_city: filters.hotel_city,
        so_khach: filters.so_khach,
        sort_by: "ai"
      },
      {
        so_khach: filters.so_khach || 2,
        sort_by: "ai"
      }
    ];

    for (const candidate of candidates) {
      const payload = await this.bookingService.searchRooms(searchBookingSchema.parse(candidate));
      if (!payload.items.length) continue;

      const visibleRooms = payload.items.filter((room) => !this.hasSuspiciousRoomPrice(room));
      const displayRooms = visibleRooms.length ? visibleRooms : payload.items;

      return displayRooms.slice(0, 4).map((room) => ({
        type: "room" as const,
        title: `${room.khachSan} · ${room.soPhong}`,
        subtitle: `${room.loaiLuuTruTen || "Lưu trú"} · ${room.loaiPhong} · ${room.tinhThanh}`,
        meta: room.nearbyPlaceName
          ? `Gần ${room.nearbyPlaceName}${room.nearbyDistanceLabel ? ` khoảng ${room.nearbyDistanceLabel}` : ""}`
          : "Gợi ý thay thế khi bộ lọc ban đầu quá chặt.",
        badge: "Gợi ý gần nhất",
        price: `${Number(room.gia || 0).toLocaleString("vi-VN")} đ / đêm`,
        href: `/booking/rooms/${room.id}/detail`
      }));
    }

    return [];
  }

  private findDestinationInsight(message: string, filters?: Partial<SearchBookingInput>): DestinationInsight | null {
    const matches = (haystack: string) => this.destinationInsights.find((item) => {
      const canonical = this.normalizeForAi(item.canonicalName);
      const city = this.normalizeForAi(item.city);
      const district = this.normalizeForAi(item.district);
      return haystack.includes(canonical)
        || (haystack.includes(city) && haystack.includes(district))
        || item.aliases.some((pattern) => pattern.test(haystack));
    });
    const explicit = matches(this.normalizeForAi(message));
    if (explicit) return explicit;
    const haystack = this.normalizeForAi([
      filters?.dia_diem,
      filters?.hotel_city,
      filters?.hotel_district
    ].filter(Boolean).join(" "));

    return matches(haystack) ?? null;
  }

  private currentMonthLabel() {
    return `Tháng ${dayjs().month() + 1}/${dayjs().year()}`;
  }

  private isRoomRelevantToDestination(room: ScoredRoom, insight: DestinationInsight) {
    const roomCity = this.normalizeForAi(room.tinhThanh || "");
    const roomDistrict = this.normalizeForAi(room.quanHuyen || "");
    const nearbyPlace = this.normalizeForAi(room.nearbyPlaceName || "");
    const insightCity = this.normalizeForAi(insight.city);
    const insightDistrict = this.normalizeForAi(insight.district);
    const suggestedAreas = insight.suggestedStayAreas.map((area) => this.normalizeForAi(area));
    const fallbackCities = (insight.bookingFallbackCities ?? []).map((area) => this.normalizeForAi(area));

    return roomCity === insightCity
      || roomDistrict === insightDistrict
      || suggestedAreas.includes(roomCity)
      || suggestedAreas.includes(roomDistrict)
      || fallbackCities.includes(roomCity)
      || Boolean(nearbyPlace && (
        nearbyPlace.includes(this.normalizeForAi(insight.canonicalName))
        || insight.aliases.some((pattern) => pattern.test(nearbyPlace))
      ));
  }

  private isRoomFallbackForDestination(room: ScoredRoom, insight: DestinationInsight) {
    const roomCity = this.normalizeForAi(room.tinhThanh || "");
    const insightCity = this.normalizeForAi(insight.city);
    const fallbackCities = (insight.bookingFallbackCities ?? []).map((city) => this.normalizeForAi(city));

    return roomCity !== insightCity && fallbackCities.includes(roomCity);
  }

  private async findDestinations(message: string, filters: SearchBookingInput) {
    const params: unknown[] = [];
    const where = ["COALESCE(trangthai, 'HoatDong') = 'HoatDong'"];
    const searchText = filters.dia_diem || filters.hotel_city || message;

    if (searchText) {
      params.push(`%${this.normalizeForAi(searchText)}%`);
      where.push(`(
        lower(unaccent(COALESCE(tendiadiem, ''))) LIKE $${params.length}
        OR lower(unaccent(COALESCE(tukhoa, ''))) LIKE $${params.length}
        OR lower(unaccent(COALESCE(tinhthanh, ''))) LIKE $${params.length}
      )`);
    }

    try {
      const result = await query<{
        name: string;
        city: string | null;
        type: string | null;
        summary: string | null;
        address: string | null;
      }>(
        `
          SELECT tendiadiem AS name, tinhthanh AS city, loaihinh AS type, motangan AS summary, diachi AS address
          FROM diadiemdulich
          WHERE ${where.join("\n AND ")}
          ORDER BY tendiadiem ASC
          LIMIT 4
        `,
        params
      );
      if (result.rows.length) return result.rows;
    } catch {
      // unaccent may not be installed in some local databases; retry without it.
    }

    const fallbackPattern = searchText ? `%${searchText.toLowerCase()}%` : "%";
    const fallback = await query<{
      name: string;
      city: string | null;
      type: string | null;
      summary: string | null;
      address: string | null;
    }>(
      `
        SELECT tendiadiem AS name, tinhthanh AS city, loaihinh AS type, motangan AS summary, diachi AS address
        FROM diadiemdulich
        WHERE COALESCE(trangthai, 'HoatDong') = 'HoatDong'
          AND (
            lower(COALESCE(tendiadiem, '')) LIKE $1
            OR lower(COALESCE(tukhoa, '')) LIKE $1
            OR lower(COALESCE(tinhthanh, '')) LIKE $1
          )
        ORDER BY tendiadiem ASC
        LIMIT 4
      `,
      [fallbackPattern]
    );

    return fallback.rows;
  }

  private matchFaqAnswer(message: string, intent: AIIntent = "general") {
    const text = this.normalizeForAi(message.toLowerCase());

    if (intent === "checkin" || /(check[- ]?in|nhan phong)/.test(text)) {
      return {
        topic: "checkin",
        answer: "Bạn có thể nhận phòng khi booking đang ở trạng thái đã đặt. Lễ tân sẽ đối chiếu CCCD/Hộ chiếu và cập nhật sang trạng thái đã check-in."
      };
    }

    if (intent === "checkout" || /(check[- ]?out|tra phong)/.test(text)) {
      return {
        topic: "checkout",
        answer: "Luồng check-out cho phép xem trước tiền phòng, dịch vụ, phụ thu và bồi thường trước khi chốt. Sau đó hệ thống mới cập nhật giao dịch và trạng thái phòng."
      };
    }

    if (intent === "ekyc" || /(ekyc|cccd|xac thuc)/.test(text)) {
      return {
        topic: "ekyc",
        answer: "Khách hàng cập nhật số CCCD/Hộ chiếu trong hồ sơ cá nhân và xuất trình giấy tờ tùy thân tại quầy Lễ tân khi nhận phòng."
      };
    }

    if (intent === "payment" || /(thanh toan|payment|tra tien)/.test(text)) {
      return {
        topic: "payment",
        answer: "Hệ thống theo dõi tổng tiền giao dịch, công nợ và các khoản dịch vụ phát sinh. Việc thanh toán được chốt rõ ở bước check-out và kế toán."
      };
    }

    // FAQ destinations mới
    if (/(quy nhon|binh dinh|ky co|eo gio|ganh da dia)/.test(text)) {
      return {
        topic: "destination",
        answer: "Quy Nhơn (Bình Định) nổi tiếng với Eo Gió, Kỳ Co, Gành Đá Đĩa và ẩm thực bánh xèo tôm nhảy. Thời điểm lý tưởng là từ tháng 1 đến tháng 8. Mình có thể tìm phòng khách sạn hoặc homestay gần bãi biển cho bạn."
      };
    }

    if (/(phu yen|tuy hoa|ganh da dia|mui dien|vung ro)/.test(text)) {
      return {
        topic: "destination",
        answer: "Phú Yên (Tuy Hòa) có Gành Đá Đĩa độc đáo, Mũi Điện – điểm cực Đông đất liền, bãi biển Long Thủy sạch đẹp và núi Nhạn. Nên đi tháng 1-8 để tránh mưa. Mình có thể gợi ý lưu trú phù hợp."
      };
    }

    if (/(hue|co do|song huong|dai noi|lang tam|lang bac)/.test(text)) {
      return {
        topic: "destination",
        answer: "Huế – Cố đô ngàn năm với Đại Nội, lăng tẩm vua Nguyễn, chùa Thiên Mụ và ẩm thực cung đình tinh tế. Thời tiết đẹp nhất từ tháng 2-5 và tháng 9-11. Mình có thể tìm khách sạn gần sông Hương cho bạn."
      };
    }

    if (/(phan thiet|mui ne|doi cat|kite|thung lung tinh yeu)/.test(text)) {
      return {
        topic: "destination",
        answer: "Phan Thiết – Mũi Né nổi tiếng với đồi cát đỏ/trắng, Suối Tiên và kite surfing đẳng cấp châu Á. Thời điểm lý tưởng là mùa khô tháng 11-5. Mình có thể tìm resort có hồ bơi hoặc gần bãi biển."
      };
    }

    if (/(con dao|vuon quoc gia|bai dat do|bai lo voi)/.test(text)) {
      return {
        topic: "destination",
        answer: "Côn Đảo có vườn quốc gia, bãi Đất Đỏ, bãi Lò Vôi và hệ sinh thái biển nguyên sơ. Nên đặt sớm vì phòng thường kín vào mùa cao điểm. Bay từ TP.HCM khoảng 50 phút."
      };
    }

    return {
      topic: "booking",
      answer: "Bạn cứ mô tả nhu cầu bằng tiếng Việt tự nhiên, ví dụ: cần phòng deluxe view biển cho 2 người ở Đà Nẵng từ 2026-05-01 đến 2026-05-03, ngân sách khoảng 2 triệu."
    };
  }

  private buildFollowUpPrompts(filters: SearchBookingInput, topPick: ScoredRoom | null, intent: AIIntent = "booking") {
    const prompts = new Set<string>();

    // ── Proactive clarification: surface the most critical missing piece first ──
    const proactiveQ: string[] = [];
    if (!filters.ngay_nhan) {
      proactiveQ.push("Bạn dự định đi vào ngày nào?");
    } else if (!filters.ngay_tra) {
      proactiveQ.push("Bạn muốn nghỉ bao nhiêu đêm?");
    }
    if (!filters.so_khach || filters.so_khach === 0) {
      proactiveQ.push("Chuyến đi này có bao nhiêu người?");
    }
    if (!filters.gia_den && !filters.gia_goi_y && !filters.gia_tu) {
      proactiveQ.push("Ngân sách mỗi đêm của bạn khoảng bao nhiêu?");
    }

    const destinationInsight = this.findDestinationInsight(filters.dia_diem || filters.hotel_city || "", filters);

    if (destinationInsight) {
      prompts.add(`Lập lịch trình 1 ngày ở ${destinationInsight.canonicalName}`);
      prompts.add(`Tìm phòng gần ${destinationInsight.canonicalName} dễ di chuyển nhất`);
      prompts.add(`Đi ${destinationInsight.canonicalName} ${this.currentMonthLabel().toLowerCase()} cần mang gì?`);
      prompts.add(`So sánh khu nên ở khi đi ${destinationInsight.canonicalName}`);
    }

    if (/(bien|my khe|mui nai|phu quoc|nha trang|vung tau)/.test(this.normalizeForAi([filters.dia_diem, filters.view_phong, filters.hotel_city].filter(Boolean).join(" ")))) {
      prompts.add("Đổi sang resort gần Mũi Nai Hà Tiên");
      prompts.add("So sánh biển Mỹ Khê, Phú Quốc và Nha Trang");
      prompts.add("Tìm phòng biển dưới 2 triệu cho 2 người");
      prompts.add("Đi biển tháng này nên chọn khu nào ít rủi ro thời tiết?");
    }

    if (intent === "inspiration") {
      prompts.add("Các nơi đang hot và có phòng dễ chốt");
      prompts.add("Nghỉ lễ nên đi đâu cho gia đình?");
      prompts.add("Tôi muốn đi biển, ưu tiên sạch đẹp và không quá đông");
    }

    if (intent === "tour") {
      prompts.add("Tour nào hợp cho gia đình có trẻ em?");
      prompts.add("Tìm phòng gần điểm khởi hành tour");
    }

    if (intent === "news") {
      prompts.add("Điểm đến nào đang hot cuối tuần này?");
      prompts.add("Tìm phòng gần địa điểm trong bài tin tức");
    }

    if (intent === "promotion") {
      prompts.add("Mã giảm giá nào hợp cho chuyến đi 2 đêm?");
      prompts.add("Tìm phòng có ngân sách mềm để áp mã");
    }

    if (topPick?.khachSan) {
      prompts.add(`Cho tôi xem thêm phòng cùng khách sạn ${topPick.khachSan}`);
    }

    if (filters.hotel_city) {
      prompts.add(`Tìm phòng mềm hơn ở ${filters.hotel_city}`);
    } else {
      prompts.add("Tìm phòng gần biển cho 2 người cuối tuần này");
    }

    if (filters.gia_goi_y > 0) {
      prompts.add(`Tìm phòng cao cấp hơn quanh ngân sách ${formatMoney(filters.gia_goi_y)}`);
    } else {
      prompts.add("Tìm phòng dưới 2 triệu cho cặp đôi");
    }

    if (filters.ngay_nhan && filters.ngay_tra) {
      prompts.add(`Đổi lịch ${filters.ngay_nhan} đến ${filters.ngay_tra} sang cuối tuần`);
    } else {
      prompts.add("Tìm phòng 2 đêm cuối tuần cho gia đình");
    }

    prompts.add("Phòng nào hợp cho gia đình có trẻ em?");

    const allPrompts = [...proactiveQ, ...Array.from(prompts)];
    return allPrompts.slice(0, 4);
  }

  private static cachedKnownHotels: {
    expiresAt: number;
    items: Array<{ name: string; city: string | null }>;
  } | null = null;

  private async getKnownHotels(): Promise<Array<{ name: string; city: string | null }>> {
    // Keep offline unit tests (which mock getKnownCities) zero-DB-dependency
    if (this.getKnownCities !== AIService.prototype.getKnownCities) {
      return [];
    }
    const now = Date.now();
    if (AIService.cachedKnownHotels && AIService.cachedKnownHotels.expiresAt > now) {
      return AIService.cachedKnownHotels.items;
    }
    try {
      const result = await query<{ name: string; city: string | null }>(`
        SELECT tenkhachsan AS name, tinhthanh AS city
        FROM khachsan
        WHERE COALESCE(TRIM(tenkhachsan), '') <> ''
          AND COALESCE(NULLIF(trangthai, ''), 'HoatDong') = 'HoatDong'
        ORDER BY makhachsan ASC
      `);
      const items = result.rows.map((r) => ({ name: r.name, city: r.city }));
      AIService.cachedKnownHotels = { expiresAt: now + 60_000, items };
      return items;
    } catch {
      return [];
    }
  }

  private async getKnownCities() {
    const result = await query<{ city: string }>(
      `
        SELECT DISTINCT tinhthanh AS city
        FROM khachsan
        WHERE COALESCE(TRIM(tinhthanh), '') <> ''
        ORDER BY tinhthanh ASC
      `
    );

    return result.rows.map((item) => item.city);
  }

  private async loadCustomerMemory(maKhachHang: number | null): Promise<CustomerPreferenceMemory> {
    if (!maKhachHang) {
      return {
        hasMemory: false,
        roomType: null,
        city: null,
        view: null,
        avgSpend: 0,
        memorySummary: "Chưa có lịch sử booking trước đó, nên hệ thống đang ưu tiên các tín hiệu tìm kiếm hiện tại."
      };
    }

    const result = await query<{
      loaiPhong: string | null;
      tinhThanh: string | null;
      viewPhong: string | null;
      avgSpend: number;
      total: number;
    }>(
      `
        SELECT
          MODE() WITHIN GROUP (ORDER BY p.loaiphong) AS "loaiPhong",
          MODE() WITHIN GROUP (ORDER BY ks.tinhthanh) AS "tinhThanh",
          MODE() WITHIN GROUP (ORDER BY COALESCE(p.viewphong, '')) AS "viewPhong",
          COALESCE(AVG(gd.tongtien), 0)::numeric AS "avgSpend",
          COUNT(DISTINCT gd.magiaodich)::int AS total
        FROM giaodich gd
        INNER JOIN chitietgiaodich ct ON ct.magiaodich = gd.magiaodich
        INNER JOIN phong p ON p.maphong = ct.maphong
        INNER JOIN khachsan ks ON ks.makhachsan = p.makhachsan
        WHERE gd.makhachhang = $1
      `,
      [maKhachHang]
    );

    const row = result.rows[0];
    const total = Number(row?.total || 0);

    if (!total) {
      return {
        hasMemory: false,
        roomType: null,
        city: null,
        view: null,
        avgSpend: 0,
        memorySummary: "Chưa có lịch sử booking trước đó, nên hệ thống đang ưu tiên các tín hiệu tìm kiếm hiện tại."
      };
    }

    return {
      hasMemory: true,
      roomType: row?.loaiPhong ?? null,
      city: row?.tinhThanh ?? null,
      view: row?.viewPhong ?? null,
      avgSpend: Number(row?.avgSpend || 0),
      memorySummary: `Đã học từ ${total} booking trước đây để ưu tiên loại phòng, thành phố và view gần với gu của khách.`
    };
  }

  /** Plain-Vietnamese list of the requirements the nearest-room suggestion does NOT meet (never claims more than it checked). */
  private describeRelaxedGap(filters: SearchBookingInput, room: ScoredRoom): string {
    const gaps: string[] = [];
    const price = Number(room.gia || 0);
    const lo = Number(filters.gia_tu || 0);
    const hi = Number(filters.gia_den || filters.gia_goi_y || 0);
    const fmt = (n: number) => `${Math.round(n).toLocaleString("vi-VN")} đ`;
    if (hi > 0 && price > hi * 1.02) {
      gaps.push(`giá ${fmt(price)} một đêm, cao hơn mức ${lo > 0 ? `${fmt(lo)} đến ${fmt(hi)}` : fmt(hi)} bạn muốn`);
    } else if (lo > 0 && price < lo * 0.98) {
      gaps.push(`giá ${fmt(price)} một đêm, thấp hơn mức ${fmt(lo)} bạn muốn`);
    }
    const wantedType = String(filters.loai_luu_tru || "").toUpperCase();
    if (wantedType && room.loaiLuuTruMa && String(room.loaiLuuTruMa).toUpperCase() !== wantedType) {
      gaps.push(`loại lưu trú là ${room.loaiLuuTruTen || room.loaiLuuTruMa}, không phải loại bạn chọn`);
    }
    if (Number(filters.so_khach) > 0 && Number(room.soKhachToiDa || 0) < Number(filters.so_khach)) {
      gaps.push(`chỉ chứa tối đa ${room.soKhachToiDa} khách`);
    }
    if (filters.loai_phong && room.loaiPhong && this.normalizeForAi(String(room.loaiPhong)) !== this.normalizeForAi(String(filters.loai_phong))) {
      gaps.push(`loại phòng là ${room.loaiPhong}`);
    }
    return gaps.length ? gaps.join("; ") : "một số tiêu chí lọc ban đầu đã được nới rộng";
  }

  private buildRelaxedFilterCandidates(filters: SearchBookingInput): Array<Partial<SearchBookingInput>> {
    const destinationInsight = this.findDestinationInsight(filters.dia_diem || filters.hotel_city || "", filters);
    const base = {
      dia_diem: filters.dia_diem,
      hotel_city: filters.hotel_city,
      hotel_district: filters.hotel_district,
      hotel_name: filters.hotel_name,
      so_khach: filters.so_khach,
      ngay_nhan: filters.ngay_nhan,
      ngay_tra: filters.ngay_tra,
      sort_by: "ai" as const
    };

    const candidates: Array<Partial<SearchBookingInput>> = [
      {
        ...base,
        gia_goi_y: filters.gia_goi_y,
        gia_den: filters.gia_den
      },
      base,
      ...(filters.hotel_name
        ? [
            {
              hotel_name: filters.hotel_name,
              hotel_city: filters.hotel_city,
              ngay_nhan: filters.ngay_nhan,
              ngay_tra: filters.ngay_tra,
              sort_by: "ai" as const
            },
            {
              hotel_name: filters.hotel_name,
              hotel_city: filters.hotel_city,
              sort_by: "ai" as const
            }
          ]
        : []),
      {
        dia_diem: filters.dia_diem,
        hotel_city: filters.hotel_city,
        so_khach: filters.so_khach,
        sort_by: "ai" as const
      },
      {
        dia_diem: filters.dia_diem,
        hotel_city: filters.hotel_city,
        sort_by: "ai" as const
      },
      {
        hotel_city: filters.hotel_city,
        so_khach: filters.so_khach || 2,
        sort_by: "ai" as const
      },
      ...(destinationInsight?.bookingFallbackCities ?? []).map((city) => ({
        hotel_city: city,
        so_khach: filters.so_khach || 2,
        ngay_nhan: filters.ngay_nhan,
        ngay_tra: filters.ngay_tra,
        sort_by: "ai" as const
      }))
    ];

    return candidates.filter((candidate) => candidate.dia_diem || candidate.hotel_city || candidate.hotel_name || candidate.hotel_district);
  }

  private buildDecisionProfile(filters: SearchBookingInput, memory: CustomerPreferenceMemory, message = "", hasContext = false): BookingDecisionProfile {
    const stayNights = filters.ngay_nhan && filters.ngay_tra
      ? Math.max(0, dayjs(filters.ngay_tra).diff(dayjs(filters.ngay_nhan), "day"))
      : 0;
    const normalizedMessage = this.normalizeForAi(message);
    const targetBudget = Number(filters.gia_goi_y || filters.gia_den || memory.avgSpend || 0);
    const budgetMode: BookingDecisionProfile["budgetMode"] = targetBudget > 0
      ? (/(tong|tat ca|ca chuyen|ca ky|total|all in|all-in)/.test(normalizedMessage) ? "total" : "nightly")
      : "unknown";
    const hasLocation = Boolean(filters.dia_diem || filters.hotel_city || filters.hotel_district || filters.hotel_name || (filters.user_lat && filters.user_lng));
    const hardSignals = [
      filters.so_khach > 0 ? `${filters.so_khach} khách` : "",
      hasLocation ? "có khu vực/điểm đến" : "",
      targetBudget > 0 ? "có ngân sách" : "",
      stayNights > 0 ? `${stayNights} đêm` : "",
      filters.loai_phong ? `loại phòng ${filters.loai_phong}` : "",
      filters.view_phong ? `view ${filters.view_phong}` : ""
    ].filter(Boolean);
    const missingSignals = [
      filters.so_khach > 0 ? "" : "số khách",
      hasLocation ? "" : "khu vực muốn ở",
      targetBudget > 0 ? "" : "ngân sách",
      stayNights > 0 ? "" : "ngày nhận/trả phòng"
    ].filter(Boolean);
    const signalCount = hardSignals.length;
    const refinementIntent = this.detectRefinementIntent(message, hasContext);
    const travelerIntent = this.detectTravelerIntent(message, filters);
    const experienceTags = this.buildExperienceTags(travelerIntent, filters, message);
    const tripBrief = this.buildTripBrief(filters, travelerIntent, experienceTags);

    return {
      agentModel: "dual-agent-local",
      conversationMode: refinementIntent ? "follow_up" : "new_request",
      refinementIntent,
      travelerIntent,
      experienceTags,
      needQuality: signalCount >= 5 ? "rich" : signalCount >= 3 ? "usable" : "thin",
      stayNights,
      targetBudget,
      budgetMode,
      priorities: {
        capacity: filters.so_khach > 0 ? 18 : 10,
        budget: targetBudget > 0 ? 22 : 12,
        location: hasLocation ? 20 : 10,
        roomFit: filters.loai_phong || filters.view_phong || filters.loai_giuong || filters.loai_luu_tru ? 16 : 9,
        availability: stayNights > 0 ? 14 : 10,
        personalization: memory.hasMemory ? 10 : 4,
        value: stayNights > 0 || targetBudget > 0 ? 12 : 8
      },
      hardSignals,
      missingSignals,
      decisionQuestion: missingSignals.length
        ? `Còn thiếu ${missingSignals.join(", ")} nên hệ thống sẽ gợi ý phương án an toàn và hỏi bổ sung.`
        : "Đủ thông tin để xếp hạng phòng theo nhu cầu đặt phòng hiện tại.",
      tripBrief
    };
  }

  private buildTripBrief(
    filters: SearchBookingInput,
    intent: BookingDecisionProfile["travelerIntent"],
    tags: string[]
  ) {
    const destination = filters.dia_diem || filters.hotel_city || "điểm đến bạn đang cân nhắc";
    const guest = filters.so_khach > 0 ? `${filters.so_khach} khách` : "chưa rõ số khách";
    const budget = Number(filters.gia_goi_y || filters.gia_den || 0) > 0
      ? `khoảng ${formatMoney(Number(filters.gia_goi_y || filters.gia_den))} / đêm`
      : "chưa khóa ngân sách";
    const styleByIntent: Record<BookingDecisionProfile["travelerIntent"], string> = {
      couple: "Chuyến đi cặp đôi",
      family: "Chuyến đi gia đình",
      business: "Chuyến đi công tác",
      wellness: "Kỳ nghỉ dưỡng thư giãn",
      luxury: "Kỳ nghỉ ưu tiên trải nghiệm cao cấp",
      saving: "Chuyến đi cần tối ưu chi phí",
      beach: "Chuyến đi biển",
      foodie: "Chuyến đi thiên về ăn uống và khám phá địa phương",
      adventure: "Chuyến đi tham quan/khám phá",
      unknown: "Nhu cầu đặt phòng"
    };
    const extras = [
      tags.includes("amenity:pool") ? "hồ bơi" : "",
      tags.includes("amenity:breakfast") ? "ăn sáng" : "",
      tags.includes("amenity:spa") ? "spa/thư giãn" : "",
      tags.includes("amenity:transfer") ? "đưa đón/di chuyển" : "",
      tags.includes("audience:kids") ? "phù hợp trẻ em" : "",
      tags.includes("audience:elderly") ? "dễ di chuyển cho người lớn tuổi" : ""
    ].filter(Boolean);

    return `${styleByIntent[intent]} tại ${destination}, ${guest}, ${budget}${extras.length ? `, ưu tiên ${extras.join(", ")}` : ""}.`;
  }

  private hasSuspiciousRoomPrice(room: Pick<SearchRoomRow, "gia">) {
    const price = Number(room.gia || 0);
    return price > 0 && price < 1000;
  }

  private findBestPromotionDeal(
    promotions: PromotionCandidate[],
    subtotal: number,
    filters: SearchBookingInput
  ): PromotionDeal {
    const baseTotal = Math.max(0, subtotal);
    const referenceDate = filters.ngay_nhan ? dayjs(filters.ngay_nhan) : dayjs();
    const emptyDeal: PromotionDeal = {
      hasPromotion: false,
      promotionId: null,
      code: null,
      label: null,
      discount: 0,
      finalTotal: baseTotal,
      finalTotalFormatted: formatMoney(baseTotal),
      savingLabel: null
    };

    return promotions.reduce<PromotionDeal>((best, promotion) => {
      const discount = calculatePromotionDiscount(baseTotal, promotion, referenceDate);
      if (discount <= best.discount) return best;

      const finalTotal = Math.max(0, baseTotal - discount);
      const code = promotion.maGiamGia || null;
      return {
        hasPromotion: true,
        promotionId: Number(promotion.id) > 0 ? Number(promotion.id) : null,
        code,
        label: code ? `Mã ${code}` : promotion.tenChuongTrinh,
        discount,
        finalTotal,
        finalTotalFormatted: formatMoney(finalTotal),
        savingLabel: formatMoney(discount)
      };
    }, emptyDeal);
  }

  private async buildBookingDecisionPlan(
    filters: SearchBookingInput,
    profile: BookingDecisionProfile,
    topPick: ScoredRoom | null,
    alternatives: ScoredRoom[],
    fallbackLevel: "strict" | "relaxed"
  ): Promise<BookingDecisionPlan> {
    const requiredNextInputs = [...profile.missingSignals];
    const riskFlags: string[] = [];
    const policyNotes = [
      "Đặt phòng online cần thanh toán cọc 50% qua VietQR/SePay để giữ phòng.",
      "Phòng được giữ tạm trong 10 phút trong lúc thanh toán.",
      "Khách nên mang theo CCCD/Hộ chiếu trùng khớp thông tin đặt phòng để lễ tân check-in nhanh hơn.",
      "Mã khuyến mãi chỉ áp dụng khi còn hạn, đúng điều kiện tối thiểu và không rơi vào ngày chặn."
    ];
    const nextSteps: string[] = [];

    if (!topPick) {
      riskFlags.push("Chưa có phòng phù hợp sau khi đối chiếu kho phòng hiện tại.");
      nextSteps.push("Nới ngân sách, đổi ngày nhận/trả hoặc mở rộng khu vực tìm kiếm.");
      nextSteps.push("Nếu cần giữ đúng điểm đến, liên hệ CSKH để kiểm tra phòng phát sinh.");
    } else {
      if (fallbackLevel === "relaxed") {
        riskFlags.push("Đã nới một phần điều kiện để có phương án thay thế.");
      }
      riskFlags.push(...topPick.recommendation.tradeoffs);
      if (!filters.ngay_nhan || !filters.ngay_tra) {
        riskFlags.push("Chưa có ngày nhận/trả nên chưa khóa được phòng theo lịch cụ thể.");
      }
      if (!filters.so_khach) {
        riskFlags.push("Chưa có số khách nên chưa kiểm tra được độ vừa sức chứa.");
      }
      if (topPick.recommendation.deal.hasPromotion) {
        policyNotes.push(`${topPick.recommendation.deal.label} đang giúp giảm ${topPick.recommendation.deal.savingLabel}, hệ thống sẽ kiểm tra lại khi tạo booking.`);
      }
      nextSteps.push("Mở chi tiết phòng để kiểm tra ảnh, tiện ích, điều kiện giá và chính sách hủy.");
      nextSteps.push("Nhập thông tin khách, CCCD/CMND, SĐT, email và xác nhận số người ở.");
      nextSteps.push("Thanh toán cọc qua VietQR/SePay; sau khi xác nhận, booking chuyển sang trạng thái đã đặt.");
    }

    const readinessBase = topPick ? topPick.recommendation.confidence : 35;
    const riskPenalty = Math.min(28, riskFlags.length * 6);
    const requiredPenalty = Math.min(30, requiredNextInputs.length * 10);
    const readinessScore = Math.max(20, Math.min(98, readinessBase - riskPenalty - requiredPenalty + (topPick?.recommendation.deal.hasPromotion ? 4 : 0)));
    const stage: BookingDecisionPlan["stage"] = !topPick || requiredNextInputs.length >= 2
      ? "need_more_info"
      : readinessScore >= 82 && !riskFlags.length
        ? "ready_to_book"
        : readinessScore >= 68
          ? "ready_with_caution"
          : "compare_options";
    const serviceSuggestions = await this.loadBookingServiceSuggestions(filters, topPick, profile);
    const uniqueRiskFlags = Array.from(new Set(riskFlags)).slice(0, 5);
    const uniquePolicyNotes = Array.from(new Set(policyNotes)).slice(0, 6);
    const stayNights = Math.max(1, profile.stayNights || 1);
    const originalTotal = topPick
      ? Number(topPick.estimatedTotal || 0) > 0
        ? Number(topPick.estimatedTotal)
        : Number(topPick.gia || 0) * stayNights
      : 0;
    const finalTotal = topPick ? Number(topPick.recommendation.deal.finalTotal || originalTotal) : 0;
    const discount = topPick ? Math.max(0, originalTotal - finalTotal) : 0;
    const deposit = topPick ? Math.ceil(finalTotal * 0.5) : 0;
    const vipTier: BookingDecisionPlan["vipTier"] = !topPick || requiredNextInputs.length
      ? "Needs Info"
      : readinessScore >= 90 && !uniqueRiskFlags.length
        ? "Platinum"
        : readinessScore >= 78
          ? "Gold"
          : "Silver";
    const recommendedActionLabel = stage === "ready_to_book"
      ? "Có thể đặt phòng này"
      : stage === "ready_with_caution"
        ? "Có thể đặt nhưng cần xem điều kiện"
        : stage === "compare_options"
          ? "Nên so sánh thêm phương án"
          : "Cần bổ sung thông tin trước";
    const conciergeBrief = !topPick
      ? "Chưa tìm được phòng đủ tín hiệu, nên cần đổi ngày, ngân sách hoặc khu vực để ra quyết định tốt hơn."
      : requiredNextInputs.length
        ? `${profile.tripBrief} Cần thêm ${requiredNextInputs.join(", ")} trước khi chốt phương án đặt phòng.`
        : uniqueRiskFlags.length
          ? `${profile.tripBrief} Đã có phương án phù hợp, nhưng cần kiểm tra các điểm rủi ro trước khi thanh toán cọc.`
          : `${profile.tripBrief} Phương án này đủ điều kiện để chuyển sang đặt.`;
    const timeline: BookingDecisionPlan["timeline"] = [
      { label: "Hiểu nhu cầu", status: profile.needQuality === "thin" ? "next" : "done" },
      { label: "Đối chiếu phòng", status: topPick ? "done" : "blocked" },
      { label: "So sánh giá/ưu đãi", status: topPick?.recommendation.deal.hasPromotion ? "done" : topPick ? "next" : "blocked" },
      { label: "Nhập thông tin khách", status: topPick && !requiredNextInputs.length ? "next" : "pending" },
      { label: "Cọc VietQR", status: topPick && !requiredNextInputs.length ? "pending" : "blocked" },
      { label: "Check-in nhận phòng", status: "pending" }
    ];
    const signalQualityBonus = profile.needQuality === "rich" ? 8 : profile.needQuality === "usable" ? 3 : -8;
    const customerAdvisorScore = topPick
      ? Math.max(35, Math.min(99, Math.round(
          topPick.recommendation.score * 0.62
          + topPick.recommendation.confidence * 0.25
          + signalQualityBonus
          + (requiredNextInputs.length ? -8 : 4)
          + (topPick.recommendation.badges.length ? 3 : 0)
        )))
      : 28;
    const operationAdvisorScore = topPick
      ? Math.max(35, Math.min(99, Math.round(
          readinessScore * 0.72
          + topPick.recommendation.confidence * 0.16
          + (topPick.recommendation.deal.hasPromotion ? 4 : 0)
          + (topPick.recommendation.decisionNotes.length ? 7 : 0)
          - (uniqueRiskFlags.length * 5)
        )))
      : 25;
    const advisorPanels: BookingDecisionPlan["advisorPanels"] = [
      {
        title: "Mức khớp nhu cầu",
        score: customerAdvisorScore,
        verdict: topPick
          ? customerAdvisorScore >= 82
            ? "Nhu cầu đã khớp mạnh với phòng đề xuất."
            : "Nhu cầu khớp ở mức dùng được, nên so thêm phương án."
          : "Chưa đủ dữ liệu phòng để tư vấn chắc chắn.",
        bullets: topPick
          ? [
              topPick.recommendation.reasons[0] || topPick.recommendation.summary,
              topPick.recommendation.badges.slice(0, 2).join(" · ") || "Ưu tiên đúng nhu cầu khách đã nhập."
            ]
          : requiredNextInputs.slice(0, 2),
        tone: customerAdvisorScore >= 82 ? "positive" : customerAdvisorScore >= 62 ? "balanced" : "risk"
      },
      {
        title: "Điều kiện đặt phòng",
        score: operationAdvisorScore,
        verdict: topPick
          ? operationAdvisorScore >= 82
            ? "Có thể chuyển sang luồng đặt phòng sau khi khách xác nhận."
            : "Cần kiểm tra điều kiện trước khi thu cọc."
          : "Chưa thể kiểm định vì chưa có phòng đề xuất.",
        bullets: topPick
          ? [
              topPick.recommendation.deal.hasPromotion
                ? `Ưu đãi hợp lệ dự kiến: ${topPick.recommendation.deal.label}.`
                : "Chưa có mã giảm phù hợp, dùng giá niêm yết để quyết định.",
              uniqueRiskFlags[0] || "Trạng thái phòng đủ điều kiện để tiếp tục."
            ]
          : uniqueRiskFlags.slice(0, 2),
        tone: operationAdvisorScore >= 82 ? "positive" : operationAdvisorScore >= 62 ? "balanced" : "risk"
      }
    ];
    const getRuleScore = (patterns: RegExp[], fallback: number) => {
      const matched = topPick?.recommendation.explainability.rule_breakdown.find((rule) =>
        patterns.some((pattern) => pattern.test(rule.label))
      );
      return Math.max(0, Math.min(99, matched ? 55 + matched.score * 2 : fallback));
    };
    const budgetMatrixScore = profile.targetBudget > 0 && topPick
      ? Math.max(0, Math.min(99, getRuleScore([/ngân sách/i], 60) + (topPick.recommendation.deal.hasPromotion ? 8 : 0)))
      : profile.targetBudget > 0 ? 54 : 42;
    const capacityMatrixScore = getRuleScore([/sức chứa/i], filters.so_khach ? 66 : 40);
    const locationMatrixScore = getRuleScore([/tỉnh|khoảng cách|địa điểm/i], filters.dia_diem || filters.hotel_city ? 66 : 45);
    const operationMatrixScore = topPick
      ? Math.max(0, Math.min(99, readinessScore - uniqueRiskFlags.length * 2))
      : 25;
    const toTone = (score: number): "positive" | "balanced" | "risk" => score >= 78 ? "positive" : score >= 55 ? "balanced" : "risk";
    const decisionMatrix: BookingDecisionPlan["decisionMatrix"] = [
      {
        criterion: "Sức chứa",
        score: capacityMatrixScore,
        verdict: capacityMatrixScore >= 78 ? "Vừa nhu cầu" : capacityMatrixScore >= 55 ? "Chấp nhận được" : "Cần bổ sung số khách",
        detail: filters.so_khach ? `Đã kiểm tra cho ${filters.so_khach} khách.` : "Thiếu số khách nên chưa khóa được độ phù hợp.",
        tone: toTone(capacityMatrixScore)
      },
      {
        criterion: "Ngân sách",
        score: budgetMatrixScore,
        verdict: budgetMatrixScore >= 78 ? "Tối ưu giá" : budgetMatrixScore >= 55 ? "Trong vùng cân nhắc" : "Chưa rõ ngân sách",
        detail: topPick?.recommendation.deal.hasPromotion
          ? `Đã tính ưu đãi còn ${topPick.recommendation.deal.finalTotalFormatted}.`
          : profile.targetBudget > 0
            ? `Đang so với ngân sách ${formatMoney(profile.targetBudget)} / đêm.`
            : "Chưa có ngân sách để tối ưu giá.",
        tone: toTone(budgetMatrixScore)
      },
      {
        criterion: "Vị trí/view",
        score: locationMatrixScore,
        verdict: locationMatrixScore >= 78 ? "Khớp tốt" : locationMatrixScore >= 55 ? "Có thể chấp nhận" : "Cần nói rõ khu vực",
        detail: topPick?.recommendation.reasons.find((item) => /gần|khu vực|view|Nằm đúng/i.test(item)) || "Ưu tiên điểm đến, thành phố và view nếu người dùng có nêu.",
        tone: toTone(locationMatrixScore)
      },
      {
        criterion: "Vận hành",
        score: operationMatrixScore,
        verdict: operationMatrixScore >= 78 ? "Sẵn sàng xử lý" : operationMatrixScore >= 55 ? "Cần kiểm tra thêm" : "Chưa nên thu cọc",
        detail: topPick ? "Đã xét trạng thái phòng, cọc VietQR và điều kiện khuyến mãi." : "Chưa có phòng để chuyển sang nghiệp vụ đặt.",
        tone: toTone(operationMatrixScore)
      }
    ];
    const questionByMissingSignal: Record<string, string> = {
      "số khách": profile.travelerIntent === "family"
        ? "Gia đình mình khoảng mấy người và có trẻ em không?"
        : "Bạn đi mấy người để kiểm tra đúng sức chứa phòng?",
      "khu vực muốn ở": profile.travelerIntent === "beach"
        ? "Bạn muốn ưu tiên biển nào: Mỹ Khê, Mũi Nai/Hà Tiên, Phú Quốc hay Nha Trang?"
        : "Bạn muốn ở khu vực hoặc gần địa điểm nào?",
      "ngân sách": profile.travelerIntent === "luxury"
        ? "Bạn muốn giữ trải nghiệm cao cấp trong khoảng ngân sách nào mỗi đêm?"
        : "Ngân sách tối đa mỗi đêm của bạn khoảng bao nhiêu?",
      "ngày nhận/trả phòng": profile.experienceTags.includes("trip:peak")
        ? "Bạn đi dịp lễ/cuối tuần ngày nào để kiểm tra phòng trống chính xác?"
        : "Bạn muốn nhận phòng và trả phòng ngày nào?"
    };
    const suggestedReplies = new Set<string>();
    if (requiredNextInputs.includes("số khách")) {
      suggestedReplies.add("2 người");
      suggestedReplies.add("Gia đình 4 người");
    }
    if (requiredNextInputs.includes("khu vực muốn ở")) {
      if (profile.travelerIntent === "beach") {
        suggestedReplies.add("Biển Mỹ Khê");
        suggestedReplies.add("Hà Tiên - Mũi Nai");
      } else {
        suggestedReplies.add("Gần biển Mỹ Khê");
        suggestedReplies.add("Gần trung tâm Đà Nẵng");
      }
    }
    if (requiredNextInputs.includes("ngân sách")) {
      suggestedReplies.add("Dưới 2 triệu một đêm");
      suggestedReplies.add("Rẻ hơn nhưng vẫn sạch đẹp");
    }
    if (requiredNextInputs.includes("ngày nhận/trả phòng")) {
      suggestedReplies.add("Cuối tuần này 2 đêm");
      suggestedReplies.add("Cuối tuần sau 2 đêm");
    }
    if (profile.experienceTags.includes("amenity:pool")) {
      suggestedReplies.add("Ưu tiên hồ bơi");
    }
    if (profile.experienceTags.includes("amenity:breakfast")) {
      suggestedReplies.add("Có ăn sáng");
    }
    if (profile.refinementIntent) {
      suggestedReplies.add("So sánh vì sao phòng này tốt nhất");
      suggestedReplies.add("Cho phương án an toàn hơn");
    }
    if (topPick) {
      suggestedReplies.add("Rẻ hơn");
      suggestedReplies.add("Cao cấp hơn");
      suggestedReplies.add("Gần hơn");
    }
    const nextBestQuestion = requiredNextInputs[0]
      ? questionByMissingSignal[requiredNextInputs[0]] || `Bạn bổ sung giúp mình ${requiredNextInputs[0]} nhé?`
      : topPick
        ? "Bạn muốn giữ phương án này để chuyển sang bước nhập thông tin đặt phòng không?"
        : "Bạn muốn nới ngân sách, đổi ngày hay mở rộng khu vực tìm kiếm?";
    const technologyStack: BookingDecisionPlan["technologyStack"] = [];

    return {
      stage,
      vipTier,
      readinessScore,
      readyToBook: Boolean(topPick && requiredNextInputs.length === 0 && readinessScore >= 68),
      recommendedActionLabel,
      conciergeBrief,
      requiredNextInputs,
      riskFlags: uniqueRiskFlags,
      policyNotes: uniquePolicyNotes,
      nextSteps,
      conversationalHints: {
        interpretedAsFollowUp: profile.conversationMode === "follow_up",
        refinement: profile.refinementIntent,
        nextBestQuestion,
        suggestedReplies: Array.from(suggestedReplies).slice(0, 4)
      },
      technologyStack,
      moneySummary: topPick ? {
        stayNights,
        originalTotal: formatMoney(originalTotal),
        discount: formatMoney(discount),
        finalTotal: formatMoney(finalTotal),
        deposit: formatMoney(deposit),
        paymentLabel: "Cọc 50% qua VietQR/SePay để giữ phòng"
      } : null,
      timeline,
      advisorPanels,
      decisionMatrix,
      serviceSuggestions,
      comparisonSummary: [topPick, ...alternatives]
        .filter((room): room is ScoredRoom => Boolean(room))
        .slice(0, 4)
        .map((room) => ({
        roomId: room.id,
        hotel: room.khachSan,
        room: `${room.soPhong} · ${room.loaiPhong}`,
        score: room.recommendation.score,
        finalTotal: room.recommendation.deal.finalTotalFormatted,
        mainReason: room.recommendation.reasons[0] || room.recommendation.summary,
        tradeoff: room.recommendation.tradeoffs[0] || null
      }))
    };
  }

  private async loadBookingServiceSuggestions(
    filters: SearchBookingInput,
    topPick: ScoredRoom | null,
    profile?: BookingDecisionProfile
  ): Promise<BookingServiceSuggestion[]> {
    if (!topPick) return [];

    const result = await query<{
      id: number;
      name: string;
      price: number;
      usageCount: number;
    }>(
      `
        SELECT
          dv.madichvu AS id,
          dv.tendichvu AS name,
          dv.giadichvu AS price,
          COUNT(ctdv.madichvu)::int AS "usageCount"
        FROM dichvu dv
        LEFT JOIN chitietdichvu ctdv ON ctdv.madichvu = dv.madichvu
        WHERE COALESCE(dv.trangthai, 'HoatDong') = 'HoatDong'
        GROUP BY dv.madichvu, dv.tendichvu, dv.giadichvu
      `
    );

    const tags = profile?.experienceTags || [];
    const intent = profile?.travelerIntent || "unknown";
    const wantsFood = intent === "foodie" || tags.includes("amenity:breakfast");
    const wantsBeachOrRelax = intent === "beach" || intent === "wellness" || tags.includes("near:beach") || tags.includes("amenity:spa");
    const wantsFamilyOrGroup = intent === "family" || Number(filters.so_khach || 0) >= 3;

    const scored = result.rows
      .map((item) => {
        const normalized = this.normalizeForAi(item.name);
        let relevance = Math.min(8, Number(item.usageCount || 0));
        if (wantsFood && /buffet|an sang|bua sang|an uong|hai san|bbq|tra chieu/.test(normalized)) relevance += 36;
        else if (wantsFood && /thuc an|nuoc uong/.test(normalized)) relevance += 20;
        if (wantsBeachOrRelax && /tra chieu|xe dap|spa|massage|bua sang|hai san/.test(normalized)) relevance += 20;
        if (wantsFamilyOrGroup && /dua don|buffet|hai san|giuong phu|an uong/.test(normalized)) relevance += 18;
        if (/buffet an sang|an uong|dua don san bay|spa|giat ui|tra chieu|xe may/.test(normalized)) relevance += 6;
        return { ...item, normalized, relevance };
      })
      .sort((a, b) => b.relevance - a.relevance || Number(a.price) - Number(b.price))
      .slice(0, 8);

    return scored.map((item) => {
      const normalized = item.normalized;
      const reason = /dua don|san bay|xe/.test(normalized)
        ? "Thuận tiện di chuyển tới khách sạn hoặc dạo quanh điểm đến."
        : /an sang|buffet|an uong|hai san|bbq|tra chieu|thuc an/.test(normalized)
          ? "Phù hợp nhu cầu ăn uống & ẩm thực ngay tại nơi lưu trú."
          : /spa|massage/.test(normalized)
            ? "Hợp với kỳ nghỉ dưỡng hoặc khách muốn thư giãn thêm."
            : filters.so_khach > 2
              ? "Hợp cho nhóm khách/gia đình cần chuẩn bị tiện ích trước."
              : "Có thể đặt kèm ngay trên phiếu đặt phòng.";

      return {
        id: item.id,
        name: item.name,
        price: Number(item.price || 0),
        priceFormatted: formatMoney(item.price),
        reason
      };
    });
  }

  private scoreRoom(
    room: SearchRoomRow,
    filters: SearchBookingInput,
    memory: CustomerPreferenceMemory,
    profile: BookingDecisionProfile,
    activePromotions: PromotionCandidate[]
  ): ScoredRoom {
    let score = 35;
    const ruleBreakdown: Array<{ label: string; score: number; tone: string }> = [];
    const memoryBreakdown: Array<{ label: string; score: number; tone: string }> = [];
    const reasons: string[] = [];
    const badges: string[] = [];
    const tradeoffs: string[] = [];
    const decisionNotes: string[] = [];
    const price = Number(room.gia || 0);
    const abnormalPrice = this.hasSuspiciousRoomPrice(room);
    const subtotal = Number(room.estimatedTotal || 0) > 0
      ? Number(room.estimatedTotal)
      : price * Math.max(1, profile.stayNights || 1);
    const promotionDeal = this.findBestPromotionDeal(activePromotions, subtotal, filters);
    const effectiveNightlyPrice = profile.stayNights > 0
      ? Math.round(promotionDeal.finalTotal / profile.stayNights)
      : Math.max(0, price - promotionDeal.discount);

    const addRule = (label: string, value: number, tone = value >= 0 ? "positive" : "risk") => {
      score += value;
      ruleBreakdown.push({ label, score: value, tone });
    };
    const sameText = (left: string | null | undefined, right: string | null | undefined) =>
      this.normalizeForAi(String(left || "")) === this.normalizeForAi(String(right || ""));
    const roomTypeText = this.normalizeForAi(`${room.loaiPhong || ""} ${room.loaiLuuTruTen || ""} ${room.loaiLuuTruMa || ""}`);
    const bedText = this.normalizeForAi(room.loaiGiuong || "");
    const viewText = this.normalizeForAi(room.viewPhong || "");
    const roomText = this.normalizeForAi([
      room.khachSan,
      room.loaiPhong,
      room.loaiLuuTruTen,
      room.viewPhong,
      room.ghiChu,
      room.nearbyPlaceName,
      room.diaChi,
      room.quanHuyen,
      room.tinhThanh
    ].filter(Boolean).join(" "));

    if (abnormalPrice) {
      addRule("Giá phòng bất thường", -18, "risk");
      tradeoffs.push(`Giá ${formatMoney(price)} / đêm thấp bất thường, nên kiểm tra lại dữ liệu phòng trước khi đặt.`);
    }

    // Budget per-night scoring for multi-night stays
    if (profile.stayNights > 1 && filters.gia_goi_y > 0) {
      const nightlyDiff = Math.abs(effectiveNightlyPrice - filters.gia_goi_y) / filters.gia_goi_y;
      if (nightlyDiff <= 0.05) {
        addRule("Giá mỗi đêm khớp ngân sách", 6);
        badges.push("Giá/đêm chuẩn");
      } else if (nightlyDiff <= 0.10) {
        addRule("Giá sát ngân sách mục tiêu", 8);
        badges.push("Giá/đêm rất hợp ngân sách");
      }
    }
    if (filters.gia_den > 0 && effectiveNightlyPrice > filters.gia_den * 1.5) {
      addRule("Vượt ngân sách đáng kể", -10, "risk");
      tradeoffs.push(`Giá/đêm (${formatMoney(effectiveNightlyPrice)}) cao hơn ngân sách tối đa ~${Math.round((effectiveNightlyPrice / filters.gia_den - 1) * 100)}%.`);
    }

    // Review score boost (field may not be in SearchRoomRow — safe cast via unknown)
    const reviewScore = Number((room as unknown as Record<string, unknown>)["diemDanhGia"] ?? 0);
    if (reviewScore >= 4.5) {
      addRule("Đánh giá xuất sắc", 8);
      badges.push("Đánh giá xuất sắc");
      reasons.push(`Khách đánh giá ${reviewScore}/5 — xếp loại xuất sắc.`);
    } else if (reviewScore >= 4.0) {
      addRule("Đánh giá tốt", 4);
      badges.push("Được đánh giá tốt");
    }

    if (profile.travelerIntent === "family") {
      if (Number(room.soKhachToiDa || 0) >= Math.max(3, filters.so_khach || 3)) {
        addRule("Nhận diện chuyến đi gia đình", 7);
        badges.push("Hợp gia đình");
        reasons.push("Nhận diện nhu cầu gia đình nên ưu tiên phòng đủ sức chứa và dễ chuẩn bị dịch vụ kèm.");
      }
      if (/family|suite/.test(roomTypeText)) addRule("Loại phòng hợp gia đình", 5);
    } else if (profile.travelerIntent === "couple") {
      if (/bien|vuon|ocean|sea|garden/.test(viewText)) {
        addRule("Nhận diện cặp đôi/nghỉ lãng mạn", 6);
        badges.push("Hợp cặp đôi");
        reasons.push("View phòng hợp với chuyến đi cặp đôi hoặc kỷ niệm.");
      }
      if (/king|double|queen/.test(bedText)) addRule("Giường hợp cặp đôi", 4);
    } else if (profile.travelerIntent === "business") {
      if (/hotel/.test(roomTypeText) || filters.hotel_city || filters.hotel_district) {
        addRule("Nhận diện chuyến công tác", 5);
        badges.push("Hợp công tác");
        reasons.push("Ưu tiên phương án dễ di chuyển, rõ vị trí và thao tác check-in nhanh.");
      }
    } else if (profile.travelerIntent === "wellness") {
      if (/resort|suite|vip/.test(roomTypeText) || /bien|vuon/.test(viewText)) {
        addRule("Nhận diện nghỉ dưỡng/wellness", 7);
        badges.push("Hợp nghỉ dưỡng");
        reasons.push("Ưu tiên không gian nghỉ dưỡng, view thoáng và dịch vụ thư giãn kèm theo.");
      }
    } else if (profile.travelerIntent === "luxury") {
      if (/suite|vip|resort|penthouse/.test(roomTypeText) || Number(room.dienTich || 0) >= 35) {
        addRule("Nhận diện nhu cầu cao cấp", 8);
        badges.push("Cao cấp");
        reasons.push("Nhận diện nhu cầu cao cấp nên ưu tiên phòng rộng, loại phòng tốt và trải nghiệm đẹp.");
      }
    } else if (profile.travelerIntent === "saving" && promotionDeal.hasPromotion) {
      addRule("Nhận diện nhu cầu tiết kiệm", 5);
      badges.push("Tối ưu chi phí");
      reasons.push("Ưu tiên phương án có ưu đãi để giảm tổng tiền đặt phòng.");
    } else if (profile.travelerIntent === "beach") {
      if (/bien|beach|sea|ocean|mui nai|my khe|phu quoc|nha trang|vung tau|hoang hon/.test(roomText)) {
        addRule("Nhận diện chuyến đi biển", 8);
        badges.push("Hợp đi biển");
        reasons.push("Phù hợp nhu cầu đi biển vì có tín hiệu gần biển, view biển hoặc khu nghỉ dưỡng biển.");
      }
      if (/resort/.test(roomTypeText)) addRule("Loại lưu trú hợp nghỉ biển", 5);
    } else if (profile.travelerIntent === "foodie") {
      if (/trung tam|cho dem|dia phuong|hai san|ben ninh kieu|ha tien|hoi an|can tho/.test(roomText)) {
        addRule("Nhận diện nhu cầu ăn uống địa phương", 6);
        badges.push("Dễ ăn uống");
        reasons.push("Vị trí/ghi chú phòng có tín hiệu thuận tiện ăn uống hoặc khám phá địa phương.");
      }
    } else if (profile.travelerIntent === "adventure") {
      if (room.nearbyPlaceName || /gan|tham quan|nui|cho noi|ba na|thach dong|trung tam/.test(roomText)) {
        addRule("Nhận diện nhu cầu tham quan", 6);
        badges.push("Dễ tham quan");
        reasons.push("Phòng có tín hiệu thuận tuyến tham quan hoặc gần điểm đến cần đi.");
      }
    }

    if (profile.experienceTags.includes("amenity:pool") && /resort|vip|suite|bien|nghi duong|ho boi|pool/.test(roomText)) {
      addRule("Ưu tiên hồ bơi/nghỉ dưỡng", 4);
      badges.push("Có vibe nghỉ dưỡng");
      decisionNotes.push("Nên kiểm tra chi tiết tiện ích hồ bơi của cơ sở trước khi chốt.");
    }

    if (profile.experienceTags.includes("amenity:breakfast") && /hotel|resort|suite|buffet|an sang|breakfast/.test(roomText)) {
      addRule("Ưu tiên bữa sáng", 3);
      decisionNotes.push("Nên xem chính sách bữa sáng trong chi tiết phòng trước khi thanh toán.");
    }

    if (profile.experienceTags.includes("amenity:transfer") && /san bay|trung tam|transit|rach gia|ben tau|dua don/.test(roomText)) {
      addRule("Ưu tiên di chuyển/đưa đón", 4);
      badges.push("Dễ di chuyển");
    }

    if (profile.experienceTags.includes("audience:kids") && (Number(room.soKhachToiDa || 0) >= 4 || /family|suite|resort/.test(roomText))) {
      addRule("Phù hợp gia đình có trẻ em", 5);
      badges.push("Hợp trẻ em");
      reasons.push("Ưu tiên phòng rộng hoặc loại lưu trú dễ sắp xếp cho gia đình có trẻ em.");
    }

    if (profile.experienceTags.includes("audience:elderly") && /trung tam|hotel|thanh pho|de di chuyen|gan/.test(roomText)) {
      addRule("Dễ di chuyển cho người lớn tuổi", 4);
      badges.push("Dễ di chuyển");
      reasons.push("Có tín hiệu vị trí thuận tiện, phù hợp khi đi cùng người lớn tuổi.");
    }

    if (filters.so_khach > 0) {
      const spareCapacity = Number(room.soKhachToiDa || 0) - filters.so_khach;
      if (room.soKhachToiDa === filters.so_khach) {
        addRule("Khớp đúng sức chứa", 16);
        reasons.push("Sức chứa của phòng khớp rất sát với nhu cầu hiện tại.");
        badges.push("Vừa nhóm");
      } else if (spareCapacity > 0 && spareCapacity <= 2) {
        addRule("Đủ sức chứa, dư ít", 13);
        reasons.push(`Phòng đủ cho ${filters.so_khach} khách và chỉ dư ${spareCapacity} chỗ, ít lãng phí tiền phòng.`);
      } else if (spareCapacity > 2) {
        addRule("Đủ sức chứa nhưng hơi rộng", 8, "balanced");
        tradeoffs.push(`Phòng dư ${spareCapacity} chỗ, hợp nếu cần thoải mái nhưng có thể không tối ưu chi phí.`);
      }
    } else {
      addRule("Chưa có số khách", 3, "balanced");
      tradeoffs.push("Chưa biết số khách nên chưa thể kiểm tra độ vừa sức chứa thật chính xác.");
    }

    if (profile.targetBudget > 0) {
      const diffRatio = Math.abs(effectiveNightlyPrice - profile.targetBudget) / Math.max(profile.targetBudget, 1);
      const underBudgetBonus = effectiveNightlyPrice <= profile.targetBudget ? 3 : 0;
      const budgetScore = Math.max(-8, Math.round(22 - diffRatio * 28) + underBudgetBonus);
      addRule("Độ khớp ngân sách mỗi đêm", budgetScore, budgetScore >= 14 ? "positive" : budgetScore >= 6 ? "balanced" : "risk");
      if (budgetScore >= 14) {
        badges.push("Hợp ngân sách");
        reasons.push(
          effectiveNightlyPrice <= profile.targetBudget
            ? `Giá sau ưu đãi khoảng ${formatMoney(effectiveNightlyPrice)} / đêm, nằm trong ngân sách bạn đưa ra.`
            : `Giá sau ưu đãi khoảng ${formatMoney(effectiveNightlyPrice)} / đêm, cao hơn ngân sách nhưng vẫn còn gần mức bạn đưa ra.`
        );
      }
      if (effectiveNightlyPrice > profile.targetBudget) {
        tradeoffs.push(`Giá sau ưu đãi vẫn cao hơn ngân sách khoảng ${formatMoney(effectiveNightlyPrice - profile.targetBudget)} / đêm.`);
      }
    } else {
      addRule("Chưa có ngân sách", 4, "balanced");
      tradeoffs.push("Chưa có ngân sách nên hệ thống ưu tiên phương án cân bằng thay vì tối ưu giá tuyệt đối.");
    }

    if (filters.hotel_city && sameText(room.tinhThanh, filters.hotel_city)) {
      addRule("Đúng tỉnh/thành muốn ở", 12);
      reasons.push(`Nằm đúng khu vực ${room.tinhThanh} mà bạn đang nhắm tới.`);
    }

    if (filters.dia_diem && room.nearbyPlaceName) {
      const distance = Number(room.nearbyDistanceKm || 0);
      const locationScore = distance > 0 ? Math.max(6, Math.round(22 - Math.min(distance, 35) / 1.7)) : 12;
      addRule("Gần địa điểm cần đến", locationScore, locationScore >= 15 ? "positive" : "balanced");
      reasons.push(`Khách sạn gần ${room.nearbyPlaceName}${room.nearbyDistanceLabel ? ` khoảng ${room.nearbyDistanceLabel}` : ""}.`);
      badges.push("Gần điểm đến");
      if (Number(room.nearbyTravelMinutes || 0) > 25) {
        tradeoffs.push(`Thời gian di chuyển tới điểm quan tâm khoảng ${room.nearbyTravelTimeLabel}.`);
      }
    } else if (filters.dia_diem) {
      addRule("Chưa đối chiếu được khoảng cách tới điểm đến", -5, "risk");
      tradeoffs.push("Có điểm đến nhưng phòng chưa có dữ liệu khoảng cách trực tiếp.");
    }

    if (Number(room.userDistanceKm || 0) > 0) {
      const userDistance = Number(room.userDistanceKm);
      const userDistanceScore = Math.max(0, Math.round(10 - Math.min(userDistance, 30) / 3));
      addRule("Khoảng cách từ vị trí hiện tại", userDistanceScore, userDistanceScore >= 6 ? "positive" : "balanced");
    }

    if (filters.loai_luu_tru && sameText(room.loaiLuuTruMa, filters.loai_luu_tru)) {
      addRule("Đúng loại cơ sở muốn đặt", 8);
      badges.push(room.loaiLuuTruTen || filters.loai_luu_tru);
    } else if (filters.loai_luu_tru) {
      addRule("Khác loại cơ sở mong muốn", -4, "risk");
      tradeoffs.push(`Không đúng loại cơ sở ${filters.loai_luu_tru}, nhưng vẫn được đưa vào để bạn có phương án thay thế.`);
    }

    if (filters.loai_phong && sameText(room.loaiPhong, filters.loai_phong)) {
      addRule("Đúng loại phòng", 12);
      badges.push(room.loaiPhong);
    } else if (filters.loai_phong) {
      addRule("Khác loại phòng mong muốn", -4, "risk");
      tradeoffs.push(`Loại phòng là ${room.loaiPhong}, chưa đúng yêu cầu ${filters.loai_phong}.`);
    }

    if (filters.loai_giuong && sameText(room.loaiGiuong, filters.loai_giuong)) {
      addRule("Đúng loại giường", 6);
    } else if (filters.loai_giuong) {
      addRule("Khác loại giường mong muốn", -2, "risk");
    }

    if (filters.view_phong && sameText(room.viewPhong, filters.view_phong)) {
      addRule("Đúng view mong muốn", 8);
      badges.push(`View ${room.viewPhong}`);
    } else if (filters.view_phong) {
      addRule("Khác view mong muốn", -3, "risk");
      tradeoffs.push(`View hiện tại là ${room.viewPhong || "chưa rõ"}, chưa khớp view ${filters.view_phong}.`);
    }

    if (profile.stayNights > 0 && room.estimatedTotal) {
      addRule("Đã tính tổng tiền và tiền cọc", 6);
      decisionNotes.push(`Tổng dự kiến ${room.estimatedTotalFormatted}, cọc 50% khoảng ${room.estimatedDepositFormatted}.`);
    }

    if (promotionDeal.hasPromotion) {
      addRule("Có khuyến mãi phù hợp", 7);
      badges.push("Có ưu đãi");
      decisionNotes.push(`${promotionDeal.label}: tiết kiệm ${promotionDeal.savingLabel}, còn khoảng ${promotionDeal.finalTotalFormatted}.`);
    }

    if (String(room.trangThaiRealtime || "").toLowerCase() === "available" || String(room.trangThai || "").toLowerCase() === "trong") {
      addRule("Trạng thái phòng sẵn sàng", 8);
      decisionNotes.push("Phòng đang đủ điều kiện để chuyển sang bước đặt.");
    }

    if (room.dienTich && Number(room.dienTich) >= 28) {
      addRule("Diện tích thoải mái", 3);
    }

    if (memory.hasMemory) {
      if (memory.roomType && sameText(memory.roomType, room.loaiPhong)) {
        score += 8;
        memoryBreakdown.push({ label: "Gu loại phòng trước đây", score: 8, tone: "memory" });
        reasons.push("Loại phòng này gần với lịch sử đặt phòng trước đây của khách.");
      }
      if (memory.city && sameText(memory.city, room.tinhThanh)) {
        score += 6;
        memoryBreakdown.push({ label: "Điểm đến từng ưu tiên", score: 6, tone: "memory" });
      }
      if (memory.view && sameText(memory.view, room.viewPhong)) {
        score += 4;
        memoryBreakdown.push({ label: "View từng chọn", score: 4, tone: "memory" });
      }
      if (memory.avgSpend > 0 && price <= memory.avgSpend * 1.15) {
        score += 4;
        memoryBreakdown.push({ label: "Gần mức chi trước đây", score: 4, tone: "memory" });
      }
    }

    const needAgentScore = Math.round(
      (ruleBreakdown
        .filter((item) => [
          "Khớp đúng sức chứa",
          "Đủ sức chứa, dư ít",
          "Đủ sức chứa nhưng hơi rộng",
          "Đúng tỉnh/thành muốn ở",
          "Gần địa điểm cần đến",
          "Đúng loại cơ sở muốn đặt",
          "Đúng loại phòng",
          "Đúng view mong muốn",
          "Nhận diện chuyến đi biển",
          "Loại lưu trú hợp nghỉ biển",
          "Nhận diện nhu cầu ăn uống địa phương",
          "Nhận diện nhu cầu tham quan",
          "Phù hợp gia đình có trẻ em",
          "Dễ di chuyển cho người lớn tuổi"
        ].includes(item.label))
        .reduce((sum, item) => sum + Math.max(0, item.score), 0) / 82) * 99
    );
    const bookingAgentScore = Math.round(
      (ruleBreakdown
        .filter((item) => ["Độ khớp ngân sách mỗi đêm", "Đã tính tổng tiền và tiền cọc", "Có khuyến mãi phù hợp", "Trạng thái phòng sẵn sàng", "Khoảng cách từ vị trí hiện tại"].includes(item.label))
        .reduce((sum, item) => sum + Math.max(0, item.score), 0) / 43) * 99
    );
    const confidence = Math.max(45, Math.min(96, 52 + profile.hardSignals.length * 8 - profile.missingSignals.length * 7 + (memory.hasMemory ? 8 : 0)));
    score += Math.round((needAgentScore + bookingAgentScore) / 18);

    const tradeoffCap = abnormalPrice ? 72 : tradeoffs.length >= 2 ? 88 : tradeoffs.length ? 93 : 99;
    const confidenceCap = confidence + (profile.needQuality === "rich" ? 10 : profile.needQuality === "usable" ? 8 : 4);

    // Weekend checkin bonus
    if (filters.ngay_nhan) {
      const dow = dayjs(filters.ngay_nhan).day(); // 0=Sun,5=Fri,6=Sat
      if (dow === 5 || dow === 6 || dow === 0) {
        addRule("Check-in dịp cuối tuần", 2);
        badges.push("Phù hợp cuối tuần");
      }
    }

    const finalScore = Math.max(45, Math.min(99, score, tradeoffCap, confidenceCap));

    const tone: "strong" | "good" | "balanced" =
      finalScore >= 86 ? "strong" : finalScore >= 72 ? "good" : "balanced";
    const label = finalScore >= 90
      ? "Đề xuất ưu tiên"
      : tone === "strong"
        ? "Rất đáng đặt"
        : tone === "good"
          ? "Phù hợp để đặt"
          : "Cần cân nhắc";

    const khachSanDisplay = formatVietnameseHotelName(room.khachSan || "Khách sạn");
    const tinhThanhDisplay = formatVietnameseLocation(room.tinhThanh || "") || room.tinhThanh;
    const diaChiDisplay =
      formatVietnameseAddress(room.diaChi || "", room.tinhThanh || "") ||
      [formatVietnameseLocation(room.quanHuyen || ""), tinhThanhDisplay].filter(Boolean).join(", ");

    return {
      ...room,
      khachSanDisplay,
      tinhThanhDisplay,
      diaChiDisplay,
      recommendation: {
        score: finalScore,
        confidence,
        tone,
        label,
        headline: `${room.loaiPhong} - phòng ${room.soPhong} tại ${room.khachSan}`,
        summary: this.buildRecommendationSummary(room, filters, memory, finalScore, promotionDeal),
        reasons: reasons.length ? reasons : ["Phù hợp với nhóm tiêu chí tìm kiếm hiện tại."],
        badges: Array.from(new Set(badges)).slice(0, 4),
        tradeoffs: tradeoffs.slice(0, 3),
        decisionNotes: decisionNotes.length ? decisionNotes.slice(0, 3) : [profile.decisionQuestion],
        deal: promotionDeal,
        explainability: {
          final_score: finalScore,
          confidence,
          rule_breakdown: ruleBreakdown,
          memory_breakdown: memoryBreakdown,
          professional_votes: [
            {
              agent: "Khớp nhu cầu",
              score: Math.max(45, Math.min(99, needAgentScore)),
              verdict: needAgentScore >= 75 ? "Nhu cầu và phòng khớp mạnh." : "Còn nên hỏi thêm hoặc so sánh lựa chọn khác."
            },
            {
              agent: "Kiểm tra đặt phòng",
              score: Math.max(45, Math.min(99, bookingAgentScore)),
              verdict: bookingAgentScore >= 75 ? "Có cơ sở để chuyển sang bước đặt." : "Cần kiểm tra thêm ngân sách, ngày ở hoặc tổng tiền."
            }
          ]
        }
      }
    };
  }

  private buildBookingSearchHref(filters: SearchBookingInput) {
    const params = new URLSearchParams();
    if (filters.loai_phong) params.set("loai_phong", filters.loai_phong);
    if (filters.loai_giuong) params.set("loai_giuong", filters.loai_giuong);
    if (filters.view_phong) params.set("view_phong", filters.view_phong);
    if (filters.dia_diem) params.set("dia_diem", filters.dia_diem);
    if (filters.loai_luu_tru) params.set("loai_luu_tru", filters.loai_luu_tru);
    if (filters.hotel_city) params.set("hotel_city", filters.hotel_city);
    if (filters.hotel_district) params.set("hotel_district", filters.hotel_district);
    if (filters.hotel_name) params.set("hotel_name", filters.hotel_name);
    if (filters.so_khach > 0) params.set("so_khach", String(filters.so_khach));
    if (filters.gia_goi_y > 0) params.set("gia_goi_y", String(filters.gia_goi_y));
    if (filters.ngay_nhan) params.set("ngay_nhan", dayjs(filters.ngay_nhan).format("YYYY-MM-DD"));
    if (filters.ngay_tra) params.set("ngay_tra", dayjs(filters.ngay_tra).format("YYYY-MM-DD"));
    return `/booking/search?${params.toString()}`;
  }

  private buildRecommendationSummary(
    room: SearchRoomRow,
    filters: SearchBookingInput,
    memory: CustomerPreferenceMemory,
    finalScore: number,
    deal?: PromotionDeal
  ) {
    const pieces: string[] = [];

    if (filters.dia_diem && room.nearbyPlaceName) {
      pieces.push(`Phòng này gần ${room.nearbyPlaceName}${room.nearbyDistanceLabel ? ` khoảng ${room.nearbyDistanceLabel}` : ""}`);
    } else if (filters.hotel_city) {
      pieces.push(`Phòng này nằm đúng khu vực ${room.tinhThanh}`);
    } else {
      pieces.push(`Phòng này nằm tại ${room.khachSan}, ${room.tinhThanh}`);
    }

    if (filters.gia_goi_y > 0) {
      const effectivePrice = deal?.hasPromotion && room.estimatedNights
        ? Math.round(deal.finalTotal / Math.max(1, room.estimatedNights))
        : Number(room.gia);
      const diff = Math.abs(effectivePrice - filters.gia_goi_y);
      pieces.push(
        diff <= 300000
          ? "mức giá sau đối chiếu bám khá sát ngân sách bạn đưa ra"
          : "mức giá sau đối chiếu vẫn nằm trong vùng có thể cân nhắc so với ngân sách"
      );
    } else {
      pieces.push("mức giá đủ cân bằng để dễ chốt ở bước tiếp theo");
    }

    if (deal?.hasPromotion) {
      pieces.push(`có thể áp ${deal.label} để còn khoảng ${deal.finalTotalFormatted}`);
    }

    if (filters.so_khach > 0) {
      pieces.push(`và sức chứa phù hợp cho nhóm ${filters.so_khach} khách`);
    }

    if (memory.hasMemory) {
      pieces.push("đồng thời có vài tín hiệu gần với gu đặt phòng trước đây của khách");
    }

    return `${pieces.join(", ")}. Độ phù hợp hiện tại ở mức ${finalScore}/99.`;
  }

  private detectSentiment(message: string): "frustrated" | "excited" | "urgent" | "neutral" {
    const t = this.normalizeForAi(message);
    if (/(mai khong|sao khong|te qua|chan qua|khong tim duoc|tim hoai|mai|buc|kho chiu|khong hieu gi|do|chan|that vong|tim mai|lau the|lau vay)/.test(t)) {
      return "frustrated";
    }
    if (/(gap|khan|ngay hom nay|toi nay|sang mai|can ngay|con phong|kip khong|con kip|con khong|chieu nay|bay gio)/.test(t)) {
      return "urgent";
    }
    if (/(tuyet|perfect|xin|ngon|hay qua|thich qua|dep|wow|ung|hop ly|qua tot|dinh|chuan|ngon lam|that su|rat dep|rat tot)/.test(t)) {
      return "excited";
    }
    return "neutral";
  }

  /** Matches services the guest typed in chat against the live `dichvu` catalog and keeps earlier picks. */
  private async resolveServiceRequests(message: string, previous: Array<{ service_id: number; quantity: number }>) {
    try {
      const catalog = await this.bookingService.getActiveServices();
      return mergeServiceRequests(previous, matchServiceRequests(message, catalog), catalog);
    } catch {
      return { items: [], added: [], changed: false };
    }
  }

  private extractRequestedRoomCode(message: string): string | null {
    const raw = String(message || "").trim();
    if (!raw) return null;
    const fold = this.normalizeForAi(raw);
    const wordNumMap: Record<string, number> = {
      mot: 1, nhat: 1, hai: 2, nhi: 2, ba: 3, bon: 4, tu: 4
    };

    // 0. Spoken ordinal selection ("lựa chọn 1 / 2 / 3", "phương án 2", "cái số 2", "cái thứ hai", "phòng số 2", "cái đầu tiên")
    if (/\b(?:cai|phong|phuong\s+an)\s+dau\s+tien\b/.test(fold)) {
      return "__ORD_0__";
    }
    const altChoiceM = fold.match(/\b(?:lua\s+chon|phong\s+khac)\s*(?:so\s+|thu\s+)?([1-4]|mot|nhat|hai|nhi|ba|bon|tu)\b/);
    if (altChoiceM) {
      const n = Number(altChoiceM[1]) || wordNumMap[altChoiceM[1]] || 0;
      if (n >= 1 && n <= 4) return `__ORD_${n}__`;
    }
    const optChoiceM = fold.match(
      /\b(?:phuong\s+an\s*(?:so\s+|thu\s+)?|(?:(?:chon|lay|doi\s+sang|xem|dat)\s+)?(?:cai|phong)\s+(?:so\s+|thu\s+)|(?:chon|lay|doi\s+sang)\s+(?:cai|so)\s+)([1-4]|mot|nhat|hai|nhi|ba|bon|tu)\b/
    );
    if (optChoiceM) {
      const n = Number(optChoiceM[1]) || wordNumMap[optChoiceM[1]] || 0;
      if (n >= 1 && n <= 4) return `__ORD_${Math.max(0, n - 1)}__`;
    }

    // 1. Alphanumeric hotel room code like BHCM-R402, BVT-V106, BDN-102, R402, V201 (excluding GD-xxxx booking codes)
    const alphaCodeM = raw.match(/\b([A-Za-z]{2,6}-[A-Za-z0-9]{2,8}|[RVPH]\d{3,4})\b/);
    if (alphaCodeM && !/^gd-/i.test(alphaCodeM[1])) {
      return alphaCodeM[1].toUpperCase();
    }

    // 2. Spoken or STT-garbled room tier/prefix + 3-4 digits (e.g. "ý ship 2.20" -> 220, "ý vì là bơ với 106" -> 106 -> BVT-V106)
    const cueMatch = fold.match(
      /(?:^|\b)(?:phong|so\s+phong|ma\s+phong|suite|ship|sip|suyt|xit|suyet|sup|deluxe|di\s+lac|do\s+lac|superior|standard|family|villa|vi\s+la|penthouse|bo\s+voi|be\s+ve\s+te|bvt|bdn|bhcm|bhn|(?:y|lay|chon|doi\s+sang|doi\s+qua|chuyen\s+sang)(?:[\s,]+(?:minh\s+la|la|phong|suite|ship|sip|suyt|xit|deluxe|villa|vi\s+la|bo\s+voi))*)\s+(?:[rvph]\s*)?(\d{1,2}[.\s]\d{2}|\d{3,4})(?!\s*(?:k\b|nghin|ngan|tr\b|trieu|cu\b|dong|vnd|d\b|nguoi|khach|pax|dem|ngay|thang|nam|sao|gio|phut|%|m2\b|met\b)|\.\d{3}\b|\/\d)/
    );
    if (cueMatch?.[1]) {
      return cueMatch[1].replace(/[.\s]/g, "");
    }
    return null;
  }

  private matchRoomByRequestedCode(rooms: ScoredRoom[], requestedCode: string): ScoredRoom | null {
    const target = String(requestedCode || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!target || !rooms.length) return null;

    const exact = rooms.find(
      (r) => String(r.soPhong || "").toLowerCase().replace(/[^a-z0-9]/g, "") === target
    );
    if (exact) return exact;

    if (target.length >= 3) {
      const fuzzy = rooms.find((r) => {
        const cleanCode = String(r.soPhong || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        if (!cleanCode) return false;
        if (cleanCode.endsWith(target)) return true;
        // Vietnamese STT elision of repeated digits ("hai hai hai mươi" -> "2.20" -> "220" matching "2220")
        const collapsedRoom = cleanCode.replace(/(\d)\1+/g, "$1");
        const collapsedTarget = target.replace(/(\d)\1+/g, "$1");
        return collapsedRoom === collapsedTarget && cleanCode.slice(-2) === target.slice(-2);
      });
      if (fuzzy) return fuzzy;
    }
    return null;
  }

  private normalizeForAi(value: string) {
    return value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase();
  }

  private async logApiRequest(endpoint: string, method: string, matk: number | null, statusCode: number) {
    try {
      await query(
        `
          INSERT INTO api_request_log (endpoint, method, matk, thietbi, requestat, statuscode)
          VALUES ($1, $2, $3, 'Web', NOW(), $4)
        `,
        [endpoint, method, matk, statusCode]
      );
    } catch {
      // swallow logging failures so the booking assistant flow does not break
    }
  }
}
