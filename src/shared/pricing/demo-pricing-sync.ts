import { logger } from "../../config/logger";
import { query } from "../../config/database";
import { ensureRichAiDemoInventory } from "./demo-ai-inventory-seed";
import { syncDemoRoomAndHotelContent } from "./demo-content-polish";

/**
 * Ensures room, service, tour, and active fixed-discount prices stay within the
 * 1.000 – 30.000 VND demo range so real VietQR / SePay bank transfers work cheaply
 * on both Local and Render Cloud without overwriting manual edits inside [1k, 30k].
 */
export async function syncDemoMicroPricing() {
  try {
    const roomStats = await query<{ min_gia: string | null; max_gia: string | null; out_of_range: number }>(`
      SELECT
        MIN(gia)::text AS min_gia,
        MAX(gia)::text AS max_gia,
        COUNT(*) FILTER (WHERE gia < 1000 OR gia > 30000)::int AS out_of_range
      FROM phong
    `);

    const minGia = Number(roomStats.rows[0]?.min_gia ?? 0);
    const outOfRange = Number(roomStats.rows[0]?.out_of_range ?? 0);

    if (outOfRange > 0 || minGia >= 10000) {
      await query(`
        UPDATE phong
        SET gia = CASE
          WHEN LOWER(COALESCE(loaiphong, '')) LIKE '%standard%' THEN 2000 + ((maphong % 3) * 2000)
          WHEN LOWER(COALESCE(loaiphong, '')) LIKE '%homestay%' THEN 6000 + ((maphong % 3) * 2000)
          WHEN LOWER(COALESCE(loaiphong, '')) LIKE '%studio%' THEN 8000 + ((maphong % 3) * 2000)
          WHEN LOWER(COALESCE(loaiphong, '')) LIKE '%superior%' THEN 10000 + ((maphong % 4) * 2000)
          WHEN LOWER(COALESCE(loaiphong, '')) LIKE '%deluxe%' THEN 16000 + ((maphong % 3) * 2000)
          WHEN LOWER(COALESCE(loaiphong, '')) LIKE '%family%' THEN 20000 + ((maphong % 3) * 2000)
          WHEN LOWER(COALESCE(loaiphong, '')) LIKE '%suite%' THEN 24000 + ((maphong % 3) * 2000)
          WHEN LOWER(COALESCE(loaiphong, '')) LIKE '%vip%' THEN 26000 + ((maphong % 2) * 2000)
          WHEN LOWER(COALESCE(loaiphong, '')) LIKE '%villa%' THEN 28000 + ((maphong % 2) * 1000)
          WHEN LOWER(COALESCE(loaiphong, '')) LIKE '%penthouse%' THEN 30000
          ELSE 8000 + ((maphong % 10) * 2000)
        END
      `);
      logger.info("Synced phong.gia into 2.000 - 30.000 VND demo range.");
    }

    await query(`
      INSERT INTO dichvu (tendichvu, giadichvu, mota, trangthai)
      SELECT v.tendichvu, v.giadichvu, v.mota, 'HoatDong'
      FROM (VALUES
        ('Buffet ăn sáng nhà hàng', 12000, 'Buffet sáng đa dạng món Việt và Á – Âu phục vụ tại nhà hàng.'),
        ('Phục vụ ăn uống tại phòng', 18000, 'Thực đơn món nóng, điểm tâm và đồ uống phục vụ tận phòng lưu trú.'),
        ('Set hải sản & BBQ tối', 26000, 'Bữa tối hải sản tươi và đồ nướng BBQ cho cặp đôi hoặc gia đình.'),
        ('Thuê xe đạp dạo biển', 8000, 'Xe đạp dạo cung đường ven biển và quanh khuôn viên khách sạn.'),
        ('Giường phụ (Extra Bed)', 16000, 'Kê thêm giường phụ tiêu chuẩn kèm bộ chăn gối trong phòng.'),
        ('Nhận phòng sớm / Trả phòng muộn', 14000, 'Hỗ trợ linh hoạt giờ check-in sớm hoặc check-out trễ theo lịch trống.')
      ) AS v(tendichvu, giadichvu, mota)
      WHERE NOT EXISTS (
        SELECT 1 FROM dichvu dv WHERE LOWER(TRIM(dv.tendichvu)) = LOWER(TRIM(v.tendichvu))
      )
    `).catch(() => undefined);

    await query(`
      UPDATE dichvu
      SET tendichvu = 'Thay chăn ga mới'
      WHERE LOWER(TRIM(tendichvu)) = 'thay chăn'
    `).catch(() => undefined);

    await query(`
      UPDATE dichvu
      SET giadichvu = 2000 + ((madichvu % 8) * 2000)
      WHERE giadichvu > 30000 OR giadichvu < 1000
    `);

    await query(`
      UPDATE goidulich
      SET
        gia = 12000 + ((magoi % 10) * 2000),
        giatreem = 6000 + ((magoi % 6) * 2000)
      WHERE gia > 30000 OR gia < 1000
    `).catch(() => undefined);

    await query(`
      UPDATE khuyenmai
      SET
        mucuudai = LEAST(8000, GREATEST(2000, ROUND(mucuudai / 50000) * 1000)),
        doituong = '{"version":1,"audience":"TatCa","channel":"All","minNights":0,"minAmount":10000,"usageLimit":500,"blackoutDates":[],"stackPolicy":"NoStack","campaignGoal":"Ưu đãi tiền mặt phù hợp mức giá demo 1k-30k."}'
      WHERE trangthai = 'DangApDung'
        AND UPPER(COALESCE(loaiuudai, '')) = 'FIXED'
        AND mucuudai > 30000
    `).catch(() => undefined);

    await ensureRichAiDemoInventory();
    await syncDemoRoomAndHotelContent();
  } catch (error) {
    logger.warn({ err: error }, "Skipped demo micro-pricing sync.");
  }
}
