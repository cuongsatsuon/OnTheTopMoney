// Enum dùng chung giữa server và web (Consistency Conventions › Enum).
// Mỗi enum: mảng `as const` (nguồn duy nhất) + zod schema + kiểu suy ra.
// DB lưu `text` + check constraint sinh từ các mảng này.
import { z } from 'zod'

export const PLATFORMS = ['facebook', 'instagram', 'threads'] as const
export const Platform = z.enum(PLATFORMS)
export type Platform = z.infer<typeof Platform>

export const CONNECTION_STATUSES = ['active', 'expiring', 'disconnected'] as const
export const ConnectionStatus = z.enum(CONNECTION_STATUSES)
export type ConnectionStatus = z.infer<typeof ConnectionStatus>

export const CONVERSATION_STATES = ['triage', 'ai', 'handoff', 'human', 'done'] as const
export const ConversationState = z.enum(CONVERSATION_STATES)
export type ConversationState = z.infer<typeof ConversationState>

export const CONVERSATION_CHANNELS = ['dm', 'comment'] as const
export const ConversationChannel = z.enum(CONVERSATION_CHANNELS)
export type ConversationChannel = z.infer<typeof ConversationChannel>

export const MESSAGE_ORIGINS = [
  'customer',
  'app_human',
  'app_ai',
  'app_unmatched',
  'external_human',
  'system',
] as const
export const MessageOrigin = z.enum(MESSAGE_ORIGINS)
export type MessageOrigin = z.infer<typeof MessageOrigin>

export const MESSAGE_DIRECTIONS = ['inbound', 'outbound'] as const
export const MessageDirection = z.enum(MESSAGE_DIRECTIONS)
export type MessageDirection = z.infer<typeof MessageDirection>

export const MESSAGE_STATUSES = ['pending', 'sending', 'sent', 'delivered', 'read', 'failed'] as const
export const MessageStatus = z.enum(MESSAGE_STATUSES)
export type MessageStatus = z.infer<typeof MessageStatus>

export const MESSAGE_DELIVERIES = ['dm', 'public_reply', 'private_reply'] as const
export const MessageDelivery = z.enum(MESSAGE_DELIVERIES)
export type MessageDelivery = z.infer<typeof MessageDelivery>

export const HANDOFF_KINDS = ['transient', 'sticky'] as const
export const HandoffKind = z.enum(HANDOFF_KINDS)
export type HandoffKind = z.infer<typeof HandoffKind>

// AD-9: ba loại — không áp dụng / tạm đóng (transient) / chủ ý (sticky).
export const HANDOFF_REASONS = [
  'AI_OFF',
  'CHANNEL_OFF',
  'CONFIG_MISSING',
  'OUTSIDE_HOURS',
  'OPENAI_KEY_UNAVAILABLE',
  'AI_BUDGET_EXCEEDED',
  'AI_PROVIDER_ERROR',
  'KEYWORD',
  'CUSTOMER_ASKED_HUMAN',
  'AI_UNCERTAIN',
  'AI_POLICY_BLOCKED',
  'NON_TEXT_MESSAGE',
  'OUTSIDE_24H',
  // Story 5.5 (review): người khác bình luận trong luồng AI đang trả lời — AI không trả lời họ, chuyển chủ shop.
  'OTHER_COMMENTER',
  // Story 5.6: tin AI không tới được khách vì lỗi phía gửi (khác cửa sổ gửi) — trước dùng chung `AI_PROVIDER_ERROR`.
  'AI_SEND_FAILED',
] as const
export const HandoffReason = z.enum(HANDOFF_REASONS)
export type HandoffReason = z.infer<typeof HandoffReason>

/**
 * Loại của từng lý do (AD-9) — bảng DUY NHẤT: `not_applicable` → `human` (không vào handoff); `transient` → `handoff`
 * tạm đóng (khắc phục xong thì tin khách kế tiếp đưa về `ai` — Story 5.6); `sticky` → `handoff` chủ ý. Thử AI (5.3),
 * lượt chạy thật (5.4) và khôi phục (5.6) cùng đọc bảng này.
 */
export const HANDOFF_REASON_KIND: Record<HandoffReason, HandoffKind | 'not_applicable'> = {
  AI_OFF: 'not_applicable',
  CHANNEL_OFF: 'not_applicable',
  CONFIG_MISSING: 'not_applicable',
  OUTSIDE_HOURS: 'transient',
  OPENAI_KEY_UNAVAILABLE: 'transient',
  AI_BUDGET_EXCEEDED: 'transient',
  AI_PROVIDER_ERROR: 'transient',
  KEYWORD: 'sticky',
  CUSTOMER_ASKED_HUMAN: 'sticky',
  AI_UNCERTAIN: 'sticky',
  AI_POLICY_BLOCKED: 'sticky',
  NON_TEXT_MESSAGE: 'sticky',
  OUTSIDE_24H: 'sticky',
  OTHER_COMMENTER: 'sticky',
  // Sticky: cổng không biết sự cố gửi đã hết chưa, tin `SEND_UNKNOWN` có thể đã tới khách (Story 5.6).
  AI_SEND_FAILED: 'sticky',
}

export const STATE_CHANGE_REASONS = [
  ...HANDOFF_REASONS,
  'HUMAN_REPLIED',
  'TAKEOVER',
  'AI_REENABLED',
  'MARKED_DONE',
  'GATE_OPEN',
] as const
export const StateChangeReason = z.enum(STATE_CHANGE_REASONS)
export type StateChangeReason = z.infer<typeof StateChangeReason>

// FE hiển thị: Mới, Đang tư vấn, Chốt đơn, Khách quen, Khiếu nại.
export const CONTACT_STAGES = ['new', 'consulting', 'ordered', 'loyal', 'complaint'] as const
export const ContactStage = z.enum(CONTACT_STAGES)
export type ContactStage = z.infer<typeof ContactStage>

export const AUTOREPLY_CHANNELS = ['messenger', 'ig_direct', 'comment_public', 'comment_private'] as const
export const AutoreplyChannel = z.enum(AUTOREPLY_CHANNELS)
export type AutoreplyChannel = z.infer<typeof AutoreplyChannel>

export const POST_TARGET_STATUSES = [
  'planned',
  'draft',
  'pending_approval',
  'scheduled',
  'publishing',
  'published',
  'failed',
  'cancelled',
] as const
export const PostTargetStatus = z.enum(POST_TARGET_STATUSES)
export type PostTargetStatus = z.infer<typeof PostTargetStatus>

// AD-13: bài thủ công (Soạn bài, 1 post : n target) hoặc slot chiến dịch (1 post : 1 target, Epic 7).
export const POST_SOURCES = ['manual', 'campaign'] as const
export const PostSource = z.enum(POST_SOURCES)
export type PostSource = z.infer<typeof PostSource>

// AD-14: ảnh bài do chủ shop tải lên (Story 6.1) hoặc AI sinh (Story 6.3).
export const MEDIA_ASSET_SOURCES = ['upload', 'ai'] as const
export const MediaAssetSource = z.enum(MEDIA_ASSET_SOURCES)
export type MediaAssetSource = z.infer<typeof MediaAssetSource>

// Story 6.3: ô ảnh AI đang sinh (`pending`), đã có file (`ready`) hoặc không tạo được (`failed`). Ảnh tải lên luôn `ready`.
export const MEDIA_ASSET_STATUSES = ['pending', 'ready', 'failed'] as const
export const MediaAssetStatus = z.enum(MEDIA_ASSET_STATUSES)
export type MediaAssetStatus = z.infer<typeof MediaAssetStatus>

// Khởi điểm; story Lịch/Chiến dịch có thể bổ sung.
export const CANCEL_REASONS = [
  'USER_DELETED',
  'USER_REJECTED',
  'CAMPAIGN_DELETED',
  'MISSED_WHILE_PAUSED',
  'PAGE_REMOVED',
  'PAGE_LEFT_GROUP',
] as const
export const CancelReason = z.enum(CANCEL_REASONS)
export type CancelReason = z.infer<typeof CancelReason>

export const CAMPAIGN_STATUSES = ['draft', 'running', 'paused', 'done'] as const
export const CampaignStatus = z.enum(CAMPAIGN_STATUSES)
export type CampaignStatus = z.infer<typeof CampaignStatus>

export const CAMPAIGN_MODES = ['review', 'auto'] as const
export const CampaignMode = z.enum(CAMPAIGN_MODES)
export type CampaignMode = z.infer<typeof CampaignMode>

// Story 7.1: mục tiêu chiến dịch (bước 1 wizard) — AI chọn chủ đề và giọng bài theo mục tiêu.
export const CAMPAIGN_GOALS = ['engage', 'follow', 'sell', 'launch'] as const
export const CampaignGoal = z.enum(CAMPAIGN_GOALS)
export type CampaignGoal = z.infer<typeof CampaignGoal>

// Story 7.1: tần suất đăng của một trang trong chiến dịch (3 bài/tuần, 1–3 bài/ngày).
export const CAMPAIGN_FREQUENCIES = ['3_per_week', '1_per_day', '2_per_day', '3_per_day'] as const
export const CampaignFrequency = z.enum(CAMPAIGN_FREQUENCIES)
export type CampaignFrequency = z.infer<typeof CampaignFrequency>

export const PAUSE_REASONS = [
  'PAGE_DISCONNECTED',
  'AI_BUDGET_EXCEEDED',
  'PUBLISH_FAILURES',
  'CONFIG_MISSING',
  'MANUAL',
  // Story 7.6: khoá OpenAI chưa dùng được (chưa nhập / bị từ chối / chưa cấu hình mã hoá) lúc lượt sinh cần AI.
  'OPENAI_KEY_UNAVAILABLE',
] as const
export const PauseReason = z.enum(PAUSE_REASONS)
export type PauseReason = z.infer<typeof PauseReason>

export const AI_FEATURES = [
  'autoreply',
  'autoreply_test',
  'inbox_suggest',
  'compose_caption',
  'campaign_generate',
  'brand_sample',
  'image_generate',
  'contact_summary',
  // Story 6.7: AI viết lại mô tả ảnh ở Soạn bài (model chữ).
  'image_prompt',
  // Story 10.1: "AI viết prompt" ở Xưởng video (model chữ, prompt video tiếng Anh).
  'studio_prompt',
  // Story 10.2: "AI viết kịch bản" ở Xưởng video (model chữ, kịch bản tiếng Việt có danh sách cảnh).
  'studio_script',
  // Story 10.3: "AI viết cốt truyện" ở dự án video (model chữ, cốt truyện + dàn vai tiếng Việt).
  'studio_story',
] as const
export const AiFeature = z.enum(AI_FEATURES)
export type AiFeature = z.infer<typeof AiFeature>

export const KNOWLEDGE_STATUSES = ['processing', 'ready', 'failed', 'too_large'] as const
export const KnowledgeStatus = z.enum(KNOWLEDGE_STATUSES)
export type KnowledgeStatus = z.infer<typeof KnowledgeStatus>

export const WEBHOOK_HEALTH_STATUSES = ['waiting_first', 'ok', 'stalled'] as const
export const WebhookHealthStatus = z.enum(WEBHOOK_HEALTH_STATUSES)
export type WebhookHealthStatus = z.infer<typeof WebhookHealthStatus>

// AD-4: sức khoẻ webhook tính riêng cho `meta` (FB/IG) và `threads`.
export const WEBHOOK_PRODUCTS = ['meta', 'threads'] as const
export const WebhookProduct = z.enum(WEBHOOK_PRODUCTS)
export type WebhookProduct = z.infer<typeof WebhookProduct>

export const WEBHOOK_EVENT_STATUSES = ['received', 'routed', 'ignored', 'failed'] as const
export const WebhookEventStatus = z.enum(WEBHOOK_EVENT_STATUSES)
export type WebhookEventStatus = z.infer<typeof WebhookEventStatus>

export const CONFIG_OWNER_TYPES = ['group', 'page'] as const
export const ConfigOwnerType = z.enum(CONFIG_OWNER_TYPES)
export type ConfigOwnerType = z.infer<typeof ConfigOwnerType>

// AD-8: loại cấu hình kế thừa Nhóm→Trang. `brand` đăng ký ở Story 3.2/3.3; `autoreply` (cấu hình AI) ở Story 5.1.
// Dùng chung một luật kế thừa (`profiles.resolveEffective`) và một xử lý đổi nhóm (consumer `events.profiles`).
export const CONFIG_KINDS = ['brand', 'autoreply'] as const
export const ConfigKind = z.enum(CONFIG_KINDS)
export type ConfigKind = z.infer<typeof ConfigKind>

export const DELETION_SCOPES = ['page', 'contact', 'all'] as const
export const DeletionScope = z.enum(DELETION_SCOPES)
export type DeletionScope = z.infer<typeof DeletionScope>

export const DELETION_STATUSES = ['pending', 'processing', 'completed'] as const
export const DeletionStatus = z.enum(DELETION_STATUSES)
export type DeletionStatus = z.infer<typeof DeletionStatus>

// AD-22, Story 9.1: nguồn của yêu cầu xoá — callback Meta (gỡ app / xin xoá dữ liệu) hoặc thao tác tay của chủ shop (9.2).
// Story 9.2: `page_removed` — cron `privacy.removed_pages` cho trang gỡ quá 30 ngày.
// Story 9.4: `threads_uninstall` / `threads_delete` — callback gỡ app / xoá dữ liệu của Threads app (app Meta riêng).
export const DELETION_SOURCES = ['meta_deauthorize', 'meta_data_deletion', 'manual', 'page_removed', 'threads_uninstall', 'threads_delete'] as const
export const DeletionSource = z.enum(DELETION_SOURCES)
export type DeletionSource = z.infer<typeof DeletionSource>
/** Nguồn đến từ callback `signed_request` (Meta App hoặc Threads app). */
export type CallbackDeletionSource = Extract<DeletionSource, 'meta_deauthorize' | 'meta_data_deletion' | 'threads_uninstall' | 'threads_delete'>
