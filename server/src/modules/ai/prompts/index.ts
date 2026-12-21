// Mẫu prompt dùng chung của module `ai` (AD-7). Export qua `ai/index.ts`.
export {
  CAPTION_MAX_OUTPUT_TOKENS,
  EMOJI_GUIDE,
  brandFactLines,
  buildCaptionPrompt,
  captionGuardLines,
  captionInput,
  captionInstructions,
  formalityGuide,
  type CaptionBrand,
} from './caption.ts'
export {
  COMPOSE_MAX_OUTPUT_TOKENS,
  CAPTION_HASHTAG_LIMIT,
  COMPOSE_RECENT_MAX,
  brandHashtagsFor,
  buildComposePrompt,
  composeInput,
  finalizeCaptionHashtags,
  composeInstructions,
  type ComposeContext,
  type ComposePlan,
} from './compose.ts'
export {
  CAMPAIGN_PLAN_FIELD_MAX,
  CAMPAIGN_PLAN_HISTORY_MAX,
  FORMAT_GUIDE,
  buildCampaignPlanPrompt,
  campaignPlanInput,
  campaignPlanInstructions,
  campaignPlanMaxOutputTokens,
  campaignPlanOutputSchema,
  parseCampaignPlanOutput,
  type CampaignPlanContext,
  type CampaignPlanHistoryItem,
  type CampaignPlanItem,
  type CampaignPlanSlot,
} from './campaign-plan.ts'
export {
  REPLY_MAX_OUTPUT_TOKENS,
  buildReplyPrompt,
  replyInput,
  replyInstructions,
  retryNote,
  type ReplyBrand,
  type ReplyContext,
  type ReplyTurn,
} from './reply.ts'
export {
  CONTACT_SUMMARY_MAX_OUTPUT_TOKENS,
  buildContactSummaryPrompt,
  contactSummaryInput,
  contactSummaryInstructions,
  type ContactSummaryTurn,
} from './contact-summary.ts'
export {
  AUTOREPLY_DUAL_MAX_OUTPUT_TOKENS,
  AUTOREPLY_MAX_OUTPUT_TOKENS,
  AUTOREPLY_MODEL_REASONS,
  autoreplyInput,
  autoreplyInstructions,
  autoreplyOutputSchema,
  buildAutoreplyPrompt,
  isDualReply,
  type AutoreplyKnowledgeEntry,
  type AutoreplyModelReason,
  type AutoreplyPromptContext,
} from './autoreply.ts'
export {
  IMAGE_DESCRIPTION_MAX_OUTPUT_TOKENS,
  IMAGE_NO_FAKE_UI,
  buildImageDescriptionPrompt,
  buildImagePrompt,
  buildReferenceImagePrompt,
  cleanImageDescription,
  imageBriefCaption,
  imageDescriptionInput,
  imageDescriptionInstructions,
  type ImageDescriptionContext,
  type ImagePromptInput,
  type ReferenceImagePromptInput,
} from './image.ts'
// Story 10.1 / 10.2 / 10.3: Xưởng video — cốt truyện (`studio_story`), kịch bản (`studio_script`), dịch cảnh + ghép prompt
// Muse (`studio_prompt`), prompt gửi Muse.
export {
  VIDEO_NO_MUSIC,
  VIDEO_NO_SPEECH,
  VIDEO_NO_TEXT,
  VIDEO_OPENING_FRAME_LINE,
  VIDEO_PRESERVE_PRODUCT,
  VIDEO_PROMPT_MAX_OUTPUT_TOKENS,
  VIDEO_SCENES_FIELD_MAX,
  VIDEO_VIETNAMESE_SPEECH,
  assembleMusePrompt,
  buildMuseVideoPrompt,
  buildVideoScenesPrompt,
  parseVideoScenesOutput,
  videoScenesInput,
  videoScenesInstructions,
  videoFormatLook,
  videoScenesOutputSchema,
  type AssembleMusePromptInput,
  type MuseVideoPromptInput,
  type VideoBrand,
  type VideoScenesContext,
  type VideoScenesOutput,
} from './video.ts'
export {
  VIDEO_REVISE_RULE,
  VIDEO_SCRIPT_MAX_OUTPUT_TOKENS,
  buildVideoScriptPrompt,
  parseVideoScriptOutput,
  videoScriptInput,
  videoScriptInstructions,
  videoScriptOutputSchema,
  type VideoScriptContext,
} from './video-script.ts'
export {
  VIDEO_STORY_MAX_OUTPUT_TOKENS,
  buildVideoStoryPrompt,
  parseVideoStoryOutput,
  videoStoryInput,
  videoStoryInstructions,
  videoStoryOutputSchema,
  type VideoStoryContext,
} from './video-story.ts'
// Story 10.4: ảnh nhân vật thư viện Xưởng video — chân dung chính + góc phụ từ chân dung (thuần, không gọi model chữ).
export {
  CHARACTER_DEFAULT_ETHNICITY,
  CHARACTER_IMAGE_SIZE,
  CHARACTER_PORTRAIT_OPENING,
  CHARACTER_SAME_PERSON,
  CHARACTER_STUDIO_RULES,
  buildCharacterAnglePrompt,
  buildCharacterPortraitPrompt,
} from './character.ts'
// Story 10.5: ảnh khung storyboard Xưởng video — tạo khung từ mô tả cảnh + ảnh tham khảo, sửa khung (thuần, không model chữ).
export {
  FRAME_EDIT_KEEP,
  FRAME_IMAGE_SIZE,
  FRAME_NO_TEXT,
  buildStoryboardEditPrompt,
  buildStoryboardFramePrompt,
  type FrameRef,
  type StoryboardEditInput,
  type StoryboardFrameInput,
} from './storyboard.ts'
