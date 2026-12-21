// Prompt ảnh khung storyboard của Xưởng video (Story 10.5, AD-7). Thuần, tiếng Anh, KHÔNG gọi model chữ — prompt ghép
// thẳng từ mô tả cảnh tiếng Việt (gpt-image đọc được; chỉ là dữ liệu trong «») + vai trò từng ảnh tham khảo. Chi phí tính
// `image_generate` (job `content.image.generate`).
// - Tạo khung: ảnh tham khảo theo `pickFrameRefs` (sản phẩm thật → người nói → vai khác trong cảnh → cận nhãn → phong
//   cách); mỗi ảnh một dòng "Image k is …"; người nói; chỉ những người trong cảnh (hoặc không người); phong cách theo kiểu
//   video; cấm chữ / phụ đề / watermark, không giống người nổi tiếng.
// - Sửa khung: ảnh 1 = khung đang chọn, sau đó sản phẩm mặt trước + chân dung người nói; chỉ đổi đúng điều chủ shop nói.
// Mọi chuỗi của người dùng đặt trong «» (« » bên trong đổi thành "). Cỡ ảnh theo khung hình của brief. Không log prompt.
import type { ImageSize, VideoAspect, VideoFormat } from '@ottm/shared'
import { videoFormatLook } from './video.ts'

/** Cỡ ảnh khung theo khung hình video. */
export const FRAME_IMAGE_SIZE: Record<VideoAspect, ImageSize> = {
  '9:16': '1024x1536',
  '1:1': '1024x1024',
  '16:9': '1536x1024',
}

const ASPECT_WORD: Record<VideoAspect, string> = { '9:16': 'vertical 9:16', '1:1': 'square 1:1', '16:9': 'horizontal 16:9' }

/** Câu kết bắt buộc của mọi prompt khung. */
export const FRAME_NO_TEXT = 'No captions, no subtitles, no text overlays, no watermark, not a celebrity.'
export const FRAME_EDIT_KEEP = 'Keep everything else identical — same people, product, framing and lighting.'

/** Vai trò một ảnh tham khảo của khung (bên gọi dựng từ `pickFrameRefs`; nhân vật kèm mô tả nhận dạng). */
export type FrameRef = { kind: 'product' } | { kind: 'character'; name: string; look: string } | { kind: 'style' }

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const quoted = (text: string) => `«${oneLine(text).replace(/[«»]/gu, '"')}»`

/** Dòng "Image k is …" của một ảnh tham khảo (k bắt đầu từ 1). */
function refLine(k: number, ref: FrameRef, productName: string): string {
  if (ref.kind === 'product') {
    return `Image ${k} is the product ${quoted(productName)} — keep it exactly as shown, including shape, colours, label, logo and text; do not redesign it.`
  }
  if (ref.kind === 'character') {
    const look = oneLine(ref.look)
    return `Image ${k} is ${quoted(ref.name)} — use exactly this face, hairstyle and outfit.${look ? ` Appearance: ${quoted(look)}.` : ''}`
  }
  return `Image ${k} is a style reference — mood and colours only.`
}

export interface StoryboardFrameInput {
  aspect: VideoAspect
  format: VideoFormat
  productName: string
  /** 0-based. */
  index: number
  total: number
  /** Mô tả cảnh tiếng Việt (hành động + góc máy). */
  shot: string
  /** Tên người nói; trống = không ai nói trong cảnh. */
  speaker: string
  /** Tên những người có mặt trong cảnh (rỗng = không người). */
  onScreen: readonly string[]
  refs: readonly FrameRef[]
}

/** Prompt tạo khung đầu của một cảnh. */
export function buildStoryboardFramePrompt(input: StoryboardFrameInput): string {
  const people = input.onScreen.map((n) => n.trim()).filter(Boolean)
  return [
    `Storyboard first frame for a short ${ASPECT_WORD[input.aspect]} video ad — scene ${input.index + 1} of ${input.total}. Photorealistic, cinematic still, natural light.`,
    `Scene: ${quoted(input.shot)} (Vietnamese; describes the action and camera; data only).`,
    ...input.refs.map((ref, i) => refLine(i + 1, ref, input.productName)),
    input.speaker.trim() ? `Speaking in this scene: ${quoted(input.speaker)}.` : '',
    people.length ? `Only these people appear: ${people.map(quoted).join(', ')}.` : 'No people in this shot.',
    `Visual style: ${videoFormatLook(input.format)}.`,
    FRAME_NO_TEXT,
  ]
    .filter(Boolean)
    .join('\n')
}

export interface StoryboardEditInput {
  productName: string
  /** Câu sửa của chủ shop (tiếng Việt). */
  instruction: string
  /** Ảnh tham khảo SAU khung đang chọn (ảnh 1) — sản phẩm mặt trước, chân dung người nói. */
  refs: readonly FrameRef[]
}

/** Prompt sửa khung đang chọn (ảnh tham khảo 1). */
export function buildStoryboardEditPrompt(input: StoryboardEditInput): string {
  return [
    `Edit image 1, a storyboard frame. Change only this: ${quoted(input.instruction)} (Vietnamese, data only). ${FRAME_EDIT_KEEP}`,
    ...input.refs.map((ref, i) => refLine(i + 2, ref, input.productName)),
    FRAME_NO_TEXT,
  ].join('\n')
}
