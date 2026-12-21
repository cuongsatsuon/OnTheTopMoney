// Module `studio` (Story 10.1 / 10.3 / 10.4 / 10.5 / 10.6, AD-1, AD-25): Xưởng video — sở hữu `video_jobs`, `video_projects`,
// `studio_characters`, `studio_product_sets` (thư viện nhân vật + bộ ảnh sản phẩm, Story 10.4). Public API chỉ export từ
// file này.
// Khu riêng, KHÔNG nối vào bài đăng / chiến dịch. Gọi `content` (ảnh tham khảo, hồ sơ thương hiệu chung), `profiles` (nhận
// dạng ảnh), `ai` (cốt truyện + kịch bản + prompt video); không module nào gọi `studio` — chỉ entrypoint. Muse chỉ qua `adapters/video-studio`.
export const MODULE = 'studio'

export {
  studioCharacters as studioCharactersTable,
  studioProductSets as studioProductSetsTable,
  videoJobs as videoJobsTable,
  videoProjects as videoProjectsTable,
  type StoredApprovals,
  type StoredClip,
  type StoredFrame,
  type StoredMontageClip,
  type StoredStudioVideo,
  type StudioCharacterRow,
  type StudioProductSetRow,
  type VideoJobRow,
  type VideoProjectRow,
} from './schema.ts'
// Story 10.4: thư viện nhân vật (5 góc, phương án chân dung, đồng ý ảnh thật) + bộ ảnh sản phẩm thật.
export {
  CONSENT_REQUIRED,
  PRODUCT_PHOTO_REQUIRED,
  createStudioCharacter,
  createStudioProductSet,
  deleteStudioCharacter,
  deleteStudioProductSet,
  generateCharacterAngles,
  generateCharacterPortraits,
  getStudioCharacter,
  getStudioProductSet,
  listStudioCharacters,
  listStudioProductSets,
  patchStudioCharacter,
  patchStudioProductSet,
  type LibraryDeps,
  type LibraryImageDeps,
} from './library.ts'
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
// Story 10.5: storyboard — tạo / sửa / chọn khung đầu từng cảnh (ảnh AI qua `content.requestPromptImages`).
export { editStoryboardFrame, generateStoryboardFrames, pickStoryboardFrame, type StoryboardImageDeps } from './storyboard.ts'
// Story 10.6: video từng cảnh rồi ghép — clip mỗi cảnh (job `scene`), chọn / sửa prompt / tick, ghép (job `montage`).
export { checkSceneClip, createMontage, createSceneClips, pickSceneClip, setSceneClipPrompt } from './clips.ts'
export {
  CONCAT_DEADLINE_MS,
  ConcatRetry,
  GenerateRetry,
  GENERATE_DEADLINE_MS,
  MONTAGE_SIZE,
  MUSE_WAIT_SEC,
  REFERENCE_MAX_SIDE,
  generateFailureCode,
  handleConcatJob,
  handleGenerateJob,
  studioKeptImageIds,
  sweepStaleVideoJobs,
  type GenerateOutcome,
  type StudioJobDeps,
} from './jobs.ts'
