export type PolicyFaqResult = {
  topic:
    | "pets"
    | "smoking"
    | "vat_invoice"
    | "children_extrabed"
    | "late_checkin"
    | "parking"
    | "book_for_others"
    | "hold_security";
  mappedIntent: "checkin" | "checkout" | "payment" | "refund" | "service" | "account";
  title: string;
  body: string;
  bullets: string[];
  followUpPrompts: string[];
};

function normPolicyText(raw: string): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9\s/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Matches specific hotel operational & policy questions (even if the sentence mentions the word "phòng")
 * while never intercepting explicit room-search commands like "Tìm phòng có bãi đậu xe ở Đà Nẵng".
 */
export function matchHotelPolicyFaq(message: string): PolicyFaqResult | null {
  const text = normPolicyText(message);
  if (!text) return null;

  // Never intercept explicit room-search commands ("tìm phòng...", "gợi ý khách sạn...", "cần đặt resort...")
  if (
    /\b(tim phong|tim khach san|tim resort|tim homestay|tim villa|tim cho|goi y phong|can thue phong|dat giup.*phong)\b/.test(
      text
    ) &&
    !/\?$/.test(message.trim()) &&
    !/\b(duoc khong|co mat|co tinh|co phu thu|dien ten ai)\b/.test(text)
  ) {
    return null;
  }

  // 1. Pets / Animals ("chó mèo", "thú cưng", "mang pet")
  if (/\b(thu cung|cho meo|mang cho|mang meo|nuoi cho|nuoi meo|mang pet|cun cung|boss)\b/.test(text)) {
    return {
      topic: "pets",
      mappedIntent: "service",
      title: "Quy định mang theo thú cưng (chó, mèo) tại cơ sở lưu trú",
      body: "Để đảm bảo vệ sinh dị ứng và sự yên tĩnh chung, đa số hạng phòng khách sạn tiêu chuẩn hiện không nhận thú cưng trong phòng ngủ. Tuy nhiên, một số căn Villa nguyên căn hoặc Homestay sân vườn có hỗ trợ khi khách báo trước.",
      bullets: [
        "Nếu đi cùng thú cưng, nên ưu tiên lọc loại hình Homestay hoặc Villa riêng biệt.",
        "Gửi câu hỏi trước cho bộ phận CSKH kèm giống loài và cân nặng để cơ sở xác nhận bằng văn bản.",
        "Trường hợp cơ sở đồng ý, khách cần mang lồng/túi vận chuyển và cam kết giữ vệ sinh khuôn viên."
      ],
      followUpPrompts: ["Tìm homestay sân vườn cho gia đình", "Tìm villa nguyên căn ở Đà Lạt"]
    };
  }

  // 2. Smoking / Vape ("hút thuốc", "thuốc lá", "vape")
  if (/\b(hut thuoc|thuoc la|vape|thuoc la dien tu|phong khong khói thuoc|khong hut thuoc)\b/.test(text)) {
    return {
      topic: "smoking",
      mappedIntent: "checkin",
      title: "Quy định không hút thuốc trong phòng nghỉ",
      body: "Toàn bộ không gian kín bên trong phòng ngủ và hành lang khách sạn áp dụng quy định không hút thuốc (bao gồm thuốc lá điện tử) nhằm đảm bảo an toàn phòng cháy và chất lượng không khí.",
      bullets: [
        "Quý khách có nhu cầu có thể sử dụng khu vực hút thuốc quy định ngoài trời của cơ sở.",
        "Một số hạng phòng có ban công thoáng ngoài trời sẽ ghi rõ quy định riêng tại quầy Lễ tân.",
        "Việc hút thuốc trong phòng máy lạnh kín có thể phát sinh phí khử mùi và vệ sinh chuyên sâu khi Check-out."
      ],
      followUpPrompts: ["Tìm phòng có ban công thoáng mát", "Giờ nhận và trả phòng tiêu chuẩn"]
    };
  }

  // 3. Red Invoice / VAT / Company Tax Receipt ("hóa đơn đỏ", "VAT", "xuất hóa đơn công ty", "mã số thuế")
  if (/\b(hoa don do|vat\b|xuat hoa don|hoa don cong ty|hoa don tai chinh|ma so thue|mst\b|thanh toan cong tac)\b/.test(text)) {
    return {
      topic: "vat_invoice",
      mappedIntent: "payment",
      title: "Hỗ trợ xuất phiếu xác nhận và hóa đơn VAT cho khách công tác",
      body: "Hệ thống cấp ngay Phiếu xác nhận & Hóa đơn điện tử chi tiết ngay sau khi đặt cọc thành công, đồng thời hỗ trợ thông tin xuất hóa đơn VAT theo quy định kế toán của cơ sở lưu trú.",
      bullets: [
        "Chuẩn bị sẵn Tên đơn vị, Mã số thuế, Địa chỉ đăng ký kinh doanh và Email kế toán nhận hóa đơn.",
        "Cung cấp thông tin xuất hóa đơn ngay tại quầy Lễ tân trước khi hoàn tất Check-out.",
        "Mọi khoản tiền phòng, đặt cọc SePay/VietQR và dịch vụ bổ sung đều được đối soát minh bạch trên chứng từ."
      ],
      followUpPrompts: ["Tìm phòng công tác một mình ở TP.HCM", "Chính sách đặt cọc VietQR hoạt động thế nào?"]
    };
  }

  // 4. Late-Night Arrival / Early Check-in / Late Check-out ("11 giờ đêm", "đến khuya", "nhận phòng muộn")
  if (
    /\b(den khuya|nhan phong khuya|nhan phong muon|check in muon|xuong san bay.*dem|10 gio dem|11 gio dem|12 gio dem|1 gio sang|2 gio sang|qua gio nhan phong|le tan 24)\b/.test(
      text
    )
  ) {
    return {
      topic: "late_checkin",
      mappedIntent: "checkin",
      title: "Nhận phòng ban đêm / đến khuya vẫn được giữ phòng đảm bảo",
      body: "Khi đơn đặt phòng của bạn đã hoàn tất đặt cọc 50% qua VietQR, phòng được khóa giữ chắc chắn cho bạn xuyên suốt đêm đầu tiên kể cả khi chuyến bay hạ cánh muộn lúc 23:00 hay sau nửa đêm.",
      bullets: [
        "Quầy Lễ tân trực 24/7 để đối chiếu CCCD/Hộ chiếu và giao chìa khóa bất kể giờ đến khuya.",
        "Bạn nên ghi chú giờ dự kiến đến hoặc báo qua Zalo/CSKH để lễ tân chuẩn bị sẵn phòng mát.",
        "Lưu ý: Nếu cần nhận phòng sớm vào sáng sớm hôm đó (trước 14:00), bạn nên đặt thêm dịch vụ Nhận phòng sớm hoặc đặt từ đêm trước."
      ],
      followUpPrompts: ["Thêm dịch vụ xe đưa đón sân bay", "Tìm phòng gần sân bay Đà Nẵng"]
    };
  }

  // 5. Children Surcharge & Extra Bed ("trẻ em có phụ thu không", "ngủ chung bố mẹ", "kê thêm giường")
  if (
    /\b(phu thu tre em|tre em.*tinh tien|tre em.*mien phi|ngu chung.*bo me|phu thu them nguoi|o ghep them|ke them giuong|noi em be)\b/.test(
      text
    )
  ) {
    return {
      topic: "children_extrabed",
      mappedIntent: "service",
      title: "Chính sách trẻ em, số người tối đa và dịch vụ Giường phụ",
      body: "Mỗi hạng phòng đều niêm yết rõ sức chứa tiêu chuẩn để đảm bảo sự thoải mái. Trẻ nhỏ ngủ chung giường sẵn có với bố mẹ thường được miễn phí hoặc ưu đãi tùy độ tuổi; nếu vượt sức chứa giường, bạn nên chọn phòng Family hoặc kê thêm Giường phụ.",
      bullets: [
        "Bạn có thể chọn trực tiếp dịch vụ 'Giường phụ (Extra bed)' ngay tại Bước 3 khi điền đơn đặt phòng.",
        "Khi đi gia đình có trẻ em (VD: '2 vợ chồng và 1 bé'), hãy nói rõ tổng số người để AI lọc đúng phòng đủ rộng.",
        "Mọi khoản phụ thu (nếu phát sinh thêm khách tại quầy) đều được thông báo minh bạch trước khi Check-in."
      ],
      followUpPrompts: ["Tìm phòng gia đình cho 2 vợ chồng và 2 bé", "Có những dịch vụ bổ sung nào?"]
    };
  }

  // 6. Booking on Behalf of Parents / Friends ("đặt hộ bố mẹ", "người đặt khác người ở")
  if (/\b(dat ho|dat gium|dat dum|nguoi dat khac nguoi o|dat phong cho bo me.*ten ai|dien ten ai)\b/.test(text)) {
    return {
      topic: "book_for_others",
      mappedIntent: "checkin",
      title: "Hướng dẫn đặt phòng hộ người thân, bố mẹ hoặc đồng nghiệp",
      body: "Bạn hoàn toàn có thể đặt và thanh toán đặt cọc hộ người khác trên hệ thống Bento Booking một cách hợp lệ.",
      bullets: [
        "Tại Bước 3 (Thông tin người nhận phòng), hãy điền Họ tên, Số điện thoại và số CCCD của NGƯỜI TRỰC TIẾP ĐẾN Ở để lễ tân đối chiếu giấy tờ lúc Check-in.",
        "Ở ô Email nhận phiếu xác nhận, bạn có thể điền Email của chính bạn để nhận hóa đơn và chuyển tiếp mã đơn (GD-...) cho người thân.",
        "Người đến nhận phòng chỉ cần mang đúng CCCD gốc khớp thông tin trên phiếu xác nhận."
      ],
      followUpPrompts: ["Tìm phòng yên tĩnh cho bố mẹ ở Đà Lạt", "Mở trang tìm phòng"]
    };
  }

  // 7. Car / Motorbike Parking ("đậu xe ô tô", "bãi đỗ xe", "gửi xe hơi")
  if (/\b(dau xe|do xe|bai xe|gui xe o to|gui xe hoi|cho dau o to|xe 7 cho|xe 16 cho)\b/.test(text)) {
    return {
      topic: "parking",
      mappedIntent: "service",
      title: "Thông tin bãi đỗ xe ô tô và xe máy tại cơ sở lưu trú",
      body: "Các khách sạn và khu nghỉ dưỡng đối tác trên Bento Booking đều bố trí khu vực đỗ xe máy và bãi đậu ô tô an ninh có bảo vệ trực cho khách lưu trú qua đêm.",
      bullets: [
        "Các khu Resort và khách sạn trục đường lớn hỗ trợ tốt xe gia đình 4–7 chỗ và xe đoàn 16 chỗ.",
        "Với một số Homestay trong phố cổ hoặc hẻm nhỏ, cơ sở sẽ hướng dẫn bãi gửi ô tô liên kết cách vài phút đi bộ.",
        "Nếu tự lái ô tô hoặc đi xe đoàn lớn, bạn có thể ghi chú trước để lễ tân giữ vị trí đỗ xe thuận tiện nhất."
      ],
      followUpPrompts: ["Tìm resort có khuôn viên rộng ở Vũng Tàu", "Tìm khách sạn trung tâm Đà Nẵng"]
    };
  }

  // 8. QR Hold Expiry & Transfer Mistakes ("hết hạn 10 phút", "chuyển khoản nhầm", "chuyển thiếu")
  if (
    /\b(het han.*qr|het 10 phut|giu phong bao lau|giu cho bao lau|chuyen khoan nham|chuyen nham|chuyen thieu|sai noi dung chuyen khoan|co mat tien khong)\b/.test(
      text
    )
  ) {
    return {
      topic: "hold_security",
      mappedIntent: "payment",
      title: "Cơ chế giữ phòng 10 phút & xử lý sự cố chuyển khoản đặt cọc",
      body: "Ngay khi bạn bấm Lấy mã QR, hệ thống khóa giữ phòng độc quyền cho bạn trong 10 phút để tránh trùng lặp (double-booking). Giao dịch đúng nội dung sẽ được SePay tự động xác nhận chỉ sau vài giây.",
      bullets: [
        "Nếu hết 10 phút mà bạn chưa kịp chuyển khoản: phiên giữ chỗ tự giải phóng an toàn, bạn chỉ cần bấm 'Tạo lại mã QR' để cấp mã mới.",
        "Nếu lỡ chuyển khoản sai nội dung hoặc lệch số tiền: tuyệt đối không mất tiền — bộ phận Kế toán & CSKH sẽ đối chiếu sao kê ngân hàng để xác nhận thủ công hoặc hoàn trả cho bạn.",
        "Luôn ưu tiên quét trực tiếp mã VietQR để ứng dụng ngân hàng tự điền chính xác cả số tiền lẫn mã nội dung."
      ],
      followUpPrompts: ["Chính sách hủy phòng và hoàn cọc thế nào?", "Mở trang tìm phòng"]
    };
  }

  return null;
}

const REGIONAL_SEASON_NOTES: Array<{ pattern: RegExp; name: string; seasonNotes: string[] }> = [
  {
    pattern: /\b(da nang|my khe|ba na|son tra)\b/,
    name: "Đà Nẵng",
    seasonNotes: [
      "Mùa khô nắng đẹp lý tưởng cho tắm biển Mỹ Khê kéo dài từ tháng 2 đến tháng 8.",
      "Từ tháng 9 đến tháng 12 thường có mưa rào và gió mùa; nên mang theo ô/áo mưa gọn và ưu tiên kết hợp tham quan trong nhà, ẩm thực hoặc nghỉ dưỡng resort."
    ]
  },
  {
    pattern: /\b(nha trang|khanh hoa|cam ranh)\b/,
    name: "Nha Trang",
    seasonNotes: [
      "Nha Trang có khí hậu ôn hòa, mùa nắng biển trong xanh kéo dài từ tháng 1 đến tháng 9.",
      "Tháng 10 đến đầu tháng 12 là mùa mưa ngắn; nên kiểm tra lịch tàu ra đảo trước khi đặt tour cano."
    ]
  },
  {
    pattern: /\b(phu quoc|kien giang|ha tien)\b/,
    name: "Phú Quốc",
    seasonNotes: [
      "Tháng 11 đến tháng 4 năm sau là mùa đẹp nhất tại Phú Quốc: trời nắng ấm, biển êm và hoàng hôn rất trong.",
      "Tháng 5 đến tháng 10 có mưa nhiệt đới theo cơn nhưng giá phòng và resort thường có nhiều ưu đãi tốt."
    ]
  },
  {
    pattern: /\b(da lat|lam dong)\b/,
    name: "Đà Lạt",
    seasonNotes: [
      "Tháng 11 đến tháng 4 là mùa khô se lạnh (14–22°C), mùa hoa dã quỳ, mai anh đào và săn mây đẹp nhất.",
      "Tháng 5 đến tháng 10 thường có mưa chiều; nên đi tham quan buổi sáng và mang áo khoác ấm nhẹ."
    ]
  },
  {
    pattern: /\b(vung tau|ho tram|ba ria|con dao)\b/,
    name: "Vũng Tàu",
    seasonNotes: [
      "Vũng Tàu nắng ấm quanh năm, thuận tiện đi nghỉ biển ngắn ngày từ TP.HCM; mùa khô đẹp nhất từ tháng 11 đến tháng 4.",
      "Tháng 5 đến tháng 10 có thể có mưa rào buổi chiều nhưng buổi sáng vẫn tắm biển và dạo phố rất mát."
    ]
  },
  {
    pattern: /\b(sa pa|sapa|lao cai|moc chau)\b/,
    name: "Sa Pa – Tây Bắc",
    seasonNotes: [
      "Tháng 9–10 nổi bật mùa lúa chín vàng; tháng 11–2 trời rét sâu có sương mù và cơ hội săn băng tuyết trên Fansipan.",
      "Tháng 3–5 thời tiết mát mẻ, mùa hoa rừng nở rộ; cần chuẩn bị giày bám tốt và áo giữ nhiệt."
    ]
  },
  {
    pattern: /\b(ha noi|ha long|quang ninh|ninh binh|hai phong|cat ba)\b/,
    name: "Miền Bắc (Hà Nội · Hạ Long · Ninh Bình)",
    seasonNotes: [
      "Mùa thu (tháng 9–11) và mùa xuân (tháng 3–4) có tiết trời mát dịu, rất đẹp để dạo phố cổ hoặc đi du thuyền vịnh.",
      "Tháng 12–2 trời lạnh (12–18°C), nên mang áo ấm; tháng 6–8 nắng nóng nhưng sôi động cho du lịch biển đảo."
    ]
  },
  {
    pattern: /\b(can tho|an giang|mien tay|cai rang|sai gon|ho chi minh)\b/,
    name: "TP.HCM & Miền Tây Nam Bộ",
    seasonNotes: [
      "Mùa khô từ tháng 12 đến tháng 4 nắng đẹp, rất thuận lợi đi chợ nổi buổi sáng sớm, miệt vườn và lễ hội.",
      "Tháng 9–11 là mùa nước nổi miền Tây mang nét văn hóa đặc trưng; chỉ cần mang thêm dù gấp gọn phòng mưa chiều."
    ]
  }
];

export function getRegionalSeasonGuide(message: string, fallbackPlace = ""): { place: string; notes: string[] } | null {
  const combined = normPolicyText(`${message} ${fallbackPlace}`);
  const hit = REGIONAL_SEASON_NOTES.find((item) => item.pattern.test(combined));
  if (!hit) return null;
  const hasVietnameseAccent = /[^\x00-\x7F]/.test(fallbackPlace);
  return { place: hasVietnameseAccent ? fallbackPlace : hit.name, notes: hit.seasonNotes };
}
