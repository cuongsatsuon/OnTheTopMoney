// Video từng cảnh (Story 10.6) — phần thuần dùng chung `projects.ts` (DTO, bản chọn hiệu lực, đồng bộ với kịch bản) và
// `clips.ts` (tạo / chọn / sửa / tick / ghép). Chỉ bản người dùng chọn được lưu; worker không ghi dự án:
// - Đọc `video_projects.clips` qua kiểm: jsonb sai shape → rỗng; clip hỏng → clip trống; id không phải uuid bị bỏ; lượt
//   ≤ `VIDEO_SCENE_TAKES`, không trùng; `pick` không thuộc lượt của cảnh → null (không 500).
// - Clip đi theo VỊ TRÍ cảnh: mỗi lần ghi kịch bản thì cắt / nối `scenes` cho khớp số cảnh (như `frames` của 10.5).
// - Đọc `video_projects.prompt_parts` qua kiểm: chỉ dùng khi số cảnh / số vai khớp kịch bản + dàn vai hiện tại.
// - Dấu clip = `{prompt, images}` (prompt sẽ gửi + id ảnh theo thứ tự): job đã chọn lệch dấu hiện tại → "Clip theo prompt cũ".
import { VIDEO_SCENE_MAX_SEC, VIDEO_SCENE_TAKES, stepFingerprint } from '@ottm/shared'
import type { VideoScenesOutput } from '../ai/index.ts'
import { isUuid } from './library.ts'
import type { StoredClip } from './schema.ts'

export const EMPTY_CLIP: StoredClip = { prompt: null, jobIds: [], pick: null, checked: false }

function clipOf(value: unknown): StoredClip {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return EMPTY_CLIP
  const v = value as Record<string, unknown>
  const jobIds = Array.isArray(v.jobIds) ? [...new Set(v.jobIds.filter(isUuid))].slice(0, VIDEO_SCENE_TAKES) : []
  const p = v.pick && typeof v.pick === 'object' ? (v.pick as Record<string, unknown>) : null
  const pick =
    p && isUuid(p.jobId) && jobIds.includes(p.jobId) && typeof p.video === 'number' && Number.isInteger(p.video) && p.video >= 0
      ? { jobId: p.jobId, video: p.video }
      : null
  return {
    prompt: typeof v.prompt === 'string' && v.prompt.trim() ? v.prompt : null,
    jobIds,
    pick,
    checked: pick !== null && v.checked === true,
  }
}

/** jsonb `clips` → danh sách clip theo vị trí cảnh (dòng hỏng → rỗng / clip trống). */
export function clipsOf(value: unknown): StoredClip[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const scenes = (value as { scenes?: unknown }).scenes
  return Array.isArray(scenes) ? scenes.map(clipOf) : []
}

/** Cắt / nối clip cho khớp `count` cảnh (clip đi theo vị trí). */
export function fitClips(clips: readonly StoredClip[], count: number): StoredClip[] {
  return Array.from({ length: count }, (_, i) => clips[i] ?? EMPTY_CLIP)
}

/** Lượt mới lên đầu (cắt còn `VIDEO_SCENE_TAKES`); `pick` trỏ lượt bị bỏ → null (kèm bỏ tick). */
export function withNewTake(clip: StoredClip, jobId: string): StoredClip {
  const jobIds = [jobId, ...clip.jobIds.filter((id) => id !== jobId)].slice(0, VIDEO_SCENE_TAKES)
  const pick = clip.pick && jobIds.includes(clip.pick.jobId) ? clip.pick : null
  return { ...clip, jobIds, pick, checked: pick ? clip.checked : false }
}

/** Mọi id job `scene` của dự án. */
export const clipJobIds = (clips: readonly StoredClip[]): string[] => [...new Set(clips.flatMap((c) => c.jobIds))]

/** Dấu clip: prompt sẽ gửi + id ảnh theo thứ tự. So với `{prompt: job.prompt, images: job.referenceAssetIds}`. */
export const clipFingerprint = (prompt: string, images: readonly string[]): string => stepFingerprint({ prompt, images })

/** Giây của job `scene`: độ dài cảnh làm tròn lên, kẹp 1…`VIDEO_SCENE_MAX_SEC`. */
export const sceneJobSeconds = (scene: { startSec: number; endSec: number }): number =>
  Math.min(VIDEO_SCENE_MAX_SEC, Math.max(1, Math.ceil(Math.round((scene.endSec - scene.startSec) * 10) / 10)))

/** jsonb `prompt_parts` → phần model trả; sai shape / lệch số cảnh hoặc số vai → null (coi như chưa ghép). */
export function promptPartsOf(value: unknown, sceneCount: number, castCount: number): VideoScenesOutput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string')
  if (typeof v.look !== 'string' || !strings(v.characters) || !strings(v.scenes)) return null
  if (v.scenes.length !== sceneCount || v.characters.length !== castCount) return null
  return { look: v.look, characters: v.characters, scenes: v.scenes }
}
