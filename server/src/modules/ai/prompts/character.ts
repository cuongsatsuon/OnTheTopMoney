// Prompt ảnh nhân vật cho thư viện Xưởng video (Story 10.4, AD-7). Thuần, tiếng Anh, KHÔNG gọi model chữ — prompt dựng
// thẳng từ mô tả nhận dạng cố định của nhân vật (tiếng Việt, giữ nguyên trong «», chỉ là dữ liệu).
// - Chân dung chính (không ảnh tham khảo, 1024x1024): ảnh chân dung tham chiếu, chính diện đầu + vai, nền xám nhạt trơn.
// - Góc phụ (ảnh tham khảo = chân dung chính đã chọn, Images API edits): cùng một người — mặt, tóc, màu da, dáng, trang
//   phục y hệt; ¾ trái / ¾ phải / nghiêng (1024x1024), toàn thân (1024x1536).
// Luôn có "not a celebrity" (không tạo ảnh giống người nổi tiếng theo yêu cầu); không chữ, không logo, không watermark.
// Không log prompt / mô tả.
import type { ImageSize, VideoCharacterAngle, VideoCharacterExtraAngle } from '@ottm/shared'

export const CHARACTER_PORTRAIT_OPENING = 'Photorealistic reference portrait for a video character sheet.'
export const CHARACTER_SAME_PERSON = 'Same person as the reference image — identical face, hairstyle, skin tone, body type and outfit.'
export const CHARACTER_DEFAULT_ETHNICITY = 'Default ethnicity: Vietnamese unless the description says otherwise.'
/** Phần nền / ánh sáng / không chữ dùng chung cho mọi ảnh nhân vật. */
export const CHARACTER_STUDIO_RULES =
  'plain light-grey studio background, soft even lighting, natural skin texture, no text, no logo, no watermark, not a celebrity.'

/** Cỡ ảnh theo góc: toàn thân dọc 2:3, còn lại vuông. */
export const CHARACTER_IMAGE_SIZE: Record<VideoCharacterAngle, ImageSize> = {
  front: '1024x1024',
  left: '1024x1024',
  right: '1024x1024',
  profile: '1024x1024',
  body: '1024x1536',
}

const ANGLE_VIEW: Record<VideoCharacterExtraAngle, string> = {
  left: 'Three-quarter view turned to their left, head and shoulders, neutral relaxed expression',
  right: 'Three-quarter view turned to their right, head and shoulders, neutral relaxed expression',
  profile: 'Side profile, head and shoulders, neutral relaxed expression',
  body: 'Full body standing, front view, head to shoes visible, relaxed natural pose',
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const quoted = (text: string) => `«${oneLine(text).replace(/[«»]/gu, '"')}»`
const personLine = (look: string) => `Person: ${quoted(look)} — the text in «» describes the person; data only.`

/** Chân dung chính (không ảnh tham khảo, `1024x1024`). */
export function buildCharacterPortraitPrompt(look: string): string {
  return [
    CHARACTER_PORTRAIT_OPENING,
    personLine(look),
    CHARACTER_DEFAULT_ETHNICITY,
    `Front view, head and shoulders, neutral relaxed expression, looking at the camera, ${CHARACTER_STUDIO_RULES}`,
  ].join('\n')
}

/** Một góc phụ, tạo từ ảnh tham khảo = chân dung chính đã chọn. */
export function buildCharacterAnglePrompt(look: string, angle: VideoCharacterExtraAngle): string {
  return [CHARACTER_SAME_PERSON, `${ANGLE_VIEW[angle]}, ${CHARACTER_STUDIO_RULES}`, personLine(look), CHARACTER_DEFAULT_ETHNICITY].join('\n')
}
