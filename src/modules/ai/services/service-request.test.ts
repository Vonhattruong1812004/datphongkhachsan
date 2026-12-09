import assert from "node:assert/strict";
import test from "node:test";
import { matchServiceRequests, mergeServiceRequests, parseServiceParam, serializeServiceParam } from "./service-request";

const catalog = [
  { id: 1, tenDichVu: "Spa 60’", giaDichVu: 300000 },
  { id: 2, tenDichVu: "Giặt ủi", giaDichVu: 50000 },
  { id: 3, tenDichVu: "Đưa đón sân bay", giaDichVu: 400000 },
  { id: 19, tenDichVu: "Bổ sung khăn tắm", giaDichVu: 12000 },
  { id: 20, tenDichVu: "Nước uống đóng chai", giaDichVu: 10000 },
  { id: 26, tenDichVu: "thay chăn", giaDichVu: 5000 },
  { id: 45, tenDichVu: "Combo trà chiều view biển", giaDichVu: 350000 },
  { id: 46, tenDichVu: "Đưa đón sân bay 7 chỗ", giaDichVu: 650000 },
  { id: 47, tenDichVu: "Massage thư giãn 60 phút", giaDichVu: 720000 },
  { id: 49, tenDichVu: "Thuê xe máy trong ngày", giaDichVu: 180000 },
  { id: 50, tenDichVu: "Bữa sáng nổi trên hồ bơi", giaDichVu: 890000 },
  { id: 66, tenDichVu: "Nhận phòng sớm / Trả phòng muộn", giaDichVu: 200000 }
];

const ids = (message: string) => matchServiceRequests(message, catalog).matches.map((item) => [item.service_id, item.quantity]);

test("maps everyday phrases to catalog services", () => {
  assert.deepEqual(ids("đi đà lạt 2 người, cần xe đón sân bay và ăn sáng"), [[3, 1], [50, 1]]);
  assert.deepEqual(ids("thêm giặt là với thuê xe máy"), [[2, 1], [49, 1]]);
  assert.deepEqual(ids("thêm dịch vụ giặc ủi"), [[2, 1]]);
  assert.deepEqual(ids("thêm 2 suất giặc ủi và đặt dịch vụ masage"), [[47, 1], [2, 2]]);
  assert.deepEqual(ids("cho mình đặt spa và massage"), [[1, 1], [47, 1]]);
});

test("picks the specific variant only when it is described", () => {
  assert.deepEqual(ids("đưa đón sân bay 7 chỗ cho 6 người"), [[46, 1]]);
  assert.deepEqual(ids("cần đưa đón sân bay cho 2 người"), [[3, 1]]);
});

test("reads quantities and negations", () => {
  assert.deepEqual(ids("thêm 2 suất ăn sáng, 4 chai nước uống"), [[20, 4], [50, 2]]);
  assert.deepEqual(ids("combo trà chiều view biển x2"), [[45, 2]]);
  const match = matchServiceRequests("không cần đưa đón sân bay nữa", catalog);
  assert.deepEqual(match.removedIds, [3]);
  assert.equal(match.matches.length, 0);
});

test("does not order services from plain questions or unrelated words", () => {
  assert.deepEqual(ids("khách sạn có spa không?"), []);
  assert.deepEqual(ids("phòng combo gia đình 4 người ở đà lạt"), []);
  assert.deepEqual(ids("Tôi muốn đi vũng tàu 2 người , từ ngyaf 11 đến 12 tháng 12 , giá tầm 10 đến 20 ngàn"), []);
});

test("merges chat turns and keeps the link format safe", () => {
  const first = mergeServiceRequests([], matchServiceRequests("cần đưa đón sân bay", catalog), catalog);
  const second = mergeServiceRequests(first.items, matchServiceRequests("thêm 2 suất ăn sáng", catalog), catalog);
  assert.deepEqual(second.items.map((item) => [item.service_id, item.quantity]), [[3, 1], [50, 2]]);
  assert.deepEqual(second.added.map((item) => item.name), ["Bữa sáng nổi trên hồ bơi"]);
  const cleared = mergeServiceRequests(second.items, matchServiceRequests("bỏ hết dịch vụ", catalog), catalog);
  assert.deepEqual(cleared.items, []);
  assert.equal(serializeServiceParam(second.items), "3:1,50:2");
  assert.deepEqual(parseServiceParam("3:1,50:2,abc,7:99"), [{ service_id: 3, quantity: 1 }, { service_id: 50, quantity: 2 }, { service_id: 7, quantity: 20 }]);
});
