import { query } from "../../config/database";

type QueryRunner = {
  query: (sql: string, params?: unknown[]) => Promise<unknown>;
};

export interface ParsedPromotionMeta {
  audience: string;
  channel: string;
  minNights: number;
  minAmount: number;
  usageLimit: number;
  blackoutDates: string[];
  stackPolicy: string;
  campaignGoal: string;
}

export async function expireOutdatedPromotions(runner?: QueryRunner) {
  const db = runner ?? { query };
  await db.query(`
    UPDATE khuyenmai
    SET trangthai = 'HetHan'
    WHERE trangthai = 'DangApDung'
      AND ngayketthuc IS NOT NULL
      AND ngayketthuc < CURRENT_DATE
  `);
}

export function parsePromotionMeta(rawValue: string | null | undefined): ParsedPromotionMeta {
  const fallback = String(rawValue || "TatCa").trim() || "TatCa";
  try {
    const parsed = JSON.parse(fallback) as Record<string, unknown>;
    return {
      audience: String(parsed.audience || "TatCa").trim() || "TatCa",
      channel: String(parsed.channel || "All").trim() || "All",
      minNights: Math.max(0, Math.trunc(Number(parsed.minNights || 0))),
      minAmount: Math.max(0, Number(parsed.minAmount || 0)),
      usageLimit: Math.max(0, Math.trunc(Number(parsed.usageLimit || 0))),
      blackoutDates: Array.isArray(parsed.blackoutDates)
        ? parsed.blackoutDates.map((item) => String(item)).filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(item)).slice(0, 60)
        : [],
      stackPolicy: String(parsed.stackPolicy || "NoStack").trim() || "NoStack",
      campaignGoal: String(parsed.campaignGoal || "").trim()
    };
  } catch (_error) {
    return {
      audience: fallback,
      channel: "All",
      minNights: 0,
      minAmount: 0,
      usageLimit: 0,
      blackoutDates: [],
      stackPolicy: "NoStack",
      campaignGoal: ""
    };
  }
}

export function formatPromotionAudienceLabel(audience: string): string {
  const key = String(audience || "").trim().toLowerCase();
  if (!key || key === "tatca" || key === "tất cả" || key === "all") return "Tất cả khách hàng";
  if (key === "thanhvien" || key === "vip" || key === "member") return "Khách hàng thành viên";
  if (key === "khachmoi" || key === "new") return "Khách đặt lần đầu";
  return audience;
}
