import assert from "node:assert/strict";
import test from "node:test";
import { AiChatHistoryService } from "./ai-chat-history.service";

test("AiChatHistoryService.sanitizeMessages strips transient loading bubbles and bounds message list", () => {
  const cleaned = AiChatHistoryService.sanitizeMessages([
    { role: "user", text: "  Tìm phòng Đà Nẵng cho 2 người  " },
    { role: "assistant", loading: true },
    { role: "assistant", payload: { intent: "booking", answer: { title: "Gợi ý cho bạn", body: "Phòng 302" } } },
    { role: "invalid", text: "skip me" },
    null
  ]);

  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0]?.role, "user");
  assert.equal(cleaned[0]?.text, "Tìm phòng Đà Nẵng cho 2 người");
  assert.equal(cleaned[1]?.role, "assistant");
  assert.ok(cleaned[1]?.payload);
});

test("AiChatHistoryService.deriveTitle extracts clean conversation title from first user prompt", () => {
  const msgs = AiChatHistoryService.sanitizeMessages([
    { role: "user", text: "Tìm villa nghỉ dưỡng ở Vũng Tàu cuối tuần này cho gia đình 4 người gần biển" },
    { role: "assistant", text: "Mình gợi ý Mercure Vũng Tàu" }
  ]);
  const title = AiChatHistoryService.deriveTitle(msgs);
  assert.ok(title.startsWith("Tìm villa nghỉ dưỡng ở Vũng Tàu"));
  assert.ok(title.length <= 65);
  assert.equal(AiChatHistoryService.deriveTitle([]), "Cuộc trò chuyện đặt phòng");
});
