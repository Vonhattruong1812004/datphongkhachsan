import fs from "node:fs/promises";
import path from "node:path";

export type NewsReactionKey = "like" | "want" | "visited" | "hot";

export interface NewsComment {
  id: string;
  author: string;
  message: string;
  createdAt: string;
}

export interface DestinationNewsArticle {
  slug: string;
  title: string;
  location: string;
  category: string;
  summary: string;
  body: string[];
  imageUrl: string;
  imageAlt: string;
  sourceName: string;
  sourceUrl: string;
  readingMinutes: number;
  tags: string[];
  updatedAt: string;
  viralScore: number;
  reactions: Record<NewsReactionKey, number>;
  comments: NewsComment[];
}

interface StoredNewsInteractions {
  articles: Record<string, {
    reactions?: Partial<Record<NewsReactionKey, number>>;
    comments?: NewsComment[];
  }>;
}

const REACTION_LABELS: Record<NewsReactionKey, string> = {
  like: "Thích",
  want: "Muốn đi",
  visited: "Đã từng đi",
  hot: "Rất hay"
};

const SEED_ARTICLES: DestinationNewsArticle[] = [
  {
    slug: "can-tho-cho-noi-cai-rang",
    title: "Đi chợ nổi Cái Răng buổi sớm: ăn sáng trên ghe, ngắm miền Tây sông nước",
    location: "Cần Thơ",
    category: "Khám phá miền Tây",
    summary: "Lịch trình sáng sớm được nhiều gia đình yêu thích ở Cần Thơ: ra bến lúc bình minh, ngắm ghe trái cây tấp nập và ăn tô bún nóng ngay trên sông.",
    body: [
      "Chợ nổi Cái Răng là nét văn hóa đặc trưng nhất của Cần Thơ. Thời điểm đẹp nhất để đi là sáng sớm từ 5h30 đến 7h00, khi các ghe trái cây, cà phê và điểm tâm nối đuôi nhau trên mặt sông mát lành.",
      "Ai từng đến đây cũng thích không khí gần gũi, bình dị: tiếng máy ghe rộn ràng, tiếng cô chú mời hàng thân thiện và đủ loại trái cây miệt vườn tươi ngon treo trên mũi ghe.",
      "Nếu đi nghỉ cùng gia đình, bạn nên đặt thuyền đi buổi sớm, trưa về lại khách sạn nghỉ ngơi rồi chiều dạo bến Ninh Kiều hoặc thăm vườn trái cây."
    ],
    imageUrl: "/uploads/destinations/can-tho-cai-rang.jpg",
    imageAlt: "Chợ nổi Cái Răng tại Cần Thơ",
    sourceName: "Du lịch Việt Nam",
    sourceUrl: "https://vietnam.travel/things-to-do/can-tho-glimpse-river-and-garden",
    readingMinutes: 3,
    tags: ["chợ nổi", "miền Tây", "ăn sáng", "sông nước"],
    updatedAt: "2026-07-26",
    viralScore: 98,
    reactions: { like: 126, want: 84, visited: 39, hot: 57 },
    comments: [
      {
        id: "seed-cai-rang-1",
        author: "Minh Anh",
        message: "Đi tầm 5h30 sáng là đẹp nhất, trời mát mẻ và chụp hình rất sáng.",
        createdAt: "2026-07-25T07:20:00.000Z"
      },
      {
        id: "seed-cai-rang-2",
        author: "Gia Bảo",
        message: "Nên đặt ghe trước một hôm, cuối tuần bà con đi chơi khá đông.",
        createdAt: "2026-07-25T10:40:00.000Z"
      }
    ]
  },
  {
    slug: "hoi-an-dem-long-den",
    title: "Phố cổ Hội An về đêm: dạo đèn lồng, đi thuyền sông Hoài và ăn món xứ Quảng",
    location: "Hội An",
    category: "Gợi ý cuối tuần",
    summary: "Hội An rất hợp để đi nghỉ thong thả: sáng uống cà phê, chiều dạo phố cổ, tối ngắm đèn lồng lung linh và thưởng thức cao lầu, cơm gà.",
    body: [
      "Hội An luôn được lòng cả người lớn tuổi lẫn các bạn trẻ nhờ không gian phố cổ yên bình và ánh đèn lồng ấm áp mỗi buổi tối. Khi đến đây, bạn chỉ cần đi bộ thong thả qua các con hẻm nhỏ, không cần vội vàng.",
      "Buổi chiều tối, cả nhà có thể ăn cao lầu, bánh vạc, ngồi thuyền thả hoa đăng trên sông Hoài rồi về nghỉ tại các khách sạn, homestay sân vườn thoáng mát gần phố cổ.",
      "Thời điểm từ 16h30 đến 19h00 trời dịu mát, lên đèn rất đẹp để chụp ảnh kỷ niệm cho cả gia đình."
    ],
    imageUrl: "/uploads/destinations/hoi-an.jpg",
    imageAlt: "Phố cổ Hội An",
    sourceName: "Du lịch Việt Nam",
    sourceUrl: "https://vietnam.travel/places-to-go/central-vietnam/hoi-an",
    readingMinutes: 4,
    tags: ["phố cổ", "đèn lồng", "ẩm thực", "gia đình"],
    updatedAt: "2026-07-26",
    viralScore: 94,
    reactions: { like: 112, want: 79, visited: 61, hot: 42 },
    comments: [
      {
        id: "seed-hoi-an-1",
        author: "Thanh Trúc",
        message: "Tối Hội An lên đèn đẹp lắm, đi dạo từ chiều muộn là vừa mát vừa đỡ đông.",
        createdAt: "2026-07-24T15:15:00.000Z"
      }
    ]
  },
  {
    slug: "da-nang-ba-na-hills",
    title: "Đà Nẵng – Bà Nà Hills: không khí mát lành, cáp treo êm ái, rất hợp đi gia đình",
    location: "Đà Nẵng",
    category: "Đi cùng gia đình",
    summary: "Bà Nà Hills rất dễ đi cho đoàn đông người và gia đình có trẻ nhỏ, người lớn tuổi vì có cáp treo lên tận nơi, khí hậu mát mẻ quanh năm.",
    body: [
      "Từ trung tâm Đà Nẵng, gia đình có thể dành một ngày lên Bà Nà Hills hít thở không khí mát mẻ. Mọi điểm tham quan đều nằm gần nhau, đường đi bằng phẳng, thuận tiện cho cả trẻ em và cô chú lớn tuổi.",
      "Cầu Vàng, vườn hoa và khu làng Pháp có rất nhiều góc chụp ảnh đẹp. Bạn nên khởi hành từ 7h30–8h00 sáng để đi cáp treo thông thoáng, không phải chờ lâu.",
      "Thuận tiện nhất là đặt khách sạn gần biển Mỹ Khê hoặc trung tâm Đà Nẵng: một ngày đi Bà Nà, một ngày tắm biển và thưởng thức hải sản."
    ],
    imageUrl: "/uploads/destinations/da-nang-ba-na.jpg",
    imageAlt: "Bà Nà Hills Đà Nẵng",
    sourceName: "Du lịch Việt Nam",
    sourceUrl: "https://vietnam.travel/things-to-do/10-ways-spend-day-ba-na-hills-danang",
    readingMinutes: 3,
    tags: ["Đà Nẵng", "Bà Nà Hills", "gia đình", "nghỉ mát"],
    updatedAt: "2026-07-26",
    viralScore: 91,
    reactions: { like: 96, want: 70, visited: 44, hot: 36 },
    comments: [
      {
        id: "seed-da-nang-1",
        author: "Quốc Huy",
        message: "Đi buổi sáng sớm mát rượi, cáp treo êm nên bố mẹ lớn tuổi đi rất thích.",
        createdAt: "2026-07-23T09:05:00.000Z"
      }
    ]
  },
  {
    slug: "phu-quoc-bien-dao-nghi-duong",
    title: "Nghỉ dưỡng biển Phú Quốc: nước trong xanh, ngắm hoàng hôn đẹp, ít phải đi xa",
    location: "Phú Quốc",
    category: "Nghỉ biển thư giãn",
    summary: "Phú Quốc rất hợp với người muốn nghỉ ngơi thảnh thơi: chọn chỗ nghỉ gần biển, tắm biển, ngắm hoàng hôn và ăn hải sản tươi ngay gần khách sạn.",
    body: [
      "Phú Quốc có nhiều khách sạn và khu nghỉ dưỡng nằm ngay sát bãi biển êm sóng, bước vài bước là ra tới biển nên không tốn sức di chuyển nhiều.",
      "Lịch trình nhẹ nhàng được nhiều khách chọn nhất là buổi sáng tắm biển, buổi trưa nghỉ ngơi, chiều ra bãi biển ngắm hoàng hôn và tối dạo chợ đêm Phú Quốc.",
      "Nếu đi cùng gia đình, bạn nên chọn chỗ nghỉ có sẵn ăn sáng, hồ bơi và xe đón sân bay để chuyến đi thật nhàn nhã."
    ],
    imageUrl: "/uploads/destinations/phu-quoc.jpg",
    imageAlt: "Bãi biển Phú Quốc",
    sourceName: "Du lịch Việt Nam",
    sourceUrl: "https://vietnam.travel/places-to-go/southern-vietnam/phu-quoc",
    readingMinutes: 3,
    tags: ["biển đảo", "hoàng hôn", "nghỉ dưỡng", "gia đình"],
    updatedAt: "2026-07-26",
    viralScore: 88,
    reactions: { like: 89, want: 74, visited: 32, hot: 29 },
    comments: [
      {
        id: "seed-phu-quoc-1",
        author: "Hoàng Vy",
        message: "Chiều hoàng hôn ở Phú Quốc đẹp tuyệt vời, biển êm nên trẻ con tắm rất thích.",
        createdAt: "2026-07-22T13:50:00.000Z"
      }
    ]
  }
];

export class NewsService {
  readonly reactionLabels = REACTION_LABELS;
  private readonly dataPath = path.resolve(process.cwd(), "data/news-interactions.json");

  async listArticles(): Promise<DestinationNewsArticle[]> {
    const interactions = await this.readInteractions();
    return SEED_ARTICLES.map((article) => this.mergeInteractions(article, interactions)).sort((a, b) => b.viralScore - a.viralScore);
  }

  async getArticle(slug: string): Promise<DestinationNewsArticle | null> {
    const article = SEED_ARTICLES.find((item) => item.slug === slug);
    if (!article) {
      return null;
    }

    return this.mergeInteractions(article, await this.readInteractions());
  }

  async getFeaturedArticles(limit = 3) {
    return (await this.listArticles()).slice(0, limit);
  }

  async addReaction(slug: string, reaction: string) {
    const normalized = this.normalizeReaction(reaction);
    if (!normalized || !SEED_ARTICLES.some((article) => article.slug === slug)) {
      return;
    }

    const interactions = await this.readInteractions();
    const articleState = interactions.articles[slug] || {};
    const reactions = articleState.reactions || {};
    reactions[normalized] = Number(reactions[normalized] || 0) + 1;
    interactions.articles[slug] = { ...articleState, reactions };
    await this.writeInteractions(interactions);
  }

  async addComment(slug: string, input: { author?: string; message?: string }) {
    if (!SEED_ARTICLES.some((article) => article.slug === slug)) {
      return;
    }

    const message = this.cleanText(input.message || "", 500);
    if (!message) {
      return;
    }

    const author = this.cleanText(input.author || "Khách du lịch", 80) || "Khách du lịch";
    const interactions = await this.readInteractions();
    const articleState = interactions.articles[slug] || {};
    const comments = articleState.comments || [];
    comments.unshift({
      id: `cmt-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      author,
      message,
      createdAt: new Date().toISOString()
    });
    interactions.articles[slug] = { ...articleState, comments: comments.slice(0, 50) };
    await this.writeInteractions(interactions);
  }

  private mergeInteractions(article: DestinationNewsArticle, interactions: StoredNewsInteractions): DestinationNewsArticle {
    const stored = interactions.articles[article.slug] || {};
    const reactions = { ...article.reactions };

    for (const key of Object.keys(REACTION_LABELS) as NewsReactionKey[]) {
      reactions[key] += Number(stored.reactions?.[key] || 0);
    }

    const comments = [...(stored.comments || []), ...article.comments].slice(0, 80);

    return {
      ...article,
      reactions,
      comments
    };
  }

  private normalizeReaction(value: string): NewsReactionKey | null {
    return (Object.keys(REACTION_LABELS) as NewsReactionKey[]).find((key) => key === value) || null;
  }

  private async readInteractions(): Promise<StoredNewsInteractions> {
    try {
      const raw = await fs.readFile(this.dataPath, "utf8");
      const parsed = JSON.parse(raw) as StoredNewsInteractions;
      return parsed && typeof parsed === "object" && parsed.articles ? parsed : { articles: {} };
    } catch (_error) {
      return { articles: {} };
    }
  }

  private async writeInteractions(data: StoredNewsInteractions) {
    await fs.mkdir(path.dirname(this.dataPath), { recursive: true });
    await fs.writeFile(this.dataPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  }

  private cleanText(value: string, maxLength: number) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLength);
  }
}
