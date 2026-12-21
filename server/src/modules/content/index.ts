// Module `content` (AD-1, AD-13, AD-14 — Story 6.1): sở hữu `posts`, `post_targets`, `media_assets`,
// `post_target_media`. Public API chỉ export từ file này.
// Gọi `pages` (base), `profiles` (nhận dạng ảnh; hồ sơ hiệu lực — 6.2), `ai` (caption 6.2, ảnh 6.3), `connections` (6.4);
// được `campaigns`, `analytics` gọi (bảng mũi tên AD-1).
// Story 9.2: `handleContentPurge` — xoá bài / ảnh của trang khi xoá dữ liệu theo yêu cầu (`scope=page|all`).
export const MODULE = 'content'

export { handleContentPurge, type ContentPurgeDeps, type ContentPurgeResult } from './purge.ts'

// Bài + đích từng trang: một cửa tạo (AD-13), sửa nháp, đọc.
export { createPost, getPost, updateDraftPost, type CreateManualPostInput, type CreatePostInput, type CreateSlotPostInput } from './posts.ts'
// Luật nền tảng phía server (cùng bảng `packages/shared` với FE) — gọi trước mọi chuyển tới `scheduled`.
export { assertPublishable } from './publishable.ts'
// Lên lịch và đăng (Story 6.4, AD-13): chuyển trạng thái do chủ shop bấm; job `publish.target`; cron `content.requeue`.
export { lockDailyLimits, transitionPostTargets, transitionTarget, type TargetTransition, type TransitionDeps } from './transitions.ts'
export {
  CONTAINER_POLL_MAX,
  CONTAINER_POLL_MS,
  PUBLISH_RATE_DEFER_MAX_MS,
  PublishRetryableError,
  handlePublishJob,
  parsePublishJobData,
  publishTarget,
  type PublishDeps,
  type PublishOutcome,
} from './publish.ts'
// Lịch nội dung (Story 6.5, AD-18): target theo `scheduled_at` trong một khoảng.
export { calendarTitle, listCalendar, type CalendarRange } from './calendar.ts'
// "Tạo bài tương tự" (Story 8.4): ý tưởng tóm từ caption đã đăng — thuần, không gọi AI.
export { SIMILAR_IDEA_MAX, similarIdea } from './similar.ts'
export { PUBLISHING_STUCK_MS, REQUEUE_OVERDUE_MS, requeueTargets, type RequeueDeps, type RequeueResult } from './requeue.ts'
// Ảnh bài (AD-14): kiểm bytes trước khi tải lên kho công khai, ghi `media_assets` sau.
// Story 7.7: ảnh sản phẩm của chiến dịch — kiểm ảnh tải lên (khoá `FOR KEY SHARE`) và đọc DTO theo id.
export {
  POST_IMAGE_VALIDATION,
  lockUploadedImage,
  recordMediaAsset,
  toGeneratedImageDto,
  toMediaAssetDto,
  uploadedImagesById,
  validatePostImage,
  type UploadedImageProblem,
} from './media.ts'
// Viết caption bằng AI theo hồ sơ từng trang (Story 6.2) — chạy trong request, không lưu bài.
export {
  AI_STOP_CODES,
  COMPOSE_CONCURRENCY,
  COMPOSE_IMAGE_VALIDATION,
  composeCaptionForPage,
  composeCaptions,
  type ComposeBrief,
  type ComposeDeps,
} from './compose.ts'
// AI viết mô tả ảnh (Story 6.7) — chạy trong request; hồ sơ thương hiệu chung của các trang đích (tông màu ảnh).
export { commonBrandProfile, writeImageDescription, type ImagePromptDeps } from './image-prompt.ts'
// Slot chiến dịch (Story 7.2, AD-13, AD-15): tạo / dọn slot theo kế hoạch của `campaigns`, sinh caption + ảnh, đọc xem trước.
// Story 7.4: lease khi sinh, cửa sổ cuốn chiếu (`listSlotsToGenerate({until})`), hàng đợi "Bài chờ duyệt", nháp kẹt.
// Story 8.5: `countPendingSlots` — số bài chờ duyệt cho Tổng quan. Story 7.7: ảnh sản phẩm làm ảnh tham khảo của ô ảnh
// slot (`referenceAssetId`), làm lại ảnh bài xem trước khi nháp đổi ảnh sản phẩm (`refreshSlotImages`).
export {
  SLOT_GENERATE_LEASE_MS,
  SlotGenerateRetryableError,
  ensureCampaignSlots,
  failSlot,
  generateSlot,
  getCampaignSlot,
  listCampaignSlots,
  countPendingSlots,
  listPendingSlots,
  listSlotsToGenerate,
  pruneCampaignSlots,
  refreshSlotImages,
  slotCampaignOf,
  slotImagePrompt,
  staleSlotCampaigns,
  type SlotGenerateDeps,
  type SlotGenerateOptions,
  type SlotOutcome,
  type SlotPlan,
} from './slots.ts'
// Story 7.8: kế hoạch nội dung (brief từng slot) lên theo lô trước khi viết — `campaigns` truyền ngữ cảnh chiến dịch.
export { PLAN_CONCURRENCY, planCampaignSlots, type CampaignPlanRequest, type PlanSlotsResult } from './slot-plans.ts'
// "Tự đăng" (Story 7.3 / 7.4): duyệt luôn bài chờ duyệt không mã lỗi của chiến dịch.
export { autoApproveCampaignSlots, type AutoApproveOutcome } from './slots-approve.ts'
// "Bắt đầu chiến dịch" (Story 7.3): tạo phần slot còn lại, bỏ `held` bài xem trước ("Tự đăng" → duyệt); tiến độ cho read-model.
export { startCampaignSlots, type StartSlotsResult } from './slots-start.ts'
// Story 7.6: chuỗi lỗi đăng theo thứ tự thật của bài (không theo thứ tự xử lý sự kiện).
export { campaignProgress, failedAfterPublish, publishedAfter, type CampaignProgress } from './slots-progress.ts'
// Tạm dừng / tiếp tục / xoá chiến dịch (Story 7.5): giữ, thả (bài lỡ giờ → `MISSED_WHILE_PAUSED`), huỷ hàng loạt slot;
// đếm slot còn mở cho cron hoàn tất.
export {
  cancelCampaignTargets,
  cancelPageTargets,
  clearCampaignHolds,
  heldCampaignIds,
  holdCampaignTargets,
  openCampaignSlots,
  releaseCampaignTargets,
  type CancelCampaignResult,
  type ReleaseResult,
} from './slots-hold.ts'
// Story 7.6: consumer `events.content` — gỡ trang (`page.removed`) huỷ bài chưa đăng của trang đó (`PAGE_REMOVED`).
export { handleContentEvent, type ContentEventDeps, type ContentEventResult } from './events.ts'
// Sinh ảnh AI (Story 6.3, AD-14): yêu cầu 4 ô + job `content.image.generate`; cron dọn ảnh không gắn bài. Story 6.6: ảnh
// tham khảo (`referenceId`, Images API edits). Story 10.4: `requestPromptImages` — ô ảnh từ prompt dựng sẵn (ảnh nhân vật
// Xưởng video), cỡ ảnh theo payload. Story 10.5: tối đa `PROMPT_IMAGE_REFS_MAX` ảnh tham khảo một ô (storyboard).
export {
  ImageGenerateRetryableError,
  PROMPT_IMAGE_REFS_MAX,
  REFERENCE_VALIDATION,
  failStuckSlotImages,
  generateImageAsset,
  handleImageGenerateJob,
  listGeneratedImages,
  requestImageGeneration,
  requestPromptImages,
  type ImageGenerateDeps,
  type ImageGenerateOutcome,
  type PromptImagesInput,
  type RequestImagesDeps,
} from './images.ts'
export { MEDIA_GC_AFTER_MS, MEDIA_GC_BATCH, gcOrphanMedia, type MediaGcDeps, type MediaGcResult } from './media-gc.ts'
// Story 8.1 (AD-17): bài đã đăng có id nền tảng trong cửa sổ — `analytics` kéo số liệu theo danh sách này. Story 8.2:
// bài đã đăng trong kỳ + chi tiết bài tốt nhất cho màn Hiệu suất.
export {
  METRIC_TARGETS_MAX,
  PUBLISHED_IN_RANGE_MAX,
  describePublishedTargets,
  listMetricTargets,
  listPublishedInRange,
  type MetricTarget,
  type PublishedRef,
  type PublishedTargetInfo,
} from './metrics-targets.ts'

// Tổng quan (Story 8.5): bài đăng lỗi + bài sắp đăng gom theo bài (read-model `app/read-models/overview.ts`).
export { listFailedPosts, listUpcomingPosts, type OverviewPostsInput } from './overview.ts'

/** Chỉ để `analytics` khai khoá ngoại `post_metrics.post_target_id` (Drizzle cần đối tượng bảng); không truy vấn trực tiếp. */
export { postTargets as postTargetsTable } from './schema.ts'
/** Chỉ để `campaigns` khai khoá ngoại `campaigns.product_image_id` (Story 7.7); không truy vấn trực tiếp. */
export { mediaAssets as mediaAssetsTable } from './schema.ts'

// Story 9.3: tra public_id còn dòng `media_assets` (lượt dọn file mồ côi).
export { referencedMediaFiles } from './file-refs.ts'
