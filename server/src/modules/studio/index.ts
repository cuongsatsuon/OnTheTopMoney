// Module `studio` (Story 10.1, AD-1, AD-25): Xưởng video — sở hữu `video_jobs`. Public API chỉ export từ file này.
// Khu riêng, KHÔNG nối vào bài đăng / chiến dịch. Gọi `content` (ảnh tham khảo, hồ sơ thương hiệu chung), `profiles` (nhận
// dạng ảnh), `ai` (kịch bản + prompt video); không module nào gọi `studio` — chỉ entrypoint. Muse chỉ qua `adapters/video-studio`.
export const MODULE = 'studio'

export { videoJobs as videoJobsTable, type StoredStudioVideo, type VideoJobRow } from './schema.ts'
export {
  STUDIO_REFERENCE_MISMATCH,
  STUDIO_REFERENCE_MISSING,
  VIDEO_QUEUED_STALE_MS,
  VIDEO_RUNNING_STALE_MS,
  confirmMuseLogin,
  createVideoJob,
  deleteVideoJob,
  getStudioStatus,
  isStaleVideoJob,
  listVideoJobs,
  logoutMuse,
  startMuseLogin,
  studioFailure,
  toVideoJobDto,
  writeVideoPrompt,
  writeVideoScript,
  type StudioDeps,
  type StudioPromptDeps,
} from './service.ts'
export {
  GENERATE_DEADLINE_MS,
  MUSE_WAIT_SEC,
  REFERENCE_MAX_SIDE,
  generateFailureCode,
  handleGenerateJob,
  studioReferenceImageIds,
  sweepStaleVideoJobs,
  type GenerateOutcome,
  type StudioJobDeps,
} from './jobs.ts'
