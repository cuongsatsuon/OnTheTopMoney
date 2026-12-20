// Xưởng video (Story 10.1 / 10.2, AD-25). Route dưới /api/v1 → guard auth (chỉ chủ shop).
// - `GET /api/v1/studio/status` → `StudioStatusResponse` (không ném khi sidecar không trả lời: `reachable=false`).
// - `POST /api/v1/studio/muse/login {email}` · `/muse/confirm {otp}` · `/muse/logout` → `StudioStatusResponse`.
// - `POST /api/v1/studio/script {brief}` → `{script}` · `POST /api/v1/studio/prompt {brief, script}` → `{prompt}` (AI, không
//   lưu; cần `events`).
// - `GET /api/v1/studio/jobs` → `{jobs}` · `POST /api/v1/studio/jobs` → 202 `VideoJobDto` (cần `jobs`) ·
//   `DELETE /api/v1/studio/jobs/:id` → 204.
// Không log email / OTP / brief / kịch bản / prompt (body không vào log request).
import {
  CreateVideoJobRequest,
  MuseConfirmRequest,
  MuseLoginRequest,
  StudioStatusResponse,
  VideoJobDto,
  VideoJobsResponse,
  VideoPromptRequest,
  VideoPromptResponse,
  VideoScriptRequest,
  VideoScriptResponse,
} from '@ottm/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { MediaStores } from '../adapters/media/index.ts'
import type { VideoStudioClient } from '../adapters/video-studio/index.ts'
import type { Db } from '../platform/db/index.ts'
import type { JobSender } from '../platform/jobs/index.ts'
import type { Logger } from '../platform/log/index.ts'
import {
  confirmMuseLogin,
  createVideoJob,
  deleteVideoJob,
  getStudioStatus,
  listVideoJobs,
  logoutMuse,
  startMuseLogin,
  writeVideoPrompt,
  writeVideoScript,
  type StudioPromptDeps,
} from '../modules/studio/index.ts'
import { runAbortable } from './ai-request.ts'

export interface StudioRouteDeps {
  db: Db
  studio: VideoStudioClient
  media: MediaStores
  /** Có thì mới đăng ký `POST /studio/jobs`. */
  jobs?: JobSender | undefined
  /** Có (cần `events`) thì mới đăng ký `POST /studio/script` + `POST /studio/prompt`. */
  ai?: StudioPromptDeps | undefined
  log?: Logger | undefined
  now?: (() => Date) | undefined
}

const IdParams = z.object({ id: z.uuid() })

export function registerStudio(app: FastifyInstance, deps: StudioRouteDeps): void {
  const now = () => deps.now?.() ?? new Date()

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

  if (deps.ai) {
    const ai = deps.ai
    app.post('/api/v1/studio/script', async (req, reply): Promise<VideoScriptResponse | undefined> => {
      const input = VideoScriptRequest.parse(req.body ?? {})
      return runAbortable(reply, async (signal) => VideoScriptResponse.parse(await writeVideoScript(ai, input, signal)))
    })
    app.post('/api/v1/studio/prompt', async (req, reply): Promise<VideoPromptResponse | undefined> => {
      const input = VideoPromptRequest.parse(req.body ?? {})
      return runAbortable(reply, async (signal) => VideoPromptResponse.parse(await writeVideoPrompt(ai, input, signal)))
    })
  }

  app.get('/api/v1/studio/jobs', async (): Promise<VideoJobsResponse> => VideoJobsResponse.parse({ jobs: await listVideoJobs(deps.db, now()) }))

  if (deps.jobs) {
    const jobs = deps.jobs
    app.post('/api/v1/studio/jobs', async (req, reply) => {
      const input = CreateVideoJobRequest.parse(req.body ?? {})
      const job = await createVideoJob({ db: deps.db, studio: deps.studio, media: deps.media, jobs, log: deps.log, now }, input)
      return reply.code(202).send(VideoJobDto.parse(job))
    })
  }

  app.delete('/api/v1/studio/jobs/:id', async (req, reply) => {
    const { id } = IdParams.parse(req.params)
    await deleteVideoJob({ db: deps.db, studio: deps.studio, media: deps.media, log: deps.log, now }, id)
    return reply.code(204).send()
  })
}
