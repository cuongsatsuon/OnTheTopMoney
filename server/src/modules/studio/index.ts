// Module `studio` (Story 10.1 / 10.3, AD-1, AD-25): Xưởng video — sở hữu `video_jobs`, `video_projects`. Public API chỉ
// export từ file này.
// Khu riêng, KHÔNG nối vào bài đăng / chiến dịch. Gọi `content` (ảnh tham khảo, hồ sơ thương hiệu chung), `profiles` (nhận
// dạng ảnh), `ai` (cốt truyện + kịch bản + prompt video); không module nào gọi `studio` — chỉ entrypoint. Muse chỉ qua `adapters/video-studio`.
export const MODULE = 'studio'

export {
  videoJobs as videoJobsTable,
  videoProjects as videoProjectsTable,
  type StoredApprovals,
  type StoredStudioVideo,
  type VideoJobRow,
  type VideoProjectRow,
} from './schema.ts'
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
  type StudioDeps,
  type StudioPromptDeps,
} from './service.ts'
export {
  approveVideoProject,
  createProjectVideoJob,
  createVideoProject,
  deleteVideoProject,
  getVideoProject,
  keepVideoProject,
  listVideoProjects,
  patchVideoProject,
  restoreVideoProjectVersion,
  writeProjectPrompt,
  writeProjectScript,
  writeProjectStory,
  type ProjectAiDeps,
  type ProjectDeps,
} from './projects.ts'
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
