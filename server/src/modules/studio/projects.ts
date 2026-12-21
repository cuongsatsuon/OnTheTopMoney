// Dự án video (Story 10.3, AD-25): mỗi video là một dự án lưu trên server (`video_projects`) đi qua các bước Brief →
// Cốt truyện → Kịch bản → Prompt → "Tạo nhanh 1 lần". Phần chạy trong request (không worker):
// - CRUD + lưu tự động (`PATCH` bản nháp lỏng, `revision` lệch → 409 `VERSION_CONFLICT`).
// - Duyệt = lưu dấu nội dung (`stepFingerprint`): `approved.*` chỉ đúng khi dấu đã duyệt bằng dấu hiện tại. Bước sau ghi
//   dấu bước trước lúc viết (`*_based_on`); lệch = "Bước trước đã đổi" (`stale.*`). "Giữ nguyên" chỉ đặt lại dấu, không
//   gọi AI. Không tự xoá, không tự viết lại.
// - AI viết cốt truyện (`studio_story`), kịch bản (`studio_script`), ghép prompt (`studio_prompt`); có góp ý + đã có bản →
//   sửa theo góp ý. Kiểm `revision` trước khi gọi AI và ghi bằng `UPDATE … WHERE revision = $r` — có bản lưu khác xen giữa
//   → 409, kết quả AI bị bỏ (`ai_usage` vẫn ghi). Bản cũ + bản AI vào lịch sử phiên bản (≤ 10, mới nhất trước).
// - Dựng dự án từ video 10.2 cũ (`fromJobId`), tạo video từ dự án (`createProjectVideoJob` → luồng `createVideoJob`).
// - Story 10.4: bước 3 "Nhân vật" — mỗi vai gắn một nhân vật thư viện (`character_links`). Dấu bước chứa `revision` của
//   từng nhân vật → sửa nhân vật ở thư viện tự làm dự án hết duyệt. Ảnh gửi Muse = `pickMuseImages` (bộ sản phẩm của brief
//   + chân dung các vai + ảnh brief); dấu prompt = `{kịch bản, nhân vật, id ảnh Muse}`. Prompt lấy mô tả / giọng của nhân
//   vật đã gắn (không chép ngược vào `cast` — tránh kịch bản "đã đổi" dây chuyền).
// - Story 10.5: bước 4 "Storyboard" (tuỳ chọn) — mỗi cảnh một khung (`storyboard.frames`, theo vị trí cảnh; tạo / sửa /
//   chọn ở `storyboard.ts`). Khung "cũ" khi dấu khung (`frames.ts`) lệch dấu lúc tạo; dấu bước = `{kịch bản, nhân vật, id
//   khung theo cảnh}`. Mỗi lần ghi kịch bản → cắt / nối `frames` cho khớp số cảnh. Storyboard đã duyệt → khung cảnh 1 là
//   ảnh số 1 gửi Muse (`pickMuseImages({openingFrame})`) — nằm trong dấu prompt nên duyệt / bỏ duyệt làm prompt "đã đổi".
// - Story 10.6: video từng cảnh — mỗi cảnh một clip (`clips.scenes`, theo vị trí cảnh; tạo / chọn / sửa / tick / ghép ở
//   `clips.ts`). Prompt cảnh = bản sửa tay hoặc ghép thuần từ `prompt_parts` (lưu lúc AI ghép prompt; "Ghép lại" xoá bản sửa
//   tay từng cảnh); ảnh cảnh = `pickSceneImages` (khung của cảnh khi storyboard đã duyệt). Mỗi lần ghi kịch bản → cắt / nối
//   `clips` cho khớp số cảnh. "Tạo nhanh 1 lần" chỉ cho video ≤ `VIDEO_ONE_SHOT_MAX_SEC`.
// jsonb luôn đọc lại qua schema: dòng hỏng → brief nháp mặc định, cốt truyện / kịch bản null, phiên bản hỏng bị bỏ (không
// 500). Không log nội dung brief / cốt truyện / kịch bản / góp ý / prompt.
import { randomUUID } from 'node:crypto'
import {
  VIDEO_BRIEF_DRAFT_DEFAULT,
  VIDEO_CAST_KEYS,
  VIDEO_MONTAGES_MAX,
  VIDEO_ONE_SHOT_MAX_SEC,
  VIDEO_ONE_SHOT_TOO_LONG,
  VIDEO_PROJECT_UNTITLED,
  VIDEO_PROJECTS_LIST_MAX,
  VIDEO_PROMPT_MAX,
  VIDEO_PROMPT_MIN,
  VIDEO_STORY_BEAT_MAX,
  VIDEO_STORY_LOGLINE_MAX,
  VIDEO_STORY_TITLE_MAX,
  VIDEO_VERSIONS_MAX,
  VideoBrief,
  VideoBriefDraft,
  VideoScript,
  VideoScriptDraft,
  VideoScriptVersion,
  VideoStory,
  VideoStoryDraft,
  VideoStoryVersion,
  normalizeScript,
  pickFrameRefs,
  pickMuseImages,
  pickSceneImages,
  scriptIssues,
  stepFingerprint,
  withSpeakersOnScreen,
  type FrameRefInput,
  type MuseImagePick,
  type StudioImage,
  type ApproveVideoProjectRequest,
  type BrandProfileDto,
  type CreateVideoProjectRequest,
  type KeepVideoProjectRequest,
  type PatchVideoProjectRequest,
  type RestoreVersionRequest,
  type VideoAiRequest,
  type VideoCastKey,
  type VideoCastMember,
  type VideoCharacterLinks,
  type VideoClipPick,
  type VideoJobDto,
  type VideoProjectDto,
  type VideoProjectStep,
  type VideoProjectSummary,
  type VideoSceneDraft,
  type VideoVersionSource,
} from '@ottm/shared'
import { and, desc, eq, inArray } from 'drizzle-orm'
import type { ZodError } from 'zod'
import type { DbExecutor } from '../../platform/db/index.ts'
import { AppError } from '../../platform/errors/index.ts'
import {
  assembleMusePrompt,
  assembleScenePrompt,
  buildVideoScenesPrompt,
  buildVideoScriptPrompt,
  buildVideoStoryPrompt,
  generateText,
  parseVideoScenesOutput,
  parseVideoScriptOutput,
  parseVideoStoryOutput,
  type VideoBrand,
  type VideoScenesOutput,
} from '../ai/index.ts'
import { commonBrandProfile, uploadedImagesById } from '../content/index.ts'
import { fitFrames, frameFingerprint, frameImageIds, framesOf } from './frames.ts'
import { charactersByIds, idsByKey, productSetInfo, studioImagesById, type LinkedCharacter } from './library.ts'
import { clipFingerprint, clipJobIds, clipsOf, fitClips, promptPartsOf } from './scene-clips.ts'
import { videoJobs, videoProjects, type StoredApprovals, type StoredClip, type StoredFrame, type VideoJobRow, type VideoProjectRow } from './schema.ts'
import { createVideoJob, isStaleVideoJob, toVideoJobDto, type StudioDeps, type StudioPromptDeps } from './service.ts'

/* ---------- Đọc dòng + dấu bước ---------- */

/** jsonb đọc lại qua schema — dữ liệu cũ / hỏng → null, không ném. */
function parseStored<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, value: unknown): T | null {
  if (value === null || value === undefined) return null
  const parsed = schema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** Danh sách phiên bản: phần tử hỏng bị bỏ. */
function parseVersions<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, value: unknown): T[] {
  if (!Array.isArray(value)) return []
  return value.map((v) => parseStored(schema, v)).filter((v): v is T => v !== null)
}

type StoryDraft = ReturnType<typeof VideoStoryDraft.parse>
type ScriptDraft = ReturnType<typeof VideoScriptDraft.parse>
type BriefDraft = ReturnType<typeof VideoBriefDraft.parse>
type StoryVersion = ReturnType<typeof VideoStoryVersion.parse>
type ScriptVersion = ReturnType<typeof VideoScriptVersion.parse>

interface Fingerprints {
  brief: string
  story: string
  script: string
  /** Story 10.4: `{story, links, chars: [{key, id, revision}]}`. */
  characters: string
  /** Story 10.5: `{script, characters, frames: id khung theo cảnh}`. */
  storyboard: string
  /** Story 10.4: `{script, characters, images}` — gốc của prompt. */
  prompt: string
}

/**
 * Brief đưa vào dấu: `productSetId` null (mọi brief trước 10.4) không đưa vào — dấu brief / cốt truyện / kịch bản của dự án
 * 10.3 không đổi sau khi thêm trường.
 */
function briefForFingerprint(brief: BriefDraft): Partial<BriefDraft> {
  if (brief.productSetId !== null) return brief
  const out: Partial<BriefDraft> = { ...brief }
  delete out.productSetId
  return out
}

/** Dấu từng bước: `brief`, `{brief, story}`, `{brief, story, script}`. */
function fingerprintsOf(brief: BriefDraft, story: StoryDraft | null, script: ScriptDraft | null): Pick<Fingerprints, 'brief' | 'story' | 'script'> {
  const b = briefForFingerprint(brief)
  return {
    brief: stepFingerprint(b),
    story: stepFingerprint({ brief: b, story }),
    script: stepFingerprint({ brief: b, story, script }),
  }
}

/**
 * Dữ liệu ngoài dòng dự án (Story 10.4): nhân vật đã gắn, bộ sản phẩm của brief, ảnh còn dùng được (id → url). Story 10.5:
 * trạng thái các ô khung storyboard (đang chọn + phương án).
 */
interface ProjectContext {
  characters: ReadonlyMap<string, LinkedCharacter>
  productSet: { id: string; name: string; images: Partial<Record<'front' | 'side' | 'label', string>> } | null
  images: ReadonlyMap<string, { url: string }>
  frameImages: ReadonlyMap<string, StudioImage>
  /** Story 10.6: job `scene` của các cảnh (id → dòng; job đã xoá thì không có). */
  clipJobs: ReadonlyMap<string, VideoJobRow>
  /** Story 10.6: video ghép của dự án, mới nhất trước (≤ `VIDEO_MONTAGES_MAX`). */
  montages: VideoJobRow[]
  /** Story 10.6: ảnh tham khảo của các job trên (id → url) cho DTO job. */
  jobImages: ReadonlyMap<string, { url: string }>
  now: Date
}

/** Vai → nhân vật: chỉ khoá vai hợp lệ + id uuid (dòng hỏng → bỏ phần hỏng). */
const linksOf = (value: unknown): VideoCharacterLinks => idsByKey(value, VIDEO_CAST_KEYS)

/** Bỏ link của vai không còn trong dàn vai. */
const castLinks = (links: VideoCharacterLinks, story: StoryDraft | null): VideoCharacterLinks =>
  Object.fromEntries(VIDEO_CAST_KEYS.flatMap((k) => (links[k] && story?.cast.some((c) => c.key === k) ? [[k, links[k]]] : [])))

/** Dấu bước nhân vật: cốt truyện + bảng link + `revision` từng nhân vật (đã xoá → null). */
function charactersFingerprint(storyFp: string, links: VideoCharacterLinks, characters: ReadonlyMap<string, LinkedCharacter>): string {
  const chars = VIDEO_CAST_KEYS.flatMap((key) => {
    const id = links[key]
    return id ? [{ key, id, revision: characters.get(id)?.revision ?? null }] : []
  })
  return stepFingerprint({ story: storyFp, links, chars })
}

/** Đầu vào chọn ảnh (Story 10.4 / 10.5): bộ sản phẩm, dàn vai, chân dung các vai đã gắn, ảnh còn dùng được. */
function imageInputOf(brief: BriefDraft, story: StoryDraft | null, links: VideoCharacterLinks, ctx: ProjectContext): FrameRefInput {
  const cast = story?.cast ?? []
  const portraits: Partial<Record<VideoCastKey, string | null>> = {}
  for (const c of cast) {
    const id = links[c.key]
    if (id) portraits[c.key] = ctx.characters.get(id)?.front ?? null
  }
  return { brief, productSet: ctx.productSet, cast, portraits, isReady: (assetId) => ctx.images.has(assetId) }
}

/** Một khung của storyboard (Story 10.5): khung đã lưu + ảnh tham khảo sẽ dùng + dấu khung hiện tại + "cũ" + ô đang chọn. */
export interface FrameState {
  stored: StoredFrame
  refs: MuseImagePick[]
  fp: string
  stale: boolean
  image: StudioImage | null
}

/** Một clip cảnh (Story 10.6): clip đã lưu + prompt / ảnh sẽ gửi + dấu + lượt + đã chọn / sẵn sàng / cũ / đang chạy. */
export interface ClipState {
  stored: StoredClip
  /** Prompt sẽ gửi (bản sửa tay hoặc ghép từ `prompt_parts`); null = chưa ghép prompt. */
  prompt: string | null
  images: MuseImagePick[]
  /** Dấu prompt + ảnh hiện tại (null khi chưa có prompt). */
  fp: string | null
  /** Lượt còn trong DB, mới nhất trước. */
  takes: VideoJobRow[]
  /**
   * Bản chọn hiệu lực: bản người dùng chọn (lượt còn trong DB), không có thì tự chọn video 0 của lượt `done` CŨ NHẤT còn
   * trong lượt (ổn định khi lượt mới xong sau). Chỉ bản người dùng chọn được lưu — worker không ghi dự án.
   */
  pick: VideoClipPick | null
  /** `pick` là bản tự chọn (chưa lưu). */
  pickAuto: boolean
  /** Job của `pick` hoặc null. */
  picked: VideoJobRow | null
  ready: boolean
  stale: boolean
  /** Còn lượt đang chờ / đang tạo (chưa quá hạn). */
  active: boolean
}

export interface ProjectState {
  row: VideoProjectRow
  brief: BriefDraft
  story: StoryDraft | null
  script: ScriptDraft | null
  links: VideoCharacterLinks
  storyVersions: StoryVersion[]
  scriptVersions: ScriptVersion[]
  approvals: StoredApprovals
  ctx: ProjectContext
  /** Story 10.5: đầu vào `pickFrameRefs` / `pickMuseImages`. */
  imageInput: FrameRefInput
  /** Story 10.5: một khung cho mỗi cảnh của kịch bản (chưa có kịch bản → rỗng). */
  frames: FrameState[]
  /** Story 10.6: phần model trả lúc ghép prompt (khớp số cảnh / số vai), không có → null. */
  parts: VideoScenesOutput | null
  /** Story 10.6: một clip cho mỗi cảnh của kịch bản. */
  clips: ClipState[]
  /** Story 10.6: storyboard đã duyệt (khung từng cảnh gửi cho clip của cảnh đó). */
  storyboardApproved: boolean
  museImages: MuseImagePick[]
  fp: Fingerprints
  approved: VideoProjectDto['approved']
  stale: VideoProjectDto['stale']
}

function approvalsOf(value: unknown): StoredApprovals {
  const out: StoredApprovals = {}
  if (!value || typeof value !== 'object') return out
  const v = value as Record<string, unknown>
  for (const k of ['brief', 'story', 'script', 'characters', 'storyboard'] as const) if (typeof v[k] === 'string') out[k] = v[k]
  return out
}

/** Nhân vật đã gắn, bộ sản phẩm, ảnh còn dùng được, ô khung storyboard, job clip / video ghép của một dự án. */
async function contextOf(
  db: DbExecutor,
  projectId: string,
  brief: BriefDraft,
  links: VideoCharacterLinks,
  frames: readonly StoredFrame[],
  clips: readonly StoredClip[],
): Promise<ProjectContext> {
  const now = new Date()
  const characters = await charactersByIds(db, Object.values(links))
  const productSet = await productSetInfo(db, brief.productSetId)
  const frameIds = frameImageIds(frames)
  const ids = [
    ...brief.references.map((r) => r.assetId),
    ...Object.values(productSet?.images ?? {}),
    ...[...characters.values()].flatMap((c) => (c.front ? [c.front] : [])),
    ...frames.flatMap((f) => (f.assetId ? [f.assetId] : [])),
  ]
  const jobIds = clipJobIds(clips)
  const clipRows = jobIds.length ? await db.select().from(videoJobs).where(and(inArray(videoJobs.id, jobIds), eq(videoJobs.projectId, projectId))) : []
  const montages = await db
    .select()
    .from(videoJobs)
    .where(and(eq(videoJobs.projectId, projectId), eq(videoJobs.kind, 'montage')))
    .orderBy(desc(videoJobs.createdAt), desc(videoJobs.id))
    .limit(VIDEO_MONTAGES_MAX)
  return {
    characters,
    productSet,
    images: await uploadedImagesById(db, ids),
    frameImages: await studioImagesById(db, frameIds, now),
    clipJobs: new Map(clipRows.filter((r) => r.kind === 'scene').map((r) => [r.id, r])),
    montages,
    jobImages: await uploadedImagesById(db, clipRows.flatMap((r) => r.referenceAssetIds)),
    now,
  }
}

/** Khung lưu của dòng, khớp số cảnh của kịch bản. */
const storedFramesOf = (row: Pick<VideoProjectRow, 'storyboard'>, script: ScriptDraft | null) => fitFrames(framesOf(row.storyboard), script?.scenes.length ?? 0)
/** Story 10.6: clip lưu của dòng, khớp số cảnh của kịch bản. */
const storedClipsOf = (row: Pick<VideoProjectRow, 'clips'>, script: ScriptDraft | null) => fitClips(clipsOf(row.clips), script?.scenes.length ?? 0)

/**
 * Story 10.6: trạng thái clip từng cảnh. Prompt = bản sửa tay, không có thì ghép từ `parts` (chưa ghép → null); ảnh =
 * `pickSceneImages` (khung của cảnh chỉ khi storyboard đã duyệt); `stale` = job đã chọn lệch dấu `{prompt, images}` hiện tại.
 */
function clipStatesOf(
  row: VideoProjectRow,
  brief: BriefDraft,
  story: StoryDraft | null,
  script: ScriptDraft | null,
  frames: readonly FrameState[],
  storyboardApproved: boolean,
  imageInput: FrameRefInput,
  parts: VideoScenesOutput | null,
  ctx: ProjectContext,
): ClipState[] {
  const stored = storedClipsOf(row, script)
  const scenes = script?.scenes ?? []
  const cast = story?.cast ?? []
  return scenes.map((scene, index) => {
    const clip = stored[index]!
    const frame = storyboardApproved ? (frames[index]?.stored.assetId ?? null) : null
    const images = pickSceneImages(scene, { ...imageInput, index, frame })
    const assembled = parts ? assembleScenePrompt(parts, index, { brief, script: { scenes }, cast, images }) : null
    const prompt = clip.prompt ?? assembled
    const fp = prompt ? clipFingerprint(prompt, images.map((m) => m.assetId)) : null
    const takes = clip.jobIds.flatMap((id) => {
      const job = ctx.clipJobs.get(id)
      return job ? [job] : []
    })
    const chosen = clip.pick ? (takes.find((t) => t.id === clip.pick!.jobId) ?? null) : null
    const auto = chosen ? null : ([...takes].reverse().find((t) => t.status === 'done' && t.videos[0] !== undefined) ?? null)
    const picked = chosen ?? auto
    const pick: VideoClipPick | null = chosen ? clip.pick : auto ? { jobId: auto.id, video: 0 } : null
    const ready = picked !== null && pick !== null && picked.status === 'done' && picked.videos[pick.video] !== undefined
    const stale = picked !== null && (fp === null || clipFingerprint(picked.prompt, picked.referenceAssetIds) !== fp)
    const active = takes.some((t) => (t.status === 'queued' || t.status === 'running') && !isStaleVideoJob(t, ctx.now))
    return { stored: clip, prompt, images, fp, takes, pick, pickAuto: auto !== null, picked, ready, stale, active }
  })
}

/** Dòng + ngữ cảnh → trạng thái (dấu, đã duyệt, "đã đổi", khung storyboard, ảnh Muse). */
function stateOf(row: VideoProjectRow, ctx: ProjectContext): ProjectState {
  const brief = parseStored(VideoBriefDraft, row.brief) ?? VIDEO_BRIEF_DRAFT_DEFAULT
  const story = parseStored(VideoStoryDraft, row.story)
  const script = parseStored(VideoScriptDraft, row.script)
  const links = linksOf(row.characterLinks)
  const approvals = approvalsOf(row.approvals)
  const base = fingerprintsOf(brief, story, script)
  const characters = charactersFingerprint(base.story, links, ctx.characters)
  const imageInput = imageInputOf(brief, story, links, ctx)
  const stored = storedFramesOf(row, script)
  const frames: FrameState[] = (script?.scenes ?? []).map((scene, i) => {
    const frame = stored[i]!
    const refs = pickFrameRefs(scene, imageInput)
    const fp = frameFingerprint(scene, brief.aspect, refs.map((r) => r.assetId))
    const image = frame.assetId ? (ctx.frameImages.get(frame.assetId) ?? null) : null
    return { stored: frame, refs, fp, stale: frame.assetId !== null && frame.basedOn !== fp, image }
  })
  const storyboard = stepFingerprint({ script: base.script, characters, frames: frames.map((f) => f.stored.assetId) })
  const anyFrameStale = frames.some((f) => f.stale)
  const storyboardApproved = script !== null && approvals.storyboard === storyboard && !anyFrameStale
  // Storyboard đã duyệt → khung cảnh 1 là ảnh số 1 gửi Muse (khi còn `ready`).
  const openingFrame = storyboardApproved ? (frames[0]?.stored.assetId ?? null) : null
  const museImages = pickMuseImages({ ...imageInput, openingFrame })
  const parts = script ? promptPartsOf(row.promptParts, script.scenes.length, story?.cast.length ?? 0) : null
  const clips = clipStatesOf(row, brief, story, script, frames, storyboardApproved, imageInput, parts, ctx)
  const fp: Fingerprints = {
    ...base,
    characters,
    storyboard,
    prompt: stepFingerprint({ script: base.script, characters, images: museImages.map((m) => m.assetId) }),
  }
  return {
    row,
    brief,
    story,
    script,
    links,
    storyVersions: parseVersions(VideoStoryVersion, row.storyVersions),
    scriptVersions: parseVersions(VideoScriptVersion, row.scriptVersions),
    approvals,
    ctx,
    imageInput,
    frames,
    parts,
    clips,
    storyboardApproved,
    museImages,
    fp,
    approved: {
      brief: approvals.brief === fp.brief,
      story: story !== null && approvals.story === fp.story,
      script: script !== null && approvals.script === fp.script,
      characters: story !== null && approvals.characters === fp.characters,
      storyboard: storyboardApproved,
    },
    stale: {
      story: story !== null && row.storyBasedOn !== fp.brief,
      script: script !== null && row.scriptBasedOn !== fp.story,
      characters: row.charactersBasedOn !== null && row.charactersBasedOn !== fp.story,
      storyboard: anyFrameStale,
      prompt: row.prompt !== null && row.promptBasedOn !== fp.prompt,
    },
  }
}

/** Dòng → trạng thái đầy đủ (đọc nhân vật, bộ sản phẩm, ảnh). `storyboard.ts` dùng. */
export async function stateOfRow(db: DbExecutor, row: VideoProjectRow): Promise<ProjectState> {
  const brief = parseStored(VideoBriefDraft, row.brief) ?? VIDEO_BRIEF_DRAFT_DEFAULT
  const script = parseStored(VideoScriptDraft, row.script)
  return stateOf(row, await contextOf(db, row.id, brief, linksOf(row.characterLinks), storedFramesOf(row, script), storedClipsOf(row, script)))
}

const titleOf = (brief: BriefDraft, story: StoryDraft | null) => story?.title.trim() || brief.productName.trim() || VIDEO_PROJECT_UNTITLED

function toDto(state: ProjectState): VideoProjectDto {
  const { row, ctx } = state
  const museImageDto = (m: MuseImagePick) => ({ assetId: m.assetId, url: ctx.images.get(m.assetId)?.url ?? null, label: m.label })
  return {
    id: row.id,
    title: titleOf(state.brief, state.story),
    brief: state.brief,
    story: state.story,
    script: state.script,
    prompt: row.prompt,
    promptManual: row.promptManual,
    references: state.brief.references.map((r) => ({ assetId: r.assetId, url: ctx.images.get(r.assetId)?.url ?? null })),
    characterLinks: state.links,
    museImages: state.museImages.map(museImageDto),
    storyboard: {
      frames: state.frames.map((f, index) => ({
        index,
        image: f.image,
        candidates: f.stored.candidates.map((id) => ctx.frameImages.get(id)).filter((i): i is StudioImage => i !== undefined),
        stale: f.stale,
        refs: f.refs.map(museImageDto),
      })),
    },
    clips: {
      scenes: state.clips.map((c, index) => ({
        index,
        prompt: c.prompt,
        promptManual: c.stored.prompt !== null,
        images: c.images.map(museImageDto),
        takes: c.takes.map((t) => toVideoJobDto(t, ctx.now, ctx.jobImages)),
        pick: c.pick,
        checked: c.pick !== null && !c.pickAuto && c.stored.checked,
        stale: c.stale,
        ready: c.ready,
      })),
      montages: ctx.montages.map((m) => toVideoJobDto(m, ctx.now)),
    },
    revision: row.revision,
    approved: state.approved,
    stale: state.stale,
    storyVersions: state.storyVersions,
    scriptVersions: state.scriptVersions,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function dtoOf(db: DbExecutor, row: VideoProjectRow): Promise<VideoProjectDto> {
  return toDto(await stateOfRow(db, row))
}

/* ---------- Lỗi ---------- */

const notFound = () => new AppError('NOT_FOUND', 404, { message: 'Dự án không còn' })
export const projectConflict = () => new AppError('VERSION_CONFLICT', 409, { message: 'Dự án vừa đổi ở nơi khác — tải lại' })
const conflict = projectConflict
export const invalid = (path: (string | number)[], message: string) => new AppError('VALIDATION_FAILED', 400, { message, details: [{ path, message }] })
export const invalidMany = (details: { path: (string | number)[]; message: string }[]) =>
  new AppError('VALIDATION_FAILED', 400, { message: details[0]?.message ?? 'Dữ liệu chưa hợp lệ', details })
/** Lỗi schema chặt của một bước → 400 có path dưới tên bước. */
const stepInvalid = (step: string, err: ZodError) =>
  invalidMany(err.issues.map((i) => ({ path: [step, ...i.path.filter((p): p is string | number => typeof p !== 'symbol')], message: i.message })))
const aiEmpty = (what: string) => new AppError('AI_PROVIDER_ERROR', 502, { message: `AI chưa ${what} được, thử lại.` })

/* ---------- Ghi ---------- */

export interface ProjectDeps {
  db: DbExecutor
  now?: (() => Date) | undefined
}

export async function loadRow(db: DbExecutor, id: string): Promise<VideoProjectRow> {
  const [row] = await db.select().from(videoProjects).where(eq(videoProjects.id, id))
  if (!row) throw notFound()
  return row
}

export async function loadState(db: DbExecutor, id: string, revision: number): Promise<ProjectState> {
  const row = await loadRow(db, id)
  if (row.revision !== revision) throw conflict()
  return stateOfRow(db, row)
}

export type ProjectValues = Partial<Omit<typeof videoProjects.$inferInsert, 'id' | 'revision' | 'createdAt' | 'updatedAt'>>

/** `UPDATE … WHERE revision = $r` (+1); có bản lưu khác xen giữa → 409. */
export async function writeRow(deps: ProjectDeps, row: VideoProjectRow, values: ProjectValues): Promise<VideoProjectDto> {
  const [updated] = await deps.db
    .update(videoProjects)
    .set({ ...values, revision: row.revision + 1, updatedAt: deps.now?.() ?? new Date() })
    .where(and(eq(videoProjects.id, row.id), eq(videoProjects.revision, row.revision)))
    .returning()
  if (!updated) throw conflict()
  return dtoOf(deps.db, updated)
}

/**
 * Thêm phiên bản (mới nhất trước, ≤ `VIDEO_VERSIONS_MAX`): bản hiện tại vào trước nếu khác bản mới nhất (`manual` — đã
 * sửa tay so với bản đó), rồi bản mới (`added`) nếu khác bản vừa thêm.
 */
function pushVersions<C>(
  versions: readonly { id: string; at: string; source: VideoVersionSource; feedback: string; content: C }[],
  current: C | null,
  added: { source: VideoVersionSource; feedback: string; content: C },
  now: Date,
) {
  const list = [...versions]
  const same = (a: C, b: C | undefined) => b !== undefined && stepFingerprint(a) === stepFingerprint(b)
  const at = now.toISOString()
  if (current !== null && !same(current, list[0]?.content)) list.unshift({ id: randomUUID(), at, source: 'manual', feedback: '', content: current })
  if (!same(added.content, list[0]?.content)) list.unshift({ id: randomUUID(), at, ...added })
  return list.slice(0, VIDEO_VERSIONS_MAX)
}

const withoutApproval = (approvals: StoredApprovals, step: keyof StoredApprovals): StoredApprovals => {
  const next = { ...approvals }
  delete next[step]
  return next
}

/* ---------- Danh sách / tạo / xem / xoá ---------- */

/** Bước xa nhất đã tới. */
function furthestStep(row: Pick<VideoProjectRow, 'story' | 'script' | 'prompt'> & { characters?: boolean; storyboard?: boolean }): VideoProjectStep {
  if (row.prompt !== null) return 'video'
  if (row.storyboard) return 'storyboard'
  if (row.characters) return 'characters'
  if (row.script !== null) return 'script'
  if (row.story !== null) return 'story'
  return 'brief'
}

/** `VIDEO_PROJECTS_LIST_MAX` dự án mới sửa gần nhất. */
export async function listVideoProjects(db: DbExecutor): Promise<VideoProjectSummary[]> {
  const rows = await db
    .select({
      id: videoProjects.id,
      brief: videoProjects.brief,
      story: videoProjects.story,
      script: videoProjects.script,
      prompt: videoProjects.prompt,
      approvals: videoProjects.approvals,
      updatedAt: videoProjects.updatedAt,
    })
    .from(videoProjects)
    .orderBy(desc(videoProjects.updatedAt), desc(videoProjects.id))
    .limit(VIDEO_PROJECTS_LIST_MAX)
  return rows.map((r) => {
    const brief = parseStored(VideoBriefDraft, r.brief) ?? VIDEO_BRIEF_DRAFT_DEFAULT
    const story = parseStored(VideoStoryDraft, r.story)
    return {
      id: r.id,
      title: titleOf(brief, story),
      productName: brief.productName.trim(),
      step: furthestStep({
        story,
        script: parseStored(VideoScriptDraft, r.script),
        prompt: r.prompt,
        characters: approvalsOf(r.approvals).characters !== undefined,
        storyboard: approvalsOf(r.approvals).storyboard !== undefined,
      }),
      updatedAt: r.updatedAt.toISOString(),
    }
  })
}

export async function getVideoProject(db: DbExecutor, id: string): Promise<VideoProjectDto> {
  return dtoOf(db, await loadRow(db, id))
}

const cutText = (text: string, max: number) => {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return (space > max / 2 ? cut.slice(0, space) : cut).trim()
}

/**
 * Dựng dự án từ video 10.2 có brief + kịch bản: cốt truyện dựng tay (tiêu đề kịch bản, ý chính / nhịp = ý tưởng, một vai
 * "Nhân vật" từ gợi ý nhân vật). `dialogue` + có vai → cảnh có lời gán `speaker='c1'`, `onScreen=['c1']`. Không chuẩn hoá
 * kịch bản (cảnh 1,5 giây cũ để `scriptIssues` báo cho chủ shop sửa). Chưa bước nào duyệt; không bước nào "đã đổi".
 */
function fromJob(job: { brief: unknown; script: unknown }): { brief: BriefDraft; story: StoryDraft; script: ScriptDraft } {
  const brief = parseStored(VideoBrief, job.brief)
  const script = parseStored(VideoScript, job.script)
  if (!brief || !script) throw invalid(['fromJobId'], 'Video này không có kịch bản để dùng lại')
  const cast: VideoCastMember[] = brief.character
    ? [{ key: VIDEO_CAST_KEYS[0], name: 'Nhân vật', role: 'người dẫn', look: brief.character, voice: '' }]
    : []
  const story = VideoStoryDraft.parse({
    title: cutText(script.title, VIDEO_STORY_TITLE_MAX),
    logline: cutText(brief.idea, VIDEO_STORY_LOGLINE_MAX),
    beats: [cutText(brief.idea, VIDEO_STORY_BEAT_MAX)],
    cast,
  })
  const speak = (s: VideoSceneDraft): VideoSceneDraft =>
    brief.voice === 'dialogue' && cast.length && s.line.trim() ? { ...s, speaker: 'c1', onScreen: ['c1'] } : s
  return {
    brief: VideoBriefDraft.parse(brief),
    story,
    script: VideoScriptDraft.parse({ ...script, hookOptions: script.hookOptions.map(speak), scenes: script.scenes.map(speak) }),
  }
}

/** `{brief?}` → dự án với brief nháp; `{fromJobId}` → dự án từ video cũ (job không brief / kịch bản → 400 `fromJobId`). */
export async function createVideoProject(deps: ProjectDeps, input: CreateVideoProjectRequest): Promise<VideoProjectDto> {
  const now = deps.now?.() ?? new Date()
  let values: typeof videoProjects.$inferInsert
  if ('fromJobId' in input) {
    const [job] = await deps.db.select({ brief: videoJobs.brief, script: videoJobs.script }).from(videoJobs).where(eq(videoJobs.id, input.fromJobId))
    if (!job) throw invalid(['fromJobId'], 'Video không còn')
    const { brief, story, script } = fromJob(job)
    const fp = fingerprintsOf(brief, story, script)
    values = { brief, story, storyBasedOn: fp.brief, script, scriptBasedOn: fp.story, createdAt: now, updatedAt: now }
  } else {
    const brief = input.brief ? VideoBriefDraft.parse(input.brief) : VIDEO_BRIEF_DRAFT_DEFAULT
    values = { brief, createdAt: now, updatedAt: now }
  }
  const [row] = await deps.db.insert(videoProjects).values(values).returning()
  return dtoOf(deps.db, row!)
}

/** Xoá dự án; video đã tạo giữ lại (`project_id` → null). Không có → 404. */
export async function deleteVideoProject(db: DbExecutor, id: string): Promise<void> {
  const deleted = await db.delete(videoProjects).where(eq(videoProjects.id, id)).returning({ id: videoProjects.id })
  if (!deleted.length) throw notFound()
}

/* ---------- Lưu tự động / duyệt / giữ nguyên / phiên bản ---------- */

/**
 * Lưu tự động (bản nháp lỏng). `story` / `script` / `prompt` gửi lên khi bước đó chưa có (tự viết thay AI) → `*_based_on`
 * = dấu hiện tại của bước trước. Gửi `prompt` → `prompt_manual`. `dialogue`: người nói tự vào `onScreen`.
 * Story 10.4: `characterLinks` thay cả bảng (link của vai không còn trong dàn vai bị bỏ; nhân vật không còn → 400 path
 * `characterLinks.<vai>`) và đặt `characters_based_on` = dấu cốt truyện hiện tại.
 */
export async function patchVideoProject(
  deps: ProjectDeps,
  id: string,
  input: PatchVideoProjectRequest,
): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  const brief = input.brief ? VideoBriefDraft.parse(input.brief) : state.brief
  const story = input.story ? VideoStoryDraft.parse(input.story) : state.story
  const script = input.script ? withSpeakersOnScreen(VideoScriptDraft.parse(input.script), brief.voice) : state.script
  const fp = fingerprintsOf(brief, story, script)
  const values: ProjectValues = {}
  if (input.characterLinks) {
    const links = castLinks(input.characterLinks, story)
    const found = await charactersByIds(deps.db, Object.values(links))
    const missing = VIDEO_CAST_KEYS.filter((k) => links[k] && !found.has(links[k]))
    if (missing.length) throw invalidMany(missing.map((k) => ({ path: ['characterLinks', k], message: 'Nhân vật không còn — chọn lại' })))
    values.characterLinks = links
    values.charactersBasedOn = fp.story
  }
  if (input.brief) values.brief = brief
  if (input.story) {
    values.story = story
    if (state.story === null) values.storyBasedOn = fp.brief
  }
  if (input.script) {
    values.script = script
    if (state.script === null) values.scriptBasedOn = fp.story
    values.storyboard = storyboardFor(state, script)
    values.clips = clipsFor(state, script)
  }
  if (input.prompt !== undefined) {
    values.prompt = input.prompt
    values.promptManual = true
    // Prompt tự viết khi chưa có: gốc là dấu prompt hiện tại (theo brief / cốt truyện / kịch bản / nhân vật sau lượt lưu này).
    if (state.row.prompt === null) {
      const links = (values.characterLinks as VideoCharacterLinks | undefined) ?? state.links
      const next = { ...state.row, ...values, brief, story, script, characterLinks: links }
      const ctx = await contextOf(deps.db, next.id, brief, links, storedFramesOf(next, script), storedClipsOf(next, script))
      values.promptBasedOn = stateOf(next, ctx).fp.prompt
    }
  }
  return writeRow(deps, state.row, values)
}

/** Story 10.5: khung storyboard khớp số cảnh của kịch bản sắp ghi (khung đi theo vị trí; phần bị cắt rời khỏi dự án). */
function storyboardFor(state: ProjectState, script: ScriptDraft | null): { frames: StoredFrame[] } {
  return { frames: fitFrames(framesOf(state.row.storyboard), script?.scenes.length ?? 0) }
}

/** Story 10.6: clip khớp số cảnh của kịch bản sắp ghi (clip đi theo vị trí; lượt của cảnh bị cắt rời khỏi dự án). */
function clipsFor(state: ProjectState, script: ScriptDraft | null): { scenes: StoredClip[] } {
  return { scenes: fitClips(clipsOf(state.row.clips), script?.scenes.length ?? 0) }
}

/** Kịch bản nháp → bản chặt để duyệt: chuẩn hoá mốc giây, thiếu phương án mở đầu thì lấy cảnh 1, người nói vào `onScreen`. */
function strictScript(brief: BriefDraft, script: ScriptDraft): ScriptDraft {
  const normalized = normalizeScript(script, brief.durationSec)
  const hooks = normalized.hookOptions.length || !normalized.scenes.length ? normalized.hookOptions : [normalized.scenes[0]!]
  return withSpeakersOnScreen({ ...normalized, hookOptions: hooks }, brief.voice)
}

/**
 * Story 10.4: duyệt bước nhân vật. Cần brief, cốt truyện, kịch bản đã duyệt, không bước nào "đã đổi"; mỗi vai của dàn vai
 * gắn một nhân vật còn tồn tại và có chân dung chính `ready` (thiếu → 400 path `characterLinks.<vai>`). Dàn vai rỗng →
 * duyệt ngay. Link thừa bị bỏ. Duyệt lần đầu đặt `characters_based_on`.
 */
function approveCharacters(state: ProjectState): ProjectValues {
  if (!state.approved.story) throw invalid(['story'], 'Duyệt cốt truyện trước')
  if (state.stale.story) throw invalid(['story'], 'Brief đã đổi — Viết lại hoặc Giữ nguyên cốt truyện trước')
  if (!state.approved.script) throw invalid(['script'], 'Duyệt kịch bản trước')
  if (state.stale.script) throw invalid(['script'], 'Cốt truyện đã đổi — Viết lại hoặc Giữ nguyên kịch bản trước')
  if (state.stale.characters) throw invalid(['characterLinks'], 'Cốt truyện đã đổi — gắn lại hoặc Giữ nguyên nhân vật trước')
  const cast = state.story?.cast ?? []
  const problems = cast.flatMap((c) => {
    const id = state.links[c.key]
    const name = c.name.trim() || c.key
    const character = id ? state.ctx.characters.get(id) : undefined
    const message = !id
      ? `Gắn nhân vật cho «${name}»`
      : !character
        ? `Nhân vật của «${name}» đã bị xoá — chọn lại`
        : !character.front || !state.ctx.images.has(character.front)
          ? `Nhân vật của «${name}» chưa có chân dung chính`
          : null
    return message ? [{ path: ['characterLinks', c.key], message }] : []
  })
  if (problems.length) throw invalidMany(problems)
  const links = castLinks(state.links, state.story)
  return {
    characterLinks: links,
    charactersBasedOn: state.row.charactersBasedOn ?? state.fp.story,
    approvals: { ...state.approvals, characters: charactersFingerprint(state.fp.story, links, state.ctx.characters) },
  }
}

/** Story 10.5: kịch bản + nhân vật đã duyệt và không "đã đổi" — điều kiện tạo / sửa / duyệt storyboard. */
export function assertStoryboardReady(state: ProjectState): void {
  const ready = state.approved.script && !state.stale.script && state.approved.characters && !state.stale.characters
  if (!ready) throw invalid(['storyboard'], 'Duyệt kịch bản và nhân vật trước')
}

/**
 * Story 10.5: duyệt storyboard. Cần kịch bản + nhân vật đã duyệt (không "đã đổi"); mỗi cảnh có khung `ready` và không cũ
 * (thiếu → 400 path `storyboard.frames.<i>`).
 */
function approveStoryboard(state: ProjectState): ProjectValues {
  assertStoryboardReady(state)
  const problems = state.frames.flatMap((f, i) => {
    const n = i + 1
    const message =
      f.image?.status === 'pending'
        ? `Khung cảnh ${n} đang tạo — chờ xong rồi duyệt`
        : f.image?.status !== 'ready'
          ? `Cảnh ${n} chưa có khung`
          : f.stale
            ? `Khung cảnh ${n} đã cũ — tạo lại hoặc Giữ nguyên`
            : null
    return message ? [{ path: ['storyboard', 'frames', i], message }] : []
  })
  if (problems.length) throw invalidMany(problems)
  return { approvals: { ...state.approvals, storyboard: state.fp.storyboard } }
}

/**
 * Duyệt một bước. Kiểm theo thứ tự: các bước trước đã duyệt và không "đã đổi" → bước này parse chặt → (kịch bản) chuẩn
 * hoá rồi không còn lỗi chặn. Sai → 400 `VALIDATION_FAILED` có path / câu. Đúng → lưu bản đã chuẩn hoá + dấu hiện tại.
 */
export async function approveVideoProject(deps: ProjectDeps, id: string, input: ApproveVideoProjectRequest): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  const { step } = input
  if (step !== 'brief' && !state.approved.brief) throw invalid(['brief'], 'Duyệt brief trước')
  if (step === 'characters') return writeRow(deps, state.row, approveCharacters(state))
  if (step === 'storyboard') return writeRow(deps, state.row, approveStoryboard(state))
  if (step === 'script') {
    if (!state.approved.story) throw invalid(['story'], 'Duyệt cốt truyện trước')
    if (state.stale.story) throw invalid(['story'], 'Brief đã đổi — Viết lại hoặc Giữ nguyên cốt truyện trước')
  }
  let { brief, story, script } = state
  if (step === 'brief') {
    const parsed = VideoBrief.safeParse(state.brief)
    if (!parsed.success) throw stepInvalid('brief', parsed.error)
    // Story 10.4: bộ ảnh sản phẩm đã bị xoá → chọn lại trước khi duyệt.
    if (parsed.data.productSetId && !state.ctx.productSet) throw invalid(['productSetId'], 'Bộ ảnh sản phẩm đã bị xoá — chọn bộ khác')
    brief = VideoBriefDraft.parse(parsed.data)
  } else if (step === 'story') {
    if (!state.story) throw invalid(['story'], 'Chưa có cốt truyện')
    const parsed = VideoStory.safeParse(state.story)
    if (!parsed.success) throw stepInvalid('story', parsed.error)
    story = VideoStoryDraft.parse(parsed.data)
  } else {
    if (!state.script) throw invalid(['script'], 'Chưa có kịch bản')
    const parsed = VideoScript.safeParse(strictScript(state.brief, state.script))
    if (!parsed.success) throw stepInvalid('script', parsed.error)
    const issues = scriptIssues(state.brief, state.story, parsed.data)
    if (issues.blocking.length) throw invalidMany(issues.blocking.map((message) => ({ path: ['script'], message })))
    script = VideoScriptDraft.parse(parsed.data)
  }
  const fp = fingerprintsOf(brief, story, script)
  const values: ProjectValues = { approvals: { ...state.approvals, [step]: fp[step] } }
  if (step === 'brief') values.brief = brief
  if (step === 'story') values.story = story
  if (step === 'script') values.script = script
  return writeRow(deps, state.row, values)
}

/** "Giữ nguyên": bước này lấy dấu hiện tại của bước trước làm gốc → hết "Bước trước đã đổi". Không gọi AI. */
export async function keepVideoProject(deps: ProjectDeps, id: string, input: KeepVideoProjectRequest): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  switch (input.step) {
    case 'story':
      if (!state.story) throw invalid(['story'], 'Chưa có cốt truyện')
      return writeRow(deps, state.row, { storyBasedOn: state.fp.brief })
    case 'script':
      if (!state.script) throw invalid(['script'], 'Chưa có kịch bản')
      return writeRow(deps, state.row, { scriptBasedOn: state.fp.story })
    case 'characters':
      if (!state.story) throw invalid(['story'], 'Chưa có cốt truyện')
      return writeRow(deps, state.row, { charactersBasedOn: state.fp.story })
    case 'storyboard':
      // Story 10.5: mọi khung đang có ảnh lấy dấu khung hiện tại → hết "Khung cũ".
      if (!state.script) throw invalid(['script'], 'Chưa có kịch bản')
      return writeRow(deps, state.row, { storyboard: { frames: state.frames.map((f) => (f.stored.assetId ? { ...f.stored, basedOn: f.fp } : f.stored)) } })
    default:
      if (state.row.prompt === null) throw invalid(['prompt'], 'Chưa có prompt')
      return writeRow(deps, state.row, { promptBasedOn: state.fp.prompt })
  }
}

/** Lấy một phiên bản ra làm hiện tại (ghi lịch sử `restore`) và bỏ duyệt bước đó. Không có phiên bản → 404. */
export async function restoreVideoProjectVersion(deps: ProjectDeps, id: string, input: RestoreVersionRequest): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  const now = deps.now?.() ?? new Date()
  if (input.kind === 'story') {
    const version = state.storyVersions.find((v) => v.id === input.versionId)
    if (!version) throw new AppError('NOT_FOUND', 404, { message: 'Phiên bản không còn' })
    return writeRow(deps, state.row, {
      story: version.content,
      ...(state.story === null ? { storyBasedOn: state.fp.brief } : {}),
      storyVersions: pushVersions(state.storyVersions, state.story, { source: 'restore', feedback: '', content: version.content }, now),
      approvals: withoutApproval(state.approvals, 'story'),
    })
  }
  const version = state.scriptVersions.find((v) => v.id === input.versionId)
  if (!version) throw new AppError('NOT_FOUND', 404, { message: 'Phiên bản không còn' })
  return writeRow(deps, state.row, {
    script: version.content,
    storyboard: storyboardFor(state, version.content),
    clips: clipsFor(state, version.content),
    ...(state.script === null ? { scriptBasedOn: state.fp.story } : {}),
    scriptVersions: pushVersions(state.scriptVersions, state.script, { source: 'restore', feedback: '', content: version.content }, now),
    approvals: withoutApproval(state.approvals, 'script'),
  })
}

/* ---------- AI: cốt truyện / kịch bản / prompt ---------- */

export type ProjectAiDeps = StudioPromptDeps

/** Hồ sơ thương hiệu chung → phần prompt video dùng (không giá — không in giá lên video). */
function videoBrandOf(brand: BrandProfileDto | null): VideoBrand | null {
  if (!brand) return null
  return {
    name: brand.name,
    industry: brand.industry,
    audience: brand.audience,
    tones: brand.tones,
    colors: brand.colors,
    products: brand.products.map((p) => ({ name: p.name })),
    bannedWords: brand.bannedWords,
  }
}

/** Brief đã duyệt → bản chặt (đã duyệt nên luôn qua; dữ liệu lạ → 400 path brief). */
function approvedBrief(state: ProjectState): VideoBrief {
  const parsed = VideoBrief.safeParse(state.brief)
  if (!parsed.success) throw stepInvalid('brief', parsed.error)
  return parsed.data
}

const feedbackOf = (input: VideoAiRequest) => input.feedback?.trim() ?? ''

/**
 * AI viết cốt truyện (`studio_story`). Cần brief đã duyệt. Có góp ý và đã có cốt truyện → sửa theo góp ý; ngược lại viết
 * mới. Bản cũ + bản AI vào lịch sử; ghi cốt truyện, `story_based_on` = dấu brief, bỏ duyệt cốt truyện.
 */
export async function writeProjectStory(deps: ProjectAiDeps, id: string, input: VideoAiRequest, signal: AbortSignal): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  if (!state.approved.brief) throw invalid(['brief'], 'Duyệt brief trước khi viết cốt truyện')
  const brief = approvedBrief(state)
  const feedback = feedbackOf(input)
  const revise = feedback && state.story ? { current: state.story, feedback } : undefined
  const brand = videoBrandOf(await commonBrandProfile(deps.db, brief.pageIds))
  const prompt = buildVideoStoryPrompt({ brief, brand, revise })
  const res = await generateText(deps, {
    feature: 'studio_story',
    instructions: prompt.instructions,
    input: prompt.input,
    maxOutputTokens: prompt.maxOutputTokens,
    jsonSchema: prompt.jsonSchema,
    signal,
  })
  const story = parseVideoStoryOutput(res.text, brief)
  if (!story) throw aiEmpty('viết được cốt truyện')
  const content = VideoStoryDraft.parse(story)
  const now = deps.now?.() ?? new Date()
  return writeRow({ db: deps.db, now: deps.now }, state.row, {
    story: content,
    storyBasedOn: state.fp.brief,
    storyVersions: pushVersions(state.storyVersions, state.story, { source: revise ? 'revise' : 'ai', feedback: revise ? feedback : '', content }, now),
    approvals: withoutApproval(state.approvals, 'story'),
  })
}

/**
 * AI viết kịch bản (`studio_script`). Cần cốt truyện đã duyệt và không "đã đổi". Đầu ra qua `normalizeScript`,
 * `spellNumbersVi` cho mọi lời, người nói vào `onScreen` (`parseVideoScriptOutput`). Lịch sử / duyệt như cốt truyện.
 */
export async function writeProjectScript(deps: ProjectAiDeps, id: string, input: VideoAiRequest, signal: AbortSignal): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  if (!state.approved.story) throw invalid(['story'], 'Duyệt cốt truyện trước khi viết kịch bản')
  if (state.stale.story) throw invalid(['story'], 'Brief đã đổi — Viết lại hoặc Giữ nguyên cốt truyện trước')
  const brief = approvedBrief(state)
  const story = VideoStory.parse(state.story)
  const feedback = feedbackOf(input)
  const revise = feedback && state.script ? { current: state.script, feedback } : undefined
  const brand = videoBrandOf(await commonBrandProfile(deps.db, brief.pageIds))
  const prompt = buildVideoScriptPrompt({ brief, story, brand, revise })
  const res = await generateText(deps, {
    feature: 'studio_script',
    instructions: prompt.instructions,
    input: prompt.input,
    maxOutputTokens: prompt.maxOutputTokens,
    jsonSchema: prompt.jsonSchema,
    signal,
  })
  const script = parseVideoScriptOutput(res.text, brief, story.cast)
  if (!script) throw aiEmpty('viết được kịch bản')
  const content = VideoScriptDraft.parse(script)
  const now = deps.now?.() ?? new Date()
  return writeRow({ db: deps.db, now: deps.now }, state.row, {
    script: content,
    scriptBasedOn: state.fp.story,
    storyboard: storyboardFor(state, content),
    clips: clipsFor(state, content),
    scriptVersions: pushVersions(state.scriptVersions, state.script, { source: revise ? 'revise' : 'ai', feedback: revise ? feedback : '', content }, now),
    approvals: withoutApproval(state.approvals, 'script'),
  })
}

/** Story 10.4: vai đã gắn nhân vật → mô tả / giọng của nhân vật (tên giữ tên vai); vai chưa gắn giữ như cốt truyện. */
function castForPrompt(state: ProjectState, cast: readonly VideoCastMember[]): VideoCastMember[] {
  return cast.map((c) => {
    const id = state.links[c.key]
    const character = id ? state.ctx.characters.get(id) : undefined
    if (!character) return c
    return { ...c, look: character.look.trim() || c.look, voice: character.voice.trim() || c.voice }
  })
}

/**
 * "Ghép từ kịch bản" (`studio_prompt`): kịch bản đã duyệt + dàn vai → model chữ dịch từng cảnh + mô tả từng vai sang tiếng
 * Anh (không thấy lời) → server ghép prompt Muse. Số cảnh / số vai lệch → 502. Ghi prompt, `prompt_based_on` = dấu kịch
 * bản, `prompt_manual = false`. Story 10.6: lưu thêm phần model trả (`prompt_parts`) để ghép prompt từng cảnh, và xoá mọi
 * bản sửa tay prompt cảnh.
 */
export async function writeProjectPrompt(deps: ProjectAiDeps, id: string, input: VideoAiRequest, signal: AbortSignal): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  if (!state.approved.script) throw invalid(['script'], 'Duyệt kịch bản trước khi ghép prompt')
  if (state.stale.script) throw invalid(['script'], 'Cốt truyện đã đổi — Viết lại hoặc Giữ nguyên kịch bản trước')
  if (!state.approved.characters) throw invalid(['characterLinks'], 'Duyệt nhân vật trước khi ghép prompt')
  if (state.stale.characters) throw invalid(['characterLinks'], 'Cốt truyện đã đổi — gắn lại hoặc Giữ nguyên nhân vật trước')
  const brief = approvedBrief(state)
  const cast = castForPrompt(state, VideoStory.parse(state.story).cast)
  const script = VideoScript.parse(state.script)
  const brand = videoBrandOf(await commonBrandProfile(deps.db, brief.pageIds))
  const images = state.museImages
  const prompt = buildVideoScenesPrompt({ brief, script, cast, brand, images })
  const res = await generateText(deps, {
    feature: 'studio_prompt',
    instructions: prompt.instructions,
    input: prompt.input,
    maxOutputTokens: prompt.maxOutputTokens,
    jsonSchema: prompt.jsonSchema,
    signal,
  })
  const scenes = parseVideoScenesOutput(res.text, script.scenes.length, cast.length)
  if (!scenes) throw aiEmpty('ghép được prompt')
  const clips = state.clips.map((c) => ({ ...c.stored, prompt: null }))
  return writeRow({ db: deps.db, now: deps.now }, state.row, {
    prompt: assembleMusePrompt({ brief, script, cast, scenes, images }),
    promptBasedOn: state.fp.prompt,
    promptManual: false,
    promptParts: scenes,
    clips: { scenes: clips },
  })
}

/* ---------- Tạo video từ dự án ---------- */

const projectInvalid = (message: string) => invalid(['projectId'], message)

/**
 * "Tạo nhanh 1 lần" (Story 10.6: chỉ video ≤ `VIDEO_ONE_SHOT_MAX_SEC`, dài hơn → 400 path `projectId`): cần kịch bản + nhân vật đã duyệt (không "đã đổi"), prompt có và không "đã đổi"; không thì 400 path
 * `projectId`. Server lấy prompt, brief, kịch bản, khung hình, thời lượng, ảnh gửi Muse (`museImages`, Story 10.4) rồi đi đúng
 * luồng `createVideoJob` (kiểm ảnh, phiên Muse, số video đang chạy); job lưu `project_id`.
 */
export async function createProjectVideoJob(deps: StudioDeps, projectId: string): Promise<VideoJobDto> {
  const state = await stateOfRow(deps.db, await loadRow(deps.db, projectId))
  // Story 10.6: Muse chỉ tạo một clip ≤ 30 giây — video dài hơn đi đường từng cảnh rồi ghép.
  if (state.brief.durationSec > VIDEO_ONE_SHOT_MAX_SEC) throw projectInvalid(VIDEO_ONE_SHOT_TOO_LONG)
  if (!state.approved.script || state.stale.script) throw projectInvalid('Duyệt kịch bản trước khi tạo video')
  if (!state.approved.characters || state.stale.characters) throw projectInvalid('Duyệt nhân vật trước khi tạo video')
  const prompt = state.row.prompt?.trim() ?? ''
  if (!prompt) throw projectInvalid('Chưa có prompt — bấm "Ghép từ kịch bản"')
  if (state.stale.prompt) throw projectInvalid('Kịch bản đã đổi sau lần ghép prompt — Ghép lại hoặc Giữ nguyên')
  if (prompt.length < VIDEO_PROMPT_MIN) throw projectInvalid(`Prompt tối thiểu ${VIDEO_PROMPT_MIN} ký tự`)
  if (prompt.length > VIDEO_PROMPT_MAX) throw projectInvalid(`Prompt tối đa ${VIDEO_PROMPT_MAX} ký tự`)
  const brief = VideoBrief.safeParse(state.brief)
  const script = VideoScript.safeParse(state.script)
  if (!brief.success || !script.success) throw projectInvalid('Duyệt kịch bản trước khi tạo video')
  return createVideoJob(
    deps,
    {
      idea: brief.data.idea,
      prompt,
      aspect: brief.data.aspect,
      durationSec: brief.data.durationSec,
      referenceAssetIds: state.museImages.map((m) => m.assetId),
      brief: brief.data,
      script: script.data,
    },
    { projectId },
  )
}
