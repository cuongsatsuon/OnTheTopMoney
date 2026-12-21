// Xưởng video (Story 10.1 / 10.2 / 10.3, AD-25). Route dưới /api/v1 → guard auth (chỉ chủ shop); route ghi được kiểm
// Origin + rate-limit bởi auth plugin.
// - `GET /api/v1/studio/status` → `StudioStatusResponse` (không ném khi sidecar không trả lời: `reachable=false`).
// - `POST /api/v1/studio/muse/login {email}` · `/muse/confirm {otp}` · `/muse/logout` → `StudioStatusResponse`.
// - Dự án video (Story 10.3): `GET /studio/projects` → `{projects}` · `POST /studio/projects` → 201 `VideoProjectDto` ·
//   `GET|PATCH|DELETE /studio/projects/:id` · `POST /studio/projects/:id/{approve|keep|restore}` → DTO ·
//   `POST /studio/projects/:id/{story|script|prompt}` (AI, cần `events`) → DTO.
// - Thư viện (Story 10.4): `GET|POST /studio/characters` · `GET|PATCH|DELETE /studio/characters/:id` ·
//   `POST /studio/characters/:id/{portraits|angles}` (AI tạo ảnh — cần `jobs` + `cipher` như `/media-assets/generate`) ·
//   `GET|POST /studio/product-sets` · `GET|PATCH|DELETE /studio/product-sets/:id`.
// - Storyboard (Story 10.5): `POST /studio/projects/:id/storyboard/frames {revision, scenes}` ·
//   `POST /studio/projects/:id/storyboard/frames/:index/edit {revision, instruction}` (AI tạo ảnh — cần `jobs` + `cipher`) ·
//   `POST /studio/projects/:id/storyboard/frames/:index/pick {revision, assetId}` → `VideoProjectDto`.
// - Từng cảnh rồi ghép (Story 10.6): `POST /studio/projects/:id/clips {revision, scenes}` (tạo clip cảnh — cần `jobs`) ·
//   `POST /studio/projects/:id/clips/:index/{pick|prompt|check}` · `POST /studio/projects/:id/montage {revision}` (ghép — cần
//   `jobs`) → `VideoProjectDto`.
// - `GET /api/v1/studio/jobs` → `{jobs}` · `POST /api/v1/studio/jobs` (tự viết prompt / Tạo lại, hoặc `{projectId}`) → 202
//   `VideoJobDto` (cần `jobs`) · `DELETE /api/v1/studio/jobs/:id` → 204.
// Không log email / OTP / brief / cốt truyện / kịch bản / góp ý / prompt / mô tả nhân vật / câu sửa khung (body không vào
// log request).
import {
  ApproveVideoProjectRequest,
  CheckSceneClipRequest,
  CreateMontageRequest,
  CreateSceneClipsRequest,
  CreateStudioCharacterRequest,
  CreateStudioProductSetRequest,
  CreateVideoProjectRequest,
  EditFrameRequest,
  GenerateAnglesRequest,
  GenerateFramesRequest,
  KeepVideoProjectRequest,
  MuseConfirmRequest,
  MuseLoginRequest,
  PatchStudioCharacterRequest,
  PatchStudioProductSetRequest,
  PatchVideoProjectRequest,
  PickFrameRequest,
  PickSceneClipRequest,
  RestoreVersionRequest,
  RevisionRequest,
  SceneClipPromptRequest,
  StudioCharacterDto,
  StudioCharactersResponse,
  StudioProductSetDto,
  StudioProductSetsResponse,
  StudioStatusResponse,
  VIDEO_SCENES_MAX,
  VideoAiRequest,
  VideoJobDto,
  VideoJobsResponse,
  VideoProjectDto,
  VideoProjectsResponse,
  parseCreateVideoJobRequest,
} from '@ottm/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { MediaStores } from '../adapters/media/index.ts'
import type { VideoStudioClient } from '../adapters/video-studio/index.ts'
import type { Db } from '../platform/db/index.ts'
import type { JobSender } from '../platform/jobs/index.ts'
import type { Logger } from '../platform/log/index.ts'
import type { RequestImagesDeps } from '../modules/content/index.ts'
import {
  approveVideoProject,
  checkSceneClip,
  createMontage,
  createSceneClips,
  pickSceneClip,
  setSceneClipPrompt,
  confirmMuseLogin,
  createProjectVideoJob,
  createStudioCharacter,
  createStudioProductSet,
  createVideoJob,
  createVideoProject,
  deleteStudioCharacter,
  deleteStudioProductSet,
  deleteVideoJob,
  deleteVideoProject,
  editStoryboardFrame,
  generateCharacterAngles,
  generateCharacterPortraits,
  generateStoryboardFrames,
  getStudioCharacter,
  getStudioProductSet,
  getStudioStatus,
  getVideoProject,
  keepVideoProject,
  listStudioCharacters,
  listStudioProductSets,
  listVideoJobs,
  listVideoProjects,
  logoutMuse,
  patchStudioCharacter,
  patchStudioProductSet,
  patchVideoProject,
  pickStoryboardFrame,
  restoreVideoProjectVersion,
  startMuseLogin,
  writeProjectPrompt,
  writeProjectScript,
  writeProjectStory,
  type ProjectAiDeps,
} from '../modules/studio/index.ts'
import { runAbortable } from './ai-request.ts'

export interface StudioRouteDeps {
  db: Db
  studio: VideoStudioClient
  media: MediaStores
  /** Có thì mới đăng ký `POST /studio/jobs`. */
  jobs?: JobSender | undefined
  /** Có (cần `events`) thì mới đăng ký `POST /studio/projects/:id/{story|script|prompt}`. */
  ai?: ProjectAiDeps | undefined
  /**
   * Story 10.4: có thì mới đăng ký `POST /studio/characters/:id/{portraits|angles}` (enqueue `content.image.generate`);
   * Story 10.5: cả `POST /studio/projects/:id/storyboard/frames` và `…/frames/:index/edit`.
   */
  images?: Pick<RequestImagesDeps, 'jobs' | 'cipher'> | undefined
  log?: Logger | undefined
  now?: (() => Date) | undefined
}

const IdParams = z.object({ id: z.uuid() })
/** Story 10.5: cảnh 0-based trong đường dẫn khung storyboard. */
const FrameParams = z.object({ id: z.uuid(), index: z.coerce.number().int().min(0).max(VIDEO_SCENES_MAX - 1) })

export function registerStudio(app: FastifyInstance, deps: StudioRouteDeps): void {
  const now = () => deps.now?.() ?? new Date()
  const projectDeps = { db: deps.db, now }

  app.get('/api/v1/studio/status', async (): Promise<StudioStatusResponse> => StudioStatusResponse.parse(await getStudioStatus(deps)))

  app.post('/api/v1/studio/muse/login', async (req): Promise<StudioStatusResponse> => {
    const { email } = MuseLoginRequest.parse(req.body ?? {})
    return StudioStatusResponse.parse(await startMuseLogin(deps, email))
  })

  app.post('/api/v1/studio/muse/confirm', async (req): Promise<StudioStatusResponse> => {
    const { otp } = MuseConfirmRequest.parse(req.body ?? {})
    return StudioStatusResponse.parse(await confirmMuseLogin(deps, otp))
  })

  app.post('/api/v1/studio/muse/logout', async (): Promise<StudioStatusResponse> => StudioStatusResponse.parse(await logoutMuse(deps)))

  /* ---------- Dự án video (Story 10.3) ---------- */

  app.get('/api/v1/studio/projects', async (): Promise<VideoProjectsResponse> => VideoProjectsResponse.parse({ projects: await listVideoProjects(deps.db) }))

  app.post('/api/v1/studio/projects', async (req, reply) => {
    const input = CreateVideoProjectRequest.parse(req.body ?? {})
    return reply.code(201).send(VideoProjectDto.parse(await createVideoProject(projectDeps, input)))
  })

  app.get('/api/v1/studio/projects/:id', async (req): Promise<VideoProjectDto> => {
    const { id } = IdParams.parse(req.params)
    return VideoProjectDto.parse(await getVideoProject(deps.db, id))
  })

  app.patch('/api/v1/studio/projects/:id', async (req): Promise<VideoProjectDto> => {
    const { id } = IdParams.parse(req.params)
    const input = PatchVideoProjectRequest.parse(req.body ?? {})
    return VideoProjectDto.parse(await patchVideoProject(projectDeps, id, input))
  })

  app.post('/api/v1/studio/projects/:id/approve', async (req): Promise<VideoProjectDto> => {
    const { id } = IdParams.parse(req.params)
    const input = ApproveVideoProjectRequest.parse(req.body ?? {})
    return VideoProjectDto.parse(await approveVideoProject(projectDeps, id, input))
  })

  app.post('/api/v1/studio/projects/:id/keep', async (req): Promise<VideoProjectDto> => {
    const { id } = IdParams.parse(req.params)
    const input = KeepVideoProjectRequest.parse(req.body ?? {})
    return VideoProjectDto.parse(await keepVideoProject(projectDeps, id, input))
  })

  app.post('/api/v1/studio/projects/:id/restore', async (req): Promise<VideoProjectDto> => {
    const { id } = IdParams.parse(req.params)
    const input = RestoreVersionRequest.parse(req.body ?? {})
    return VideoProjectDto.parse(await restoreVideoProjectVersion(projectDeps, id, input))
  })

  if (deps.ai) {
    const ai = { ...deps.ai, now }
    const aiRoute = (path: 'story' | 'script' | 'prompt', write: typeof writeProjectStory) =>
      app.post(`/api/v1/studio/projects/:id/${path}`, async (req, reply): Promise<VideoProjectDto | undefined> => {
        const { id } = IdParams.parse(req.params)
        const input = VideoAiRequest.parse(req.body ?? {})
        return runAbortable(reply, async (signal) => VideoProjectDto.parse(await write(ai, id, input, signal)))
      })
    aiRoute('story', writeProjectStory)
    aiRoute('script', writeProjectScript)
    aiRoute('prompt', writeProjectPrompt)
  }

  /* ---------- Storyboard (Story 10.5) ---------- */

  app.post('/api/v1/studio/projects/:id/storyboard/frames/:index/pick', async (req): Promise<VideoProjectDto> => {
    const { id, index } = FrameParams.parse(req.params)
    const input = PickFrameRequest.parse(req.body ?? {})
    return VideoProjectDto.parse(await pickStoryboardFrame(projectDeps, id, index, input))
  })

  if (deps.images) {
    const imageDeps: RequestImagesDeps = { db: deps.db, cipher: deps.images.cipher, media: deps.media, jobs: deps.images.jobs, now }
    app.post('/api/v1/studio/projects/:id/storyboard/frames', async (req): Promise<VideoProjectDto> => {
      const { id } = IdParams.parse(req.params)
      const input = GenerateFramesRequest.parse(req.body ?? {})
      return VideoProjectDto.parse(await generateStoryboardFrames(imageDeps, id, input))
    })
    app.post('/api/v1/studio/projects/:id/storyboard/frames/:index/edit', async (req): Promise<VideoProjectDto> => {
      const { id, index } = FrameParams.parse(req.params)
      const input = EditFrameRequest.parse(req.body ?? {})
      return VideoProjectDto.parse(await editStoryboardFrame(imageDeps, id, index, input))
    })
  }

  /* ---------- Từng cảnh rồi ghép (Story 10.6) ---------- */

  app.post('/api/v1/studio/projects/:id/clips/:index/pick', async (req): Promise<VideoProjectDto> => {
    const { id, index } = FrameParams.parse(req.params)
    const input = PickSceneClipRequest.parse(req.body ?? {})
    return VideoProjectDto.parse(await pickSceneClip(projectDeps, id, index, input))
  })
  app.post('/api/v1/studio/projects/:id/clips/:index/prompt', async (req): Promise<VideoProjectDto> => {
    const { id, index } = FrameParams.parse(req.params)
    const input = SceneClipPromptRequest.parse(req.body ?? {})
    return VideoProjectDto.parse(await setSceneClipPrompt(projectDeps, id, index, input))
  })
  app.post('/api/v1/studio/projects/:id/clips/:index/check', async (req): Promise<VideoProjectDto> => {
    const { id, index } = FrameParams.parse(req.params)
    const input = CheckSceneClipRequest.parse(req.body ?? {})
    return VideoProjectDto.parse(await checkSceneClip(projectDeps, id, index, input))
  })
  if (deps.jobs) {
    const clipDeps = { db: deps.db, studio: deps.studio, media: deps.media, jobs: deps.jobs, log: deps.log, now }
    app.post('/api/v1/studio/projects/:id/clips', async (req): Promise<VideoProjectDto> => {
      const { id } = IdParams.parse(req.params)
      const input = CreateSceneClipsRequest.parse(req.body ?? {})
      return VideoProjectDto.parse(await createSceneClips(clipDeps, id, input))
    })
    app.post('/api/v1/studio/projects/:id/montage', async (req): Promise<VideoProjectDto> => {
      const { id } = IdParams.parse(req.params)
      const input = CreateMontageRequest.parse(req.body ?? {})
      return VideoProjectDto.parse(await createMontage(clipDeps, id, input))
    })
  }

  app.delete('/api/v1/studio/projects/:id', async (req, reply) => {
    const { id } = IdParams.parse(req.params)
    await deleteVideoProject(deps.db, id)
    return reply.code(204).send()
  })

  /* ---------- Thư viện nhân vật + bộ ảnh sản phẩm (Story 10.4) ---------- */

  app.get('/api/v1/studio/characters', async (): Promise<StudioCharactersResponse> =>
    StudioCharactersResponse.parse({ characters: await listStudioCharacters(deps.db, now()) }),
  )

  app.post('/api/v1/studio/characters', async (req, reply) => {
    const input = CreateStudioCharacterRequest.parse(req.body ?? {})
    return reply.code(201).send(StudioCharacterDto.parse(await createStudioCharacter(projectDeps, input)))
  })

  app.get('/api/v1/studio/characters/:id', async (req): Promise<StudioCharacterDto> => {
    const { id } = IdParams.parse(req.params)
    return StudioCharacterDto.parse(await getStudioCharacter(deps.db, id, now()))
  })

  app.patch('/api/v1/studio/characters/:id', async (req): Promise<StudioCharacterDto> => {
    const { id } = IdParams.parse(req.params)
    const input = PatchStudioCharacterRequest.parse(req.body ?? {})
    return StudioCharacterDto.parse(await patchStudioCharacter(projectDeps, id, input))
  })

  app.delete('/api/v1/studio/characters/:id', async (req, reply) => {
    const { id } = IdParams.parse(req.params)
    await deleteStudioCharacter(deps.db, id)
    return reply.code(204).send()
  })

  if (deps.images) {
    const imageDeps: RequestImagesDeps = { db: deps.db, cipher: deps.images.cipher, media: deps.media, jobs: deps.images.jobs, now }
    app.post('/api/v1/studio/characters/:id/portraits', async (req): Promise<StudioCharacterDto> => {
      const { id } = IdParams.parse(req.params)
      const { revision } = RevisionRequest.parse(req.body ?? {})
      return StudioCharacterDto.parse(await generateCharacterPortraits(imageDeps, id, revision))
    })
    app.post('/api/v1/studio/characters/:id/angles', async (req): Promise<StudioCharacterDto> => {
      const { id } = IdParams.parse(req.params)
      const input = GenerateAnglesRequest.parse(req.body ?? {})
      return StudioCharacterDto.parse(await generateCharacterAngles(imageDeps, id, input))
    })
  }

  app.get('/api/v1/studio/product-sets', async (): Promise<StudioProductSetsResponse> =>
    StudioProductSetsResponse.parse({ productSets: await listStudioProductSets(deps.db, now()) }),
  )

  app.post('/api/v1/studio/product-sets', async (req, reply) => {
    const input = CreateStudioProductSetRequest.parse(req.body ?? {})
    return reply.code(201).send(StudioProductSetDto.parse(await createStudioProductSet(projectDeps, input)))
  })

  app.get('/api/v1/studio/product-sets/:id', async (req): Promise<StudioProductSetDto> => {
    const { id } = IdParams.parse(req.params)
    return StudioProductSetDto.parse(await getStudioProductSet(deps.db, id, now()))
  })

  app.patch('/api/v1/studio/product-sets/:id', async (req): Promise<StudioProductSetDto> => {
    const { id } = IdParams.parse(req.params)
    const input = PatchStudioProductSetRequest.parse(req.body ?? {})
    return StudioProductSetDto.parse(await patchStudioProductSet(projectDeps, id, input))
  })

  app.delete('/api/v1/studio/product-sets/:id', async (req, reply) => {
    const { id } = IdParams.parse(req.params)
    await deleteStudioProductSet(deps.db, id)
    return reply.code(204).send()
  })

  /* ---------- Video ---------- */

  app.get('/api/v1/studio/jobs', async (): Promise<VideoJobsResponse> => VideoJobsResponse.parse({ jobs: await listVideoJobs(deps.db, now()) }))

  if (deps.jobs) {
    const jobs = deps.jobs
    app.post('/api/v1/studio/jobs', async (req, reply) => {
      const input = parseCreateVideoJobRequest(req.body ?? {})
      const jobDeps = { db: deps.db, studio: deps.studio, media: deps.media, jobs, log: deps.log, now }
      const job = 'projectId' in input ? await createProjectVideoJob(jobDeps, input.projectId) : await createVideoJob(jobDeps, input)
      return reply.code(202).send(VideoJobDto.parse(job))
    })
  }

  app.delete('/api/v1/studio/jobs/:id', async (req, reply) => {
    const { id } = IdParams.parse(req.params)
    await deleteVideoJob({ db: deps.db, studio: deps.studio, media: deps.media, log: deps.log, now }, id)
    return reply.code(204).send()
  })
}
