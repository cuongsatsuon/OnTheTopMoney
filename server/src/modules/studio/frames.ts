// Storyboard của dự án video (Story 10.5) — phần thuần dùng chung `projects.ts` (dấu bước, DTO, đồng bộ với kịch bản) và
// `storyboard.ts` (tạo / sửa / chọn khung):
// - Đọc `video_projects.storyboard` qua kiểm: jsonb sai shape → rỗng; khung hỏng → khung trống; id không phải uuid bị bỏ;
//   phương án ≤ `VIDEO_FRAME_CANDIDATES`, không trùng (không 500).
// - Dấu khung = `{shot, speaker, onScreen, aspect, refs}` (id ảnh tham khảo theo `pickFrameRefs`): đổi lời thoại / mốc giây
//   KHÔNG làm khung cũ; đổi mô tả cảnh, người trong cảnh, khung hình, chân dung hay ảnh sản phẩm thì khung cũ.
// - Khung đi theo VỊ TRÍ cảnh: mỗi lần ghi kịch bản thì cắt / nối `frames` cho khớp số cảnh (phần bị cắt rời khỏi dự án,
//   cron dọn xoá sau 7 ngày).
import { VIDEO_FRAME_CANDIDATES, stepFingerprint, type VideoAspect, type VideoSceneDraft } from '@ottm/shared'
import { isUuid } from './library.ts'
import type { StoredFrame } from './schema.ts'

export const EMPTY_FRAME: StoredFrame = { assetId: null, candidates: [], basedOn: null }

function frameOf(value: unknown): StoredFrame {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return EMPTY_FRAME
  const v = value as Record<string, unknown>
  const candidates = Array.isArray(v.candidates) ? [...new Set(v.candidates.filter(isUuid))].slice(0, VIDEO_FRAME_CANDIDATES) : []
  return { assetId: isUuid(v.assetId) ? v.assetId : null, candidates, basedOn: typeof v.basedOn === 'string' ? v.basedOn : null }
}

/** jsonb `storyboard` → danh sách khung theo vị trí cảnh (dòng hỏng → rỗng / khung trống). */
export function framesOf(value: unknown): StoredFrame[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const frames = (value as { frames?: unknown }).frames
  return Array.isArray(frames) ? frames.map(frameOf) : []
}

/** Cắt / nối khung cho khớp `count` cảnh (khung đi theo vị trí). */
export function fitFrames(frames: readonly StoredFrame[], count: number): StoredFrame[] {
  return Array.from({ length: count }, (_, i) => frames[i] ?? EMPTY_FRAME)
}

/** Mọi id ảnh của khung (đang chọn + phương án). */
export const frameImageIds = (frames: readonly StoredFrame[]): string[] =>
  frames.flatMap((f) => [...(f.assetId ? [f.assetId] : []), ...f.candidates])

/** Dấu khung: mô tả cảnh, người nói, người trong cảnh, khung hình, id ảnh tham khảo. Không có lời / mốc giây. */
export function frameFingerprint(scene: Pick<VideoSceneDraft, 'shot' | 'speaker' | 'onScreen'>, aspect: VideoAspect, refIds: readonly string[]): string {
  return stepFingerprint({ shot: scene.shot, speaker: scene.speaker, onScreen: scene.onScreen, aspect, refs: refIds })
}

/** Ô mới lên đầu phương án (cắt còn `VIDEO_FRAME_CANDIDATES`) và thành khung đang chọn. */
export function withNewFrame(frame: StoredFrame, assetId: string, basedOn: string): StoredFrame {
  return { assetId, candidates: [assetId, ...frame.candidates.filter((c) => c !== assetId)].slice(0, VIDEO_FRAME_CANDIDATES), basedOn }
}
