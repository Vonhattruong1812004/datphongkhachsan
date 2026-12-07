/**
 * Handles spoken Vietnamese mid-utterance self-corrections and inline negations.
 * Uses Unicode-aware boundaries because JS `\b` treats accented letters like `à`, `ơ`, `ý`, `đ` as non-word characters.
 */

const WB_START = String.raw`(?:^|(?<=[\s,;.!?()\-:]))`;
const WB_END = String.raw`(?=$|[\s,;.!?()\-:])`;

const INLINE_NOT_X_BUT_Y = new RegExp(
  String.raw`${WB_START}(?:không\s+phải|khong\s+phai|chứ\s+đừng\s+lấy|đừng\s+lấy|dung\s+lay)\s+([^,;.!?]{1,42}?)\s+(?:mà\s+là|ma\s+la|mà\s+lấy|ma\s+lay|mà\s+chọn|ma\s+chon|mà\s+ở|ma\s+o|mà\s+đi|ma\s+di|mà|ma)${WB_END}\s*`,
  "giu"
);

const TRAILING_RATHER_NOT_X = new RegExp(
  String.raw`\s*,?\s*${WB_START}(?:chứ\s+không\s+phải|chu\s+khong\s+phai|không\s+phải\s+ở|khong\s+phai\s+o)\s+([^,;.!?]{1,36}?)(?=\s+(?:cho|từ|tu|vào|vao|ngày|ngay|mùng|mung|dưới|duoi|trên|tren|tầm|tam|khoảng|khoang|với|voi|kèm|kem|thêm|them)${WB_END}|[,;.!?]|$)`,
  "giu"
);

const SELF_CORRECTION_PIVOT = new RegExp(
  String.raw`\s*(?:[,;.-]\s*)?${WB_START}(?:à\s+nhầm|a\s+nham|ơ\s+nhầm|o\s+nham|à\s+quên|a\s+quen|à\s+lộn|a\s+lon|nhầm\s+rồi|nham\s+roi|nói\s+nhầm|noi\s+nham|nói\s+lộn|noi\s+lon|ý\s+mình\s+là|y\s+minh\s+la|ý\s+tôi\s+là|y\s+toi\s+la|ý\s+em\s+là|y\s+em\s+la|sửa\s+lại\s+thành|sua\s+lai\s+thanh|sửa\s+lại\s+là|sua\s+lai\s+la|thôi\s+đổi\s+sang|thoi\s+doi\s+sang|thôi\s+đổi\s+thành|thoi\s+doi\s+thanh|thôi\s+lấy|thoi\s+lay|khoan\s+đã\s+đổi\s+sang|đổi\s+ý\s+sang|doi\s+y\s+sang)${WB_END}\s*(?:[,;:-]\s*)?`,
  "iu"
);

export function stripInlineNegatedReplacement(rawMessage: string): string {
  return String(rawMessage || "")
    .replace(INLINE_NOT_X_BUT_Y, " ")
    .replace(TRAILING_RATHER_NOT_X, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function splitSelfCorrectionSegments(rawMessage: string): string[] {
  const cleaned = stripInlineNegatedReplacement(rawMessage);
  if (!cleaned) return [];
  const parts = cleaned
    .split(SELF_CORRECTION_PIVOT)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length ? parts : [cleaned];
}

export function hasSelfCorrectionCue(rawMessage: string): boolean {
  const raw = String(rawMessage || "");
  INLINE_NOT_X_BUT_Y.lastIndex = 0;
  TRAILING_RATHER_NOT_X.lastIndex = 0;
  return (
    SELF_CORRECTION_PIVOT.test(raw) ||
    INLINE_NOT_X_BUT_Y.test(raw) ||
    TRAILING_RATHER_NOT_X.test(raw)
  );
}

export function pickLatestSegmentMatch<T>(
  segments: string[],
  extractor: (segment: string) => T | null | undefined
): T | null {
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const val = extractor(segments[i]);
    if (val !== null && val !== undefined && val !== "") {
      return val;
    }
  }
  return null;
}
