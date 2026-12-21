// Storyboard của dự án video (Story 10.5, AD-25): bước 4 tuỳ chọn — mỗi cảnh một ảnh khung đầu.
// - "Tạo khung" / "Tạo lại": mỗi cảnh 1 ô ảnh AI (`content.requestPromptImages`, Images API edits) — prompt ghép thuần từ
//   mô tả cảnh (`ai/prompts/storyboard.ts`, không model chữ), ảnh tham khảo theo `pickFrameRefs` (sản phẩm thật → người nói
//   → vai khác trong cảnh → cận nhãn → phong cách), cỡ ảnh theo khung hình. Ô mới lên đầu phương án (giữ
//   `VIDEO_FRAME_CANDIDATES`), thành khung đang chọn, `basedOn` = dấu khung lúc này. Mỗi cảnh một transaction (ô + job +
//   khung, `UPDATE … WHERE revision`); có lượt ghi khác xen giữa → 409, các cảnh đã ghi trước đó vẫn giữ.
// - "Sửa khung": ảnh tham khảo 1 = khung đang chọn (phải `ready`), sau đó sản phẩm mặt trước + chân dung người nói.
// - "Chọn phương án": ô phải thuộc phương án của cảnh và `ready`.
// Cần kịch bản + nhân vật đã duyệt, không "đã đổi" (trừ chọn phương án). Dự án có ảnh sản phẩm mà không còn ảnh nào dùng
// được → 400 (không cho AI tự vẽ sản phẩm). Không log mô tả cảnh / prompt / câu sửa.
import type { EditFrameRequest, GenerateFramesRequest, MuseImagePick, PickFrameRequest, VideoCastKey, VideoProjectDto } from '@ottm/shared'
import { and, eq } from 'drizzle-orm'
import type { Tx } from '../../platform/db/index.ts'
import { FRAME_IMAGE_SIZE, buildStoryboardEditPrompt, buildStoryboardFramePrompt, type FrameRef } from '../ai/index.ts'
import { requestPromptImages, type RequestImagesDeps } from '../content/index.ts'
import { fitFrames, framesOf, withNewFrame } from './frames.ts'
import {
  assertStoryboardReady,
  getVideoProject,
  invalid,
  loadState,
  projectConflict,
  writeRow,
  type FrameState,
  type ProjectDeps,
  type ProjectState,
} from './projects.ts'
import { videoProjects, type StoredFrame } from './schema.ts'

export type StoryboardImageDeps = RequestImagesDeps

const SCENE_GONE = 'Cảnh không còn trong kịch bản — tải lại'
const PRODUCT_GONE = 'Ảnh sản phẩm không còn — chọn lại ở bước Brief'

/* ---------- Ghép prompt từ trạng thái dự án ---------- */

const castMember = (state: ProjectState, key: VideoCastKey) => state.story?.cast.find((c) => c.key === key)
const nameOf = (state: ProjectState, key: VideoCastKey) => castMember(state, key)?.name.trim() || 'Nhân vật'

/** Mô tả nhận dạng của vai: nhân vật thư viện đã gắn, không có thì mô tả vai trong cốt truyện. */
function lookOf(state: ProjectState, key: VideoCastKey): string {
  const id = state.links[key]
  const character = id ? state.ctx.characters.get(id) : undefined
  return character?.look.trim() || castMember(state, key)?.look.trim() || ''
}

function promptRefs(state: ProjectState, refs: readonly MuseImagePick[]): FrameRef[] {
  return refs.flatMap((r): FrameRef[] => {
    if (r.role.kind === 'product') return [{ kind: 'product' }]
    if (r.role.kind === 'character') return [{ kind: 'character', name: nameOf(state, r.role.key), look: lookOf(state, r.role.key) }]
    if (r.role.kind === 'style') return [{ kind: 'style' }]
    return []
  })
}

/** Dự án có ảnh sản phẩm (bộ ảnh hoặc ảnh `product` của brief) mà ảnh tham khảo không còn ảnh sản phẩm nào → 400. */
function assertProductRef(state: ProjectState, refs: readonly MuseImagePick[]): void {
  const declared = state.ctx.productSet !== null || state.brief.references.some((r) => r.role === 'product')
  if (declared && !refs.some((r) => r.role.kind === 'product')) throw invalid(['storyboard'], PRODUCT_GONE)
}

function sceneOf(state: ProjectState, index: number) {
  const scene = state.script?.scenes[index]
  const frame = state.frames[index]
  if (!scene || !frame) throw invalid(['storyboard', 'frames', index], SCENE_GONE)
  return { scene, frame }
}

/* ---------- Ghi một khung ---------- */

/**
 * Trong transaction của ô ảnh: khoá dòng dự án đúng `revision` (lệch → 409), đổi khung `index`, tăng `revision`. Số khung
 * theo kịch bản lúc đọc (cùng `revision` nên kịch bản chưa đổi).
 */
async function writeFrame(tx: Tx, state: ProjectState, revision: number, index: number, next: (frame: StoredFrame) => StoredFrame, now: Date) {
  const [cur] = await tx
    .select({ storyboard: videoProjects.storyboard })
    .from(videoProjects)
    .where(and(eq(videoProjects.id, state.row.id), eq(videoProjects.revision, revision)))
    .for('update')
  if (!cur) throw projectConflict()
  const frames = fitFrames(framesOf(cur.storyboard), state.frames.length)
  frames[index] = next(frames[index]!)
  await tx.update(videoProjects).set({ storyboard: { frames }, revision: revision + 1, updatedAt: now }).where(eq(videoProjects.id, state.row.id))
}

/* ---------- Tạo / sửa / chọn ---------- */

/**
 * "Tạo khung" / "Tạo lại" cho các cảnh `scenes` (index 0-based): mỗi cảnh 1 ô ảnh AI. Chưa duyệt kịch bản / nhân vật → 400
 * path `storyboard`; cảnh ngoài khoảng → 400 path `scenes`; hết hạn mức → 402 (trước khi ghi cảnh đó).
 */
export async function generateStoryboardFrames(deps: StoryboardImageDeps, id: string, input: GenerateFramesRequest): Promise<VideoProjectDto> {
  const now = deps.now?.() ?? new Date()
  const state = await loadState(deps.db, id, input.revision)
  assertStoryboardReady(state)
  if (input.scenes.some((i) => i >= state.frames.length)) throw invalid(['scenes'], SCENE_GONE)
  for (const index of input.scenes) assertProductRef(state, state.frames[index]!.refs)
  const total = state.frames.length
  let revision = state.row.revision
  for (const index of input.scenes) {
    const { scene, frame } = sceneOf(state, index)
    const prompt = buildStoryboardFramePrompt({
      aspect: state.brief.aspect,
      format: state.brief.format,
      productName: state.brief.productName,
      index,
      total,
      shot: scene.shot,
      speaker: scene.speaker ? nameOf(state, scene.speaker) : '',
      onScreen: scene.onScreen.map((k) => nameOf(state, k)),
      refs: promptRefs(state, frame.refs),
    })
    await requestPromptImages(
      deps,
      { prompt, referenceIds: frame.refs.map((r) => r.assetId), count: 1, size: FRAME_IMAGE_SIZE[state.brief.aspect] },
      (tx, [cell]) => writeFrame(tx, state, revision, index, (f) => withNewFrame(f, cell!, frame.fp), now),
    )
    revision++
  }
  return getVideoProject(deps.db, id)
}

/** Ảnh tham khảo sau khung đang chọn khi sửa: ảnh sản phẩm đầu tiên + chân dung người nói (nếu có). */
function editRefs(frame: FrameState, speaker: string): MuseImagePick[] {
  const product = frame.refs.find((r) => r.role.kind === 'product')
  const face = speaker ? frame.refs.find((r) => r.role.kind === 'character' && r.role.key === speaker) : undefined
  return [product, face].filter((r): r is MuseImagePick => r !== undefined)
}

/** "Sửa khung": AI sửa đúng điều chủ shop nói trên khung đang chọn (phải `ready`, không → 400 path `storyboard.frames.<i>`). */
export async function editStoryboardFrame(deps: StoryboardImageDeps, id: string, index: number, input: EditFrameRequest): Promise<VideoProjectDto> {
  const now = deps.now?.() ?? new Date()
  const state = await loadState(deps.db, id, input.revision)
  assertStoryboardReady(state)
  const { scene, frame } = sceneOf(state, index)
  const current = frame.stored.assetId
  if (!current || frame.image?.status !== 'ready') throw invalid(['storyboard', 'frames', index], 'Tạo khung trước khi sửa')
  assertProductRef(state, frame.refs)
  const extra = editRefs(frame, scene.speaker)
  const prompt = buildStoryboardEditPrompt({ productName: state.brief.productName, instruction: input.instruction, refs: promptRefs(state, extra) })
  await requestPromptImages(
    deps,
    { prompt, referenceIds: [current, ...extra.map((r) => r.assetId)], count: 1, size: FRAME_IMAGE_SIZE[state.brief.aspect] },
    (tx, [cell]) => writeFrame(tx, state, state.row.revision, index, (f) => withNewFrame(f, cell!, frame.fp), now),
  )
  return getVideoProject(deps.db, id)
}

/** "Chọn phương án": ô phải thuộc phương án của cảnh và `ready` (không → 400 path `assetId`); `basedOn` = dấu khung lúc này. */
export async function pickStoryboardFrame(deps: ProjectDeps, id: string, index: number, input: PickFrameRequest): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  const { frame } = sceneOf(state, index)
  if (!frame.stored.candidates.includes(input.assetId)) throw invalid(['assetId'], 'Phương án không thuộc cảnh này')
  if (state.ctx.frameImages.get(input.assetId)?.status !== 'ready') throw invalid(['assetId'], 'Phương án chưa sẵn sàng')
  const frames = state.frames.map((f, i) => (i === index ? { ...f.stored, assetId: input.assetId, basedOn: frame.fp } : f.stored))
  return writeRow(deps, state.row, { storyboard: { frames } })
}
