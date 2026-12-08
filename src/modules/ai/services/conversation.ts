import type { SearchBookingInput } from "../../booking/services/booking.service";
import { matchBookingRegion } from "../../../shared/location/booking-regions";

export interface ConversationReply {
  kind: "greeting" | "thanks" | "farewell" | "identity" | "help" | "acknowledgement" | "clarification" | "inspiration" | "pause" | "reset";
  text: string;
  suggestions: string[];
  resetContext?: boolean;
}

function normalize(message: string) {
  return message.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d")
    .toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function hasGreetingPrefix(message: string) {
  return /^(hi+|hello+|hey|xin chao|chao ban|chao bento|chao)\b/.test(normalize(message));
}

export function conversationalReply(message: string, filters: Partial<SearchBookingInput> = {}): ConversationReply | null {
  const text = normalize(message);
  const area = filters.dia_diem || filters.hotel_city || "";
  const hasContext = Boolean(area || filters.user_lat || filters.so_khach || filters.ngay_nhan || filters.gia_den);
  const suggestions = ["Tìm khách sạn gần đây", "Gợi ý điểm đến"];
  const nextQuestion = !area && !(filters.user_lat && filters.user_lng)
    ? "Bạn muốn nghỉ ở khu vực nào?"
    : !filters.ngay_nhan || !filters.ngay_tra
      ? "Bạn dự định nhận và trả phòng ngày nào?"
      : !filters.so_khach ? "Chuyến này bạn đi mấy người?"
        : !filters.gia_den && !filters.gia_goi_y ? "Bạn muốn dành khoảng bao nhiêu cho một đêm?"
          : "Bạn muốn xem thêm lựa chọn hay điều chỉnh điều gì?";

  const greetPrefix = String.raw`(?:(?:hi+|hello+|hey|xin chao|chao|alo+)(?:\s+(?:ban|tro ly|tro ly dat phong|oi|a))*\s+)?`;

  // Match whole conversational turns so greetings never swallow booking instructions.
  if (/^(hi+|hello+|hey|xin chao|chao)( (ban|bento|tro ly|tro ly dat phong|oi|nhe|nha|a|there))*$/.test(text)
    || /^(alo+(?:\s+alo+)*|bento oi|tro ly oi|tro ly dat phong oi|ban oi|co ai (o day )?khong|ban co do khong)$/.test(text)) {
    return { kind: "greeting", text: hasContext
      ? "Chào bạn, mình đây! Bạn muốn tiếp tục tìm phòng hay cần mình giúp việc gì khác?"
      : "Chào bạn! Mình là Trợ lý đặt phòng của bạn. Hôm nay mình có thể giúp gì cho bạn?", suggestions: hasContext ? [] : suggestions };
  }
  if (/^(?:alo+\s+)?(?:ban\s+|em\s+|tro\s+ly\s+)?(?:co\s+)?(?:nghe\s+(?:ro|thay|duoc|toi\s+noi|minh\s+noi)|hieu\s+(?:tieng\s+viet|toi\s+noi|minh\s+noi))(?:\s+(?:gi|ro|duoc))?\s*(?:khong|ko|chua)?$/.test(text)
    || /^(?:test\s+mic|thu\s+mic|alo\s*1\s*2\s*3)$/.test(text)) {
    return { kind: "greeting", text: hasContext
      ? "Mình là Trợ lý đặt phòng, đang nghe rất rõ! Bạn muốn mình giúp tiếp tục chọn phòng đang xem hay đổi tiêu chí nào?"
      : "Mình là Trợ lý đặt phòng, đang nghe bạn rất rõ! Hôm nay mình có thể giúp bạn tìm phòng ở đâu?", suggestions: hasContext ? [] : suggestions };
  }
  if (/^(cam on|thanks|thank you|thank u|thankyou|tks|thank|cam on nhieu)( (ban|bento|tro ly|nhe|nha|nhieu|rat nhieu|a|lam))*$/.test(text)) {
    return { kind: "thanks", text: "Không có gì đâu! Cần mình giúp thêm điều gì, bạn cứ nhắn nhé.", suggestions: [] };
  }
  if (/^(tam biet|bye+|goodbye|hen gap lai|bai bai)( (ban|bento|tro ly|nhe|nha|a))*$/.test(text)) {
    return { kind: "farewell", text: "Hẹn gặp lại bạn nhé! Chúc bạn có một chuyến đi thật vui.", suggestions: [] };
  }
  if (new RegExp(`^${greetPrefix}(ban la ai|ban ten (la )?gi|ten ban la gi|ten gi|ai day|who are you|ban la (ai|bot|nguoi that|tro ly gi) (a|ha|khong)|ban co phai (la )?(ai|bot|nguoi that) khong)(?:\\s+(?:vay|the|nhi|a|ha))?$`).test(text)) {
    return { kind: "identity", text: "Mình là Trợ lý đặt phòng hỗ trợ tư vấn du lịch và chọn phòng. Mình có thể giúp bạn tìm phòng, so sánh lựa chọn và giải đáp về đặt phòng. Bạn đang cần gì nè?", suggestions };
  }
  if (new RegExp(`^${greetPrefix}(ban (co the )?(giup (duoc )?gi|lam (duoc )?(nhung )?gi|ho tro gi)|giup (toi|minh)( voi)?|help( me)?|toi can (duoc )?(giup do|ho tro|tu van)|tu van( (giup|cho) (toi|minh))?( (di|nhe|voi))?|goi y( (giup|cho) (toi|minh))?( (di|nhe|voi))?|cho (toi|minh) hoi( chut)?|hoi chut)(?:\\s+(?:vay|the|nhi|nhe|a|di))?$`).test(text)) {
    return { kind: "help", text: "Mình đây! Bạn muốn tìm phòng ở tỉnh/thành nào, đi mấy người, hay cần gợi ý chỗ đi chơi?", suggestions };
  }
  if (new RegExp(`^${greetPrefix}(ban (co )?khoe (khong|ko)|khoe khong|how are you)(?:\\s+(?:ban|a|nhi))?$`).test(text)) {
    return { kind: "greeting", text: "Cảm ơn bạn đã hỏi thăm! Mình sẵn sàng giúp bạn đây. Hôm nay bạn đang tính đi đâu chơi?", suggestions: [] };
  }
  if (/^((toi|minh|em) )?(chua biet( di dau| chon gi| o dau)?|khong biet( di dau| o dau)?|phan van|chua co ke hoach|muon di choi|muon di du lich|di dau choi( bay gio| dep)?|co cho nao (dep|vui|hay)( khong| ko)?)$/.test(text)) {
    return { kind: "inspiration", text: "Chưa chọn điểm đến cũng không sao! Bạn thích đi biển nghỉ dưỡng (Đà Nẵng, Phú Quốc, Vũng Tàu) hay nơi mát mẻ yên tĩnh (Đà Lạt, Sa Pa)?", suggestions: ["Mình muốn đi biển", "Gợi ý nơi nghỉ yên tĩnh, mát mẻ"] };
  }
  if (/\b(yen tinh|mat me|nghi mat)\b/.test(text)
    && /\b(goi y|muon|tim|noi nghi|di dau)\b/.test(text)
    && !matchBookingRegion(message)
    && !/\b(o|tai|gan)\b/.test(text)
    && !/\b(phong|khach san|hotel|homestay|resort|villa|view|giuong)\b/.test(text)) {
    return { kind: "inspiration", text: "Bạn có thể cân nhắc Đà Lạt, Sa Pa hoặc Mộc Châu cho chuyến nghỉ mát. Bạn muốn khám phá điểm nào trước? Mình sẽ tìm phòng sau khi bạn chọn khu vực.", suggestions: ["Tìm phòng ở Đà Lạt", "Tìm phòng ở Sa Pa", "Tìm phòng ở Mộc Châu"] };
  }
  if (/^((minh|toi) )?(khong hieu|chua hieu|ban khong hieu|sai roi|khong dung|chua dung( y (toi|minh))?|khong phai( y (toi|minh))?)$/.test(text) || /^\?+$/.test(message.trim())) {
    return { kind: "clarification", text: hasContext
      ? "Có vẻ mình hiểu chưa đúng ý bạn rồi. Bạn muốn đổi điểm nào trong gợi ý vừa rồi?"
      : "Mình hỏi lại cho rõ nhé: bạn muốn tìm phòng hay cần tư vấn cho chuyến đi?", suggestions: hasContext ? ["Tìm phòng rẻ hơn", "Tìm phòng rộng hơn"] : suggestions };
  }
  if (/^(ok(ay)?|oke|oki|duoc|duoc roi|dong y|uh|um|u|ua|vang|da|tot|hay qua|tuyet|tuyet voi|ngon|ngon lam|chuan|chuan lam|dinh|dinh qua)( (nhe|nha|roi|a|ban))*$/.test(text)) {
    return { kind: "acknowledgement", text: `Được nhé! ${hasContext ? nextQuestion : "Bạn muốn mình giúp gì tiếp nè?"}`, suggestions: hasContext ? [] : suggestions };
  }
  if (/^(thoi|thoi nhe|khong can nua|de sau|tam dung|dung lai|thoi khoi|bo qua di)$/.test(text)) {
    return { kind: "pause", text: "Được nhé, mình dừng gợi ý ở đây. Khi nào cần, bạn cứ nhắn mình.", suggestions: [] };
  }
  if (/^(bat dau lai|tim chuyen khac|lam lai tu dau|xoa ngu canh|new search|tim lai|tim lai tu dau)$/.test(text)) {
    return { kind: "reset", text: "Mình cùng lên kế hoạch mới nhé. Bạn muốn đi đâu lần này?", suggestions, resetContext: true };
  }
  // Context refinement shortcut — để booking flow xử lý ("thêm 1 đêm", "thêm hai đêm", "đổi 3 đêm", "bớt một người"…)
  if (hasContext && /\b(them|doi sang|doi thanh|giam|bot|bo bot|thay doi)\b/.test(text)
    && /\b(\d+|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|muoi)\s*(dem|nguoi|khach|ngay)\b/.test(text)) {
    return null;
  }
  // Câu hỏi dạng "còn phòng không?" hoặc "phòng nào đẹp nhất?" → booking flow
  if (/\b(con phong|co phong|con cho|co cho)\b.*\b(khong|ko|k)\b/.test(text)
    || /\b(phong nao|cho nao|chon giup|tu van giup|goi y giup)\b/.test(text)) {
    return null;
  }
  return null;
}
