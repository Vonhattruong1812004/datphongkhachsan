# Bản chạy local bằng Docker

Nguồn: https://github.com/Vonhattruong1812004/datphongkhachsan, nhánh `main`, commit `8b0781bd7d3d4bd3485909407dcb2d4096c2e979`, phiên bản package `0.1.0`. Tại thời điểm cấu hình repo chưa có GitHub Release hoặc tag; đây là bản build production từ commit trên.

## Mở ứng dụng

- Trang web: http://localhost:3010
- Đăng nhập: http://localhost:3010/auth/login
- Admin: `bento_admin`. Mật khẩu nằm ở biến `RELEASE_DEMO_PASSWORD` trong `.env`.
- Các tài khoản còn lại dùng cùng mật khẩu local: `bento_letan`, `bento_quanly`, `bento_ketoan`, `bento_dichvu`, `bento_cskh`, `bento_khachhang`.
- PostgreSQL từ máy host: `127.0.0.1:5434`, database/schema `abc_resort1`, user `bento_release`, mật khẩu `PGPASSWORD` trong `.env`. App trong Docker kết nối `db:5432`.

## Khởi động và dừng

Yêu cầu Docker Desktop đang chạy. Node 22 dùng trong image; các lệnh npm dưới đây không cần cài node_modules trên máy host.

Nếu mở mã nguồn bằng VS Code hoặc build trực tiếp trên máy, cần cài thư viện trên host để editor phân giải được các import. Dependency trong Docker không thay thế `node_modules` ở thư mục dự án:

```bash
ONNXRUNTIME_NODE_INSTALL_CUDA=skip npx --yes --package node@22 -c 'npm ci'
```

Lệnh dùng Node 22 theo cấu hình dự án và giữ phiên bản thư viện trong lockfile.

```bash
cd /Users/hieutronglee04gmail.com/Documents/KLTN/datphongkhachsan-release
npm run release:up
npm run release:status
npm run release:logs
```

`Ctrl+C` thoát xem log. Dừng app và DB, giữ dữ liệu:

```bash
npm run release:down
```

Khi cài lại từ mã nguồn trong một thư mục mới:

```bash
npm run release:env
npm run release:up
npm run release:seed
```

`release:env` tạo khóa ngẫu nhiên và giữ nguyên `.env` nếu file đã tồn tại. `release:seed` giữ nguyên tài khoản đã tạo, không đổi mật khẩu cũ; đồng thời nạp inventory mẫu theo script của repo.

Compose riêng `docker-compose.release.yml` dùng project `bento-release` và các volume riêng cho PostgreSQL, uploads, storage. Kiểm tra readiness bằng:

```bash
curl -fsS http://localhost:3010/api/system/ready
```

## Những cấu hình đã điều chỉnh

- Node 22 trên Debian Bookworm có glibc cho ONNX Runtime; thêm ffmpeg để đọc âm thanh WebM/MP3 của trình duyệt.
- Chạy `NODE_ENV=production`; dùng `COOKIE_SECURE=false`, `TRUST_PROXY=false` cho HTTP localhost, chỉ mở cổng trên loopback của máy.
- Khởi tạo schema, 7 vai trò và migration 002–011 khi tạo volume DB lần đầu. Schema đã bao gồm migration 001; chạy lại 001 sẽ gây lỗi thêm khóa chính trùng cho session. Migration 011 mở rộng mô tả phòng sang `text` để seed inventory mới không bị giới hạn 255 ký tự của schema gốc.
- Image chứa artifact AI JSON, script bootstrap và tài nguyên giao diện. Healthcheck kiểm tra readiness gồm DB và assets. Diagnostics nhận cả file TypeScript và file đã build trong `dist`.
- `AI_INTENT_MODEL=shadow`, `AI_SEMANTIC_MODEL=off`. Voice tải mô hình Whisper khi dùng lần đầu; cache được lưu trong volume storage qua `AI_MODEL_CACHE=storage/ai-models`.

## Giới hạn của bản local

Đây là dữ liệu mẫu riêng. Repo tự chạy đồng bộ giá demo khoảng 1.000–30.000 VND và tạo inventory khi server khởi động. Chưa cấu hình SMTP, SePay token/webhook hoặc tên miền HTTPS của bạn; thông tin tài khoản ngân hàng hiển thị trong nghiệp vụ vẫn theo source gốc. Không dùng luồng thanh toán mẫu để chuyển tiền thật.

`.env` chứa mật khẩu và khóa riêng, đã được Git và Docker build context loại trừ. Nếu triển khai lên server HTTPS, cấu hình domain thực, proxy, `COOKIE_SECURE=true`, SMTP, SePay và dữ liệu nghiệp vụ của bạn.

Audit dependencies production hiện có 3 cảnh báo mức high (`tar`, `xlsx`, `zod`). `xlsx` chưa có bản vá trong nhánh package npm hiện tại; cần xử lý dependency trước khi sử dụng bản này trên Internet. Các package gốc được giữ theo lockfile để việc dựng lại có thể lặp lại.

## Kết quả kiểm tra

- Build server TypeScript và frontend Vite thành công trên Node 22.
- 158/158 test đạt. Đã bổ sung mock DB còn thiếu cho một test AI để test chạy độc lập database.
- App và PostgreSQL đều healthy; readiness xác nhận DB, manifest, service worker, build assets và uploads.
- 7/7 tài khoản đăng nhập thành công; 61 trang/API đúng vai trò trả thành công, 28 đường dẫn ngoài vai trò bị từ chối; 11 kiểm tra HTTP public/assets/CSRF/AI đạt.
- ONNX Runtime import thành công trong image production; ffmpeg đã có sẵn. Chưa tải hoặc đánh giá chất lượng mô hình nhận dạng giọng nói.
- Database có 204 cơ sở lưu trú, 1.066 phòng và 7 tài khoản local. Chạy bootstrap lần hai giữ nguyên đủ 7 tài khoản.

Chạy lại unit test bằng môi trường build riêng:

```bash
docker build --target build -t bento-booking-release:build .
docker run --rm --env-file .env -e NODE_ENV=test -e AI_NEARBY_DISCOVERY=true bento-booking-release:build npm test
```

`AI_NEARBY_DISCOVERY=true` ở lệnh test cho phép các test dùng provider giả lập; cấu hình runtime local vẫn là `false`.
