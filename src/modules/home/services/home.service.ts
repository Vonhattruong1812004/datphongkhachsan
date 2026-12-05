import { query } from "../../../config/database";
import { resolveRoomImage } from "../../../shared/media/room-images";
import { expireOutdatedPromotions, formatPromotionAudienceLabel, parsePromotionMeta } from "../../../shared/promotions/promotion-maintenance";
import { formatDate, formatMoney } from "../../../shared/utils/format";
import { NewsService, type DestinationNewsArticle } from "../../news/services/news.service";
import { TourService, type TourPackage } from "../../tours/services/tour.service";

export interface PublicPromotionItem {
  id: number;
  maGiamGia: string | null;
  tenChuongTrinh: string;
  ngayBatDau: string | null;
  ngayKetThuc: string | null;
  mucUuDai: number;
  loaiUuDai: string;
  trangThai: string;
  discountLabel: string;
  typeLabel: string;
  dateRangeLabel: string;
  audienceLabel: string;
  conditionLabels: string[];
  campaignGoal: string;
  isUpcoming: boolean;
}

export interface FeaturedRoom {
  id: number;
  soPhong: string;
  loaiPhong: string;
  gia: number;
  viewPhong: string | null;
  loaiGiuong: string | null;
  soKhachToiDa: number;
  khachSan: string;
  loaiLuuTruTen: string | null;
  tinhThanh: string;
  hinhAnh: string | null;
  imageUrl: string;
}

export interface HomeHotel {
  id: number;
  tenKhachSan: string;
  tinhThanh: string;
}

export interface HomePageData {
  rooms: FeaturedRoom[];
  heroRoom: FeaturedRoom | null;
  hotelCities: string[];
  hotels: HomeHotel[];
  bedTypes: string[];
  roomTypes: string[];
  viewTypes: string[];
  accommodationTypes: Array<{ code: string; name: string }>;
  news: DestinationNewsArticle[];
  tours: TourPackage[];
  promotions: PublicPromotionItem[];
}

export class HomeService {
  private readonly newsService = new NewsService();
  private readonly tourService = new TourService();

  async getFeaturedRooms(limit = 6): Promise<FeaturedRoom[]> {
    const result = await query<FeaturedRoom>(
      `
        WITH ranked_rooms AS (
          SELECT
            p.maphong AS id,
            p.sophong AS "soPhong",
            p.loaiphong AS "loaiPhong",
            p.gia,
            p.viewphong AS "viewPhong",
            p.loaigiuong AS "loaiGiuong",
            p.sokhachtoida AS "soKhachToiDa",
            ks.tenkhachsan AS "khachSan",
            lt.tenloai AS "loaiLuuTruTen",
            ks.tinhthanh AS "tinhThanh",
            p.hinhanh AS "hinhAnh",
            p.douutienhienthi,
            ROW_NUMBER() OVER (
              PARTITION BY ks.tinhthanh
              ORDER BY
                CASE WHEN ks.tenkhachsan ILIKE '%demo%' THEN 1 ELSE 0 END ASC,
                CASE WHEN p.gia >= 300000 THEN 0 ELSE 1 END ASC,
                p.douutienhienthi DESC,
                p.gia DESC,
                p.maphong ASC
            ) AS city_rank
          FROM phong p
          INNER JOIN khachsan ks ON ks.makhachsan = p.makhachsan
          LEFT JOIN loaicosoluutru lt ON lt.maloai = ks.maloailuutru
          WHERE p.trangthai = 'Trong'
        )
        SELECT
          id,
          "soPhong",
          "loaiPhong",
          gia,
          "viewPhong",
          "loaiGiuong",
          "soKhachToiDa",
          "khachSan",
          "loaiLuuTruTen",
          "tinhThanh",
          "hinhAnh"
        FROM ranked_rooms
        ORDER BY
          CASE WHEN "khachSan" ILIKE '%demo%' THEN 1 ELSE 0 END ASC,
          CASE WHEN gia >= 300000 THEN 0 ELSE 1 END ASC,
          city_rank ASC,
          CASE
            WHEN "tinhThanh" IN ('Da Nang', 'Đà Nẵng') THEN 0
            WHEN "tinhThanh" IN ('Kien Giang', 'Kiên Giang', 'Phu Quoc', 'Phú Quốc') THEN 1
            WHEN "tinhThanh" IN ('Khanh Hoa', 'Khánh Hòa', 'Nha Trang') THEN 2
            WHEN "tinhThanh" IN ('Quang Nam', 'Quảng Nam', 'Hoi An', 'Hội An') THEN 3
            WHEN "tinhThanh" IN ('Can Tho', 'Cần Thơ') THEN 4
            WHEN "tinhThanh" IN ('Quang Ninh', 'Quảng Ninh') THEN 5
            WHEN "tinhThanh" IN ('Lam Dong', 'Lâm Đồng') THEN 6
            WHEN "tinhThanh" IN ('Ba Ria - Vung Tau', 'Bà Rịa - Vũng Tàu') THEN 7
            ELSE 8
          END ASC,
          douutienhienthi DESC,
          gia DESC,
          id ASC
        LIMIT $1
      `,
      [Math.max(limit * 3, 18)]
    );

    const mapped = result.rows.map((room) => ({
      ...room,
      imageUrl: resolveRoomImage(room.hinhAnh, room.id, room.loaiPhong)
    }));

    const seenImages = new Set<string>();
    const uniqueByImage: FeaturedRoom[] = [];
    const overflow: FeaturedRoom[] = [];
    for (const room of mapped) {
      if (room.imageUrl && !seenImages.has(room.imageUrl)) {
        seenImages.add(room.imageUrl);
        uniqueByImage.push(room);
      } else {
        overflow.push(room);
      }
    }

    return uniqueByImage.concat(overflow).slice(0, limit);
  }

  async getHomePageData(): Promise<HomePageData> {
    const [rooms, hotelCities, hotels, bedTypes, roomTypes, viewTypes, accommodationTypes, news, tours, promoSummary] = await Promise.all([
      this.getFeaturedRooms(9),
      this.getHotelCities(),
      this.getHotels(),
      this.getDistinctValues("loaigiuong"),
      this.getDistinctValues("loaiphong"),
      this.getDistinctValues("viewphong"),
      this.getAccommodationTypes(),
      this.newsService.getFeaturedArticles(3),
      this.tourService.getFeaturedPackages(3),
      this.getPublicPromotions()
    ]);

    return {
      rooms,
      heroRoom: rooms[0] ?? null,
      hotelCities,
      hotels,
      bedTypes,
      roomTypes,
      viewTypes,
      accommodationTypes,
      news,
      tours,
      promotions: promoSummary.activePromotions
    };
  }

  async getPublicPromotions() {
    await expireOutdatedPromotions();
    const result = await query<{
      id: number;
      maGiamGia: string | null;
      tenChuongTrinh: string;
      ngayBatDau: string | null;
      ngayKetThuc: string | null;
      mucUuDai: number;
      trangThai: string;
      loaiUuDai: string;
      doiTuong: string | null;
      isUpcoming: boolean;
    }>(
      `
        SELECT
          makhuyenmai AS id,
          magiamgia AS "maGiamGia",
          tenchuongtrinh AS "tenChuongTrinh",
          ngaybatdau AS "ngayBatDau",
          ngayketthuc AS "ngayKetThuc",
          mucuudai AS "mucUuDai",
          trangthai AS "trangThai",
          loaiuudai AS "loaiUuDai",
          doituong AS "doiTuong",
          (ngaybatdau IS NOT NULL AND ngaybatdau > CURRENT_DATE) AS "isUpcoming"
        FROM khuyenmai
        WHERE trangthai = 'DangApDung'
          AND (ngayketthuc IS NULL OR ngayketthuc >= CURRENT_DATE)
        ORDER BY
          CASE WHEN ngaybatdau IS NOT NULL AND ngaybatdau > CURRENT_DATE THEN 1 ELSE 0 END ASC,
          makhuyenmai DESC
      `
    );

    const mapped: PublicPromotionItem[] = result.rows.map((row) => {
      const meta = parsePromotionMeta(row.doiTuong);
      const isPercent = String(row.loaiUuDai || "").toUpperCase() === "PERCENT";
      const amountNum = Number(row.mucUuDai || 0);
      const conditionLabels: string[] = [];
      if (meta.minNights > 0) conditionLabels.push(`Tối thiểu ${meta.minNights} đêm`);
      if (meta.minAmount > 0) conditionLabels.push(`Đơn từ ${formatMoney(meta.minAmount)}`);
      if (meta.channel === "Website") conditionLabels.push("Đặt trực tuyến trên Website/App");
      else if (meta.channel === "Frontdesk") conditionLabels.push("Đặt trực tiếp tại quầy");
      if (meta.usageLimit > 0) conditionLabels.push(`Giới hạn ${meta.usageLimit} lượt`);

      const startLabel = formatDate(row.ngayBatDau) || "Từ hôm nay";
      const endLabel = formatDate(row.ngayKetThuc) || "Không giới hạn";

      return {
        id: row.id,
        maGiamGia: row.maGiamGia,
        tenChuongTrinh: row.tenChuongTrinh,
        ngayBatDau: row.ngayBatDau,
        ngayKetThuc: row.ngayKetThuc,
        mucUuDai: amountNum,
        loaiUuDai: String(row.loaiUuDai || "PERCENT").toUpperCase(),
        trangThai: row.trangThai,
        discountLabel: isPercent ? `-${amountNum}%` : `-${formatMoney(amountNum)}`,
        typeLabel: isPercent ? "Giảm theo %" : "Giảm tiền mặt",
        dateRangeLabel: `${startLabel} → ${endLabel}`,
        audienceLabel: formatPromotionAudienceLabel(meta.audience),
        conditionLabels,
        campaignGoal: meta.campaignGoal,
        isUpcoming: Boolean(row.isUpcoming)
      };
    });

    return {
      activePromotions: mapped.filter((item) => !item.isUpcoming),
      upcomingPromotions: mapped.filter((item) => item.isUpcoming)
    };
  }

  private async getHotelCities() {
    const result = await query<{ value: string }>(
      `
        SELECT DISTINCT ks.tinhthanh AS value
        FROM khachsan ks
        INNER JOIN phong p ON p.makhachsan = ks.makhachsan
        WHERE COALESCE(ks.tinhthanh, '') <> ''
          AND p.trangthai = 'Trong'
          AND COALESCE(NULLIF(p.tinhtrangphong::text, ''), 'Tot') = 'Tot'
          AND COALESCE(NULLIF(p.trangthairealtime::text, ''), 'Available') NOT IN ('Stayed', 'Cleaning', 'Maintenance')
        ORDER BY value
      `
    );

    return result.rows.map((item) => item.value).filter(Boolean);
  }

  private async getHotels() {
    const result = await query<HomeHotel>(
      `
        SELECT
          makhachsan AS id,
          tenkhachsan AS "tenKhachSan",
          tinhthanh AS "tinhThanh"
        FROM khachsan
        ORDER BY tenkhachsan
      `
    );

    return result.rows;
  }

  private async getAccommodationTypes() {
    const result = await query<{ code: string; name: string }>(
      `
        SELECT ma AS code, tenloai AS name
        FROM loaicosoluutru
        ORDER BY thutu ASC, tenloai ASC
      `
    );

    return result.rows;
  }

  private async getDistinctValues(column: "loaigiuong" | "loaiphong" | "viewphong") {
    const result = await query<{ value: string }>(
      `
        SELECT DISTINCT ${column} AS value
        FROM phong
        WHERE COALESCE(${column}, '') <> ''
        ORDER BY value
      `
    );

    return result.rows.map((item) => item.value).filter(Boolean);
  }

}
