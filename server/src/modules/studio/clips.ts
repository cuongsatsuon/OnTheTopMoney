// Video từng cảnh rồi ghép (Story 10.6, AD-25) — bước 5 "Video" của dự án, cách "Từng cảnh rồi ghép":
// - "Tạo clip" / "Tạo lại" / "Tạo clip cho N cảnh còn thiếu": mỗi cảnh một job `scene` (prompt của cảnh = bản sửa tay hoặc
//   ghép thuần từ `prompt_parts`; ảnh = `pickSceneImages`; thời lượng = độ dài cảnh làm tròn lên, 1–8 giây). Cần prompt đã
//   ghép bằng AI, không "đã đổi", nhân vật đã duyệt. Kiểm sidecar / Muse như `createVideoJob`, trần clip đang chạy riêng
//   (`VIDEO_SCENE_JOBS_ACTIVE_MAX`). Mọi job + lượt mới của cảnh + `revision` ghi trong MỘT transaction cùng enqueue
//   `studio.generate` (các clip chạy lần lượt qua hàng chờ, concurrency 1). Cảnh còn lượt đang chạy → bỏ qua, không lỗi.
// - Chọn bản (`pick`, đổi bản → bỏ tick), sửa prompt cảnh (không tạo job), tick "Đạt" (chỉ khi cảnh có clip đã chọn).
// - "Ghép video": mọi cảnh phải có clip đã chọn (cảnh chưa tick / clip theo prompt cũ chỉ là cảnh báo ở web) → job `montage`
//   + enqueue `studio.concat` cùng transaction; trần chung với video `full` (`VIDEO_ACTIVE_JOBS_MAX`). Không cần phiên Muse.
// Không log prompt, lời thoại, URL.
import {
  CLIPS_NEED_PROMPT,
  CLIPS_NEED_SCRIPT,
  VideoBrief,
  VideoScript,
  sceneClipsBlocker,
  type CheckSceneClipRequest,
  type CreateMontageRequest,
  type CreateSceneClipsRequest,
  type PickSceneClipRequest,
  type SceneClipPromptRequest,
  type VideoProjectDto,
} from '@ottm/shared'
import { and, eq } from 'drizzle-orm'
import { bossDbFor, type Tx } from '../../platform/db/index.ts'
import { dtoOf, getVideoProject, invalid, invalidMany, loadState, projectConflict, writeRow, type ClipState, type ProjectDeps, type ProjectState } from './projects.ts'
import { sceneJobSeconds, withNewTake } from './scene-clips.ts'
import { videoJobs, videoProjects, type StoredClip, type VideoProjectRow } from './schema.ts'
import { assertSceneSlots, assertVideoSlot, lockVideoJobs, studioPreflight, type StudioDeps } from './service.ts'

const SCENE_GONE = 'Cảnh không còn trong kịch bản — tải lại'
const notPicked = (index: number) => `Cảnh ${index + 1} chưa có clip đã chọn`

function clipAt(state: ProjectState, index: number, path: (string | number)[]): ClipState {
  const clip = state.clips[index]
  if (!clip) throw invalid(path, SCENE_GONE)
  return clip
}

/**
 * Trong transaction: khoá dòng dự án đúng `revision` (lệch → 409), thay `clips`, tăng `revision`. Số clip theo kịch bản lúc
 * đọc (cùng `revision` nên kịch bản chưa đổi).
 */
async function writeClips(tx: Tx, state: ProjectState, revision: number, clips: StoredClip[], now: Date): Promise<VideoProjectRow> {
  const [updated] = await tx
    .update(videoProjects)
    .set({ clips: { scenes: clips }, revision: revision + 1, updatedAt: now })
    .where(and(eq(videoProjects.id, state.row.id), eq(videoProjects.revision, revision)))
    .returning()
  if (!updated) throw projectConflict()
  return updated
}

/* ---------- Tạo clip cảnh ---------- */

/** "Tạo clip" cho các cảnh `input.scenes` (0-based). Cảnh còn lượt đang chạy → bỏ qua. */
export async function createSceneClips(deps: StudioDeps, id: string, input: CreateSceneClipsRequest): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  // Lý do theo thứ tự bước (kịch bản → nhân vật → prompt), cùng câu với nút bị khoá ở web.
  const blocker = state.script === null ? CLIPS_NEED_SCRIPT : sceneClipsBlocker(state, state.parts !== null)
  if (blocker) throw invalid(['clips'], blocker)
  const outside = input.scenes.find((i) => i >= state.clips.length)
  if (outside !== undefined) throw invalid(['scenes'], SCENE_GONE)
  const targets = input.scenes.filter((i) => !state.clips[i]!.active)
  if (!targets.length) return dtoOf(deps.db, state.row)
  for (const i of targets) if (!state.clips[i]!.prompt) throw invalid(['clips'], CLIPS_NEED_PROMPT)

  await studioPreflight(deps, [...new Set(targets.flatMap((i) => state.clips[i]!.images.map((m) => m.assetId)))])
  const now = deps.now?.() ?? new Date()
  const scenes = state.script!.scenes
  const updated = await deps.db.transaction(async (tx) => {
    await lockVideoJobs(tx)
    await assertSceneSlots(tx, targets.length, now)
    const clips = state.clips.map((c) => c.stored)
    const created: string[] = []
    for (const index of targets) {
      const clip = state.clips[index]!
      const [job] = await tx
        .insert(videoJobs)
        .values({
          kind: 'scene',
          sceneIndex: index,
          idea: null,
          prompt: clip.prompt!,
          aspect: state.brief.aspect,
          durationSec: sceneJobSeconds(scenes[index]!),
          referenceAssetIds: clip.images.map((m) => m.assetId),
          projectId: state.row.id,
          createdAt: now,
        })
        .returning({ id: videoJobs.id })
      clips[index] = withNewTake(clips[index]!, job!.id)
      created.push(job!.id)
    }
    const row = await writeClips(tx, state, input.revision, clips, now)
    for (const videoJobId of created) await deps.jobs.send('studio.generate', { videoJobId }, { db: bossDbFor(tx) })
    return row
  })
  return dtoOf(deps.db, updated)
}

/* ---------- Chọn / sửa prompt / tick ---------- */

/** Chọn video `video` của lượt `jobId` làm clip của cảnh `index`; đổi bản → bỏ tick "Đạt". */
export async function pickSceneClip(deps: ProjectDeps, id: string, index: number, input: PickSceneClipRequest): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  const clip = clipAt(state, index, ['clips', 'scenes', index])
  const take = clip.takes.find((t) => t.id === input.jobId)
  if (!take || !clip.stored.jobIds.includes(input.jobId)) throw invalid(['jobId'], 'Lượt này không thuộc cảnh — tải lại')
  if (take.status !== 'done') throw invalid(['jobId'], 'Lượt này chưa tạo xong')
  if (!take.videos[input.video]) throw invalid(['video'], 'Video không còn')
  // Chọn lại đúng bản người dùng đã chọn → giữ tick; bản tự chọn chưa có tick nên lưu thành bản chọn, tick = false.
  const same = !clip.pickAuto && clip.pick?.jobId === input.jobId && clip.pick.video === input.video
  const clips = state.clips.map((c) => c.stored)
  clips[index] = { ...clip.stored, pick: { jobId: input.jobId, video: input.video }, checked: same ? clip.stored.checked : false }
  return writeRow(deps, state.row, { clips: { scenes: clips } })
}

/** Đặt bản sửa tay prompt cảnh (`null` = dùng lại bản ghép). Không tạo job; bản đã chọn có thể thành "theo prompt cũ". */
export async function setSceneClipPrompt(deps: ProjectDeps, id: string, index: number, input: SceneClipPromptRequest): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  const clip = clipAt(state, index, ['clips', 'scenes', index])
  const clips = state.clips.map((c) => c.stored)
  clips[index] = { ...clip.stored, prompt: input.prompt === null ? null : input.prompt.trim() }
  return writeRow(deps, state.row, { clips: { scenes: clips } })
}

/** Tick / bỏ tick "Đạt" — chỉ khi cảnh đã có clip đã chọn (kể cả bản tự chọn: tick thì lưu luôn bản đó thành bản chọn). */
export async function checkSceneClip(deps: ProjectDeps, id: string, index: number, input: CheckSceneClipRequest): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  const clip = clipAt(state, index, ['clips', 'scenes', index])
  if (input.checked && !clip.ready) throw invalid(['checked'], notPicked(index))
  const clips = state.clips.map((c) => c.stored)
  const checked = input.checked && clip.ready
  clips[index] = { ...clip.stored, pick: checked ? clip.pick : clip.stored.pick, checked }
  return writeRow(deps, state.row, { clips: { scenes: clips } })
}

/* ---------- Ghép ---------- */

/**
 * "Ghép video": mọi cảnh phải có clip đã chọn (thiếu → 400 path `clips.scenes.<i>`), ít nhất 2 cảnh. Job `montage` (khung
 * hình / thời lượng của brief, `clips` = bản chọn theo thứ tự cảnh) + enqueue `studio.concat` cùng transaction. Không đổi
 * dòng dự án (chỉ kiểm `revision`).
 */
export async function createMontage(deps: StudioDeps, id: string, input: CreateMontageRequest): Promise<VideoProjectDto> {
  const state = await loadState(deps.db, id, input.revision)
  if (!state.script || !state.clips.length) throw invalid(['clips'], 'Chưa có kịch bản để ghép')
  const missing = state.clips.flatMap((c, i) => (c.ready ? [] : [{ path: ['clips', 'scenes', i], message: notPicked(i) }]))
  if (missing.length) throw invalidMany(missing)
  if (state.clips.length < 2) throw invalid(['clips'], 'Cần ít nhất 2 cảnh để ghép — video 1 cảnh dùng luôn clip của cảnh đó')
  await studioPreflight(deps, [], false)
  const now = deps.now?.() ?? new Date()
  const title = state.script.title.trim() || state.story?.title.trim() || ''
  const brief = VideoBrief.safeParse(state.brief)
  const script = VideoScript.safeParse(state.script)
  await deps.db.transaction(async (tx) => {
    const [cur] = await tx
      .select({ revision: videoProjects.revision })
      .from(videoProjects)
      .where(eq(videoProjects.id, state.row.id))
      .for('update')
    if (!cur || cur.revision !== input.revision) throw projectConflict()
    await lockVideoJobs(tx)
    await assertVideoSlot(tx, now)
    const [job] = await tx
      .insert(videoJobs)
      .values({
        kind: 'montage',
        idea: state.brief.idea || null,
        prompt: `Ghép ${state.clips.length} cảnh${title ? ` — ${title}` : ''}`,
        aspect: state.brief.aspect,
        durationSec: state.brief.durationSec,
        referenceAssetIds: [],
        clips: state.clips.map((c) => c.pick!),
        brief: brief.success ? brief.data : null,
        script: script.success ? script.data : null,
        projectId: state.row.id,
        createdAt: now,
      })
      .returning({ id: videoJobs.id })
    await deps.jobs.send('studio.concat', { videoJobId: job!.id }, { db: bossDbFor(tx) })
  })
  return getVideoProject(deps.db, id)
}
