// Bước 5 "Video" — cách "Từng cảnh rồi ghép" (Story 10.6). Mỗi cảnh một clip Muse (prompt + ảnh riêng của cảnh), chọn bản
// đạt, tick "Đạt", tạo lại riêng cảnh hỏng hoặc sửa prompt cảnh đó, rồi "Ghép video" (ffmpeg ở sidecar, video ghép hiện ở
// Thư viện video).
// - Đầu phần: "Tạo clip cho N cảnh còn thiếu" kèm "≈ N lượt Muse, mỗi lượt vài phút, chạy lần lượt" (băng "Prompt đã cũ" nằm
//   ở đầu bước Video, `VideoProject.tsx`).
// - Mỗi cảnh một thẻ: trái = số cảnh, mốc giây, lời + người nói, dải ảnh gửi Muse (nhãn), "Xem / sửa prompt cảnh"; phải =
//   các lượt (mới nhất trước) với trình phát từng bản + "Chọn bản này", trạng thái job, Tạo clip / Tạo lại, ô tick "Đạt",
//   nhãn "Clip theo prompt cũ".
// - Cuối phần: "Ghép video" (mờ khi còn cảnh chưa có clip), cảnh báo cảnh chưa tick / clip cũ, danh sách video ghép.
// Hỏi lại khi còn clip đang chạy: `useVideoProject` (`projectPollInterval`). Không log prompt / lời thoại.
import { AlertTriangle, Check, Clapperboard, Download, Film, Pencil, RefreshCw } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { VIDEO_PROMPT_MAX, VIDEO_PROMPT_MIN, sceneClipsBlocker, type VideoJobDto, type VideoMuseImage, type VideoProjectDto, type VideoSceneClipDto, type VideoSceneDraft } from '@ottm/shared'
import { errorMessageOf } from '../lib/error-messages'
import { JOB_STATUS_LABEL, JOB_STATUS_TONE, secondsText, shortTime, videoDownloadUrl, videoFileName } from '../lib/studio'
import { castLabel, clipActive, clipsToGenerate, montageState, sceneListText, takeStatusText, type useProjectEditor } from '../lib/studio-project'
import { Button, Chip, Textarea, cn } from './ui'

type Editor = ReturnType<typeof useProjectEditor>

const fmtSec = (n: number) => n.toFixed(1).replace('.', ',')

/** Gợi ý khi xem clip trước khi tick "Đạt". */
export const CLIP_CHECK_HINT = 'dấu tiếng Việt, khẩu hình, nhãn sản phẩm, tay / mặt'

export function SceneClipsStep({ editor, project, loggedIn }: { editor: Editor; project: VideoProjectDto; loggedIn: boolean }) {
  const scenes = project.script?.scenes ?? []
  const clips = project.clips.scenes
  const missing = clipsToGenerate(project)
  const montage = montageState(project)
  const busy = editor.busy !== null
  // Cùng điều kiện với server (`sceneClipsBlocker`): kịch bản + nhân vật đã duyệt và không cũ, prompt từng cảnh đã có (lượt
  // AI "Ghép từ kịch bản") và không cũ. Có lý do → khoá nút, hiện lý do.
  const prompted = clips.length > 0 && clips.every((c) => c.prompt !== null)
  const blocker = sceneClipsBlocker(project, prompted)
  const canCreate = loggedIn && blocker === null && !busy

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium">Clip từng cảnh</span>
          <span className="text-xs text-muted-foreground">
            {blocker
              ? blocker
              : missing.length
                ? `≈ ${missing.length} lượt Muse, mỗi lượt vài phút, chạy lần lượt`
                : 'Mọi cảnh đã có clip hoặc đang tạo.'}
          </span>
        </div>
        {missing.length > 0 && (
          <Button variant="primary" icon={<Clapperboard size={15} />} disabled={!canCreate} onClick={() => void editor.clips(missing)}>
            Tạo clip cho {missing.length} cảnh còn thiếu
          </Button>
        )}
      </div>
      {clips.length === 0 ? (
        <p className="rounded-md bg-slate-50 px-3 py-3 text-sm text-muted-foreground">Chưa có kịch bản — viết và duyệt kịch bản trước.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {clips.map((clip) => {
            const scene = scenes[clip.index]
            return scene ? <ClipCard key={clip.index} editor={editor} project={project} clip={clip} scene={scene} canCreate={canCreate} /> : null
          })}
        </ul>
      )}
      <div className="flex flex-col gap-3 border-t border-border pt-4">
        {montage.unchecked.length > 0 && montage.ready && (
          <Warning>Cảnh {sceneListText(montage.unchecked)} chưa tick "Đạt" — vẫn ghép được, nên xem lại trước.</Warning>
        )}
        {montage.stale.length > 0 && <Warning>Cảnh {sceneListText(montage.stale)} đang dùng clip theo prompt cũ.</Warning>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {montage.ready
              ? `Nối ${clips.length} clip đã chọn theo thứ tự cảnh — không tốn lượt Muse.`
              : clips.length < 2
                ? 'Cần ít nhất 2 cảnh để ghép.'
                : `Cảnh ${sceneListText(montage.missing)} chưa có clip đã chọn.`}
          </span>
          <Button variant="primary" icon={<Film size={15} />} disabled={!montage.ready || busy} onClick={() => void editor.montage()}>
            Ghép video
          </Button>
        </div>
        <MontageList montages={project.clips.montages} />
      </div>
    </div>
  )
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  )
}

function ClipCard({
  editor,
  project,
  clip,
  scene,
  canCreate,
}: {
  editor: Editor
  project: VideoProjectDto
  clip: VideoSceneClipDto
  scene: VideoSceneDraft
  canCreate: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const busy = editor.busy !== null
  const cast = project.story?.cast ?? []
  const n = clip.index + 1
  const line = scene.line.trim()
  const voice = project.brief.voice
  const speaker = scene.speaker ? castLabel(cast, scene.speaker) : voice === 'voiceover' ? 'Giọng đọc' : ''
  const active = clipActive(clip)
  const draftLen = draft.trim().length
  const draftOk = draftLen >= VIDEO_PROMPT_MIN && draftLen <= VIDEO_PROMPT_MAX

  const openEditor = () => {
    setDraft(clip.prompt ?? '')
    setEditing((e) => !e)
  }
  const savePrompt = async (prompt: string | null) => {
    if (await editor.clipPrompt(clip.index, prompt)) setEditing(false)
  }

  return (
    <li className="grid grid-cols-1 gap-4 rounded-md border border-border p-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-sm font-medium">
          Cảnh {n} <span className="font-normal text-muted-foreground">· {fmtSec(scene.startSec)}–{fmtSec(scene.endSec)} giây</span>
        </span>
        {line ? (
          <p className="text-sm">
            {speaker ? <span className="text-muted-foreground">{speaker}: </span> : null}“{line}”
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">Không lời</p>
        )}
        <ImageStrip images={clip.images} />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" icon={<Pencil size={13} />} aria-expanded={editing} disabled={busy || clip.prompt === null} onClick={openEditor}>
            Xem / sửa prompt cảnh
          </Button>
          {clip.promptManual && <Chip tone="primary">Prompt sửa tay</Chip>}
        </div>
        {editing && (
          <div className="flex flex-col gap-2">
            <Textarea rows={8} maxLength={VIDEO_PROMPT_MAX} value={draft} onChange={(e) => setDraft(e.target.value)} className="font-mono text-[12px]" disabled={busy} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {draft.length}/{VIDEO_PROMPT_MAX}
              </span>
              <div className="flex flex-wrap gap-2">
                {clip.promptManual && (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void savePrompt(null)}>
                    Dùng lại bản ghép
                  </Button>
                )}
                <Button size="sm" variant="primary" disabled={busy || !draftOk || draft.trim() === (clip.prompt ?? '').trim()} onClick={() => void savePrompt(draft)}>
                  Lưu
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        {clip.takes.length === 0 ? (
          <div className="flex h-24 items-center justify-center rounded-md bg-slate-50 text-sm text-muted-foreground">Chưa có clip</div>
        ) : (
          <ul className="flex flex-col gap-2">
            {clip.takes.map((take, i) => (
              <TakeRow key={take.id} editor={editor} clip={clip} take={take} order={clip.takes.length - i} />
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className={cn('inline-flex items-center gap-2 text-sm', !clip.ready && 'text-muted-foreground')}>
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={clip.checked}
              disabled={busy || !clip.ready}
              onChange={(e) => void editor.checkClip(clip.index, e.target.checked)}
            />
            <span>
              Đạt <span className="text-xs text-muted-foreground">({CLIP_CHECK_HINT})</span>
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {clip.stale && <Chip tone="warning">Clip theo prompt cũ</Chip>}
            <Button
              size="sm"
              variant={clip.takes.length ? 'secondary' : 'primary'}
              icon={clip.takes.length ? <RefreshCw size={13} /> : <Clapperboard size={13} />}
              disabled={!canCreate || active}
              onClick={() => void editor.clips([clip.index])}
            >
              {clip.takes.length ? 'Tạo lại' : 'Tạo clip'}
            </Button>
          </div>
        </div>
      </div>
    </li>
  )
}

/** Dải ảnh gửi Muse của cảnh (thứ tự Image 1…N, kèm nhãn). */
function ImageStrip({ images }: { images: readonly VideoMuseImage[] }) {
  if (!images.length) return <p className="text-xs text-muted-foreground">Không gửi kèm ảnh — Muse tự dựng hình theo prompt.</p>
  return (
    <ul className="flex flex-wrap gap-2">
      {images.map((m, i) => (
        <li key={m.assetId} className="flex w-16 flex-col gap-1">
          <div className="relative h-16 w-16 overflow-hidden rounded-md border border-border bg-slate-50">
            {m.url ? (
              <img src={m.url} alt={m.label} className="h-full w-full object-cover" />
            ) : (
              <span className="flex h-full items-center justify-center text-center text-[10px] text-muted-foreground">Ảnh không còn</span>
            )}
            <span className="absolute left-1 top-1 rounded bg-white/90 px-1 text-[10px] font-medium">{i + 1}</span>
          </div>
          <span className="line-clamp-2 text-[10px] leading-tight text-muted-foreground">{m.label}</span>
        </li>
      ))}
    </ul>
  )
}

/** Một lượt tạo clip: trạng thái + từng bản video với "Chọn bản này". */
function TakeRow({ editor, clip, take, order }: { editor: Editor; clip: VideoSceneClipDto; take: VideoJobDto; order: number }) {
  const busy = editor.busy !== null
  const waiting = takeStatusText(take)
  return (
    <li className="flex min-w-0 flex-col gap-1.5 rounded-md bg-slate-50 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          Lượt {order} · {shortTime(take.createdAt)}
        </span>
        <Chip tone={JOB_STATUS_TONE[take.status]}>{JOB_STATUS_LABEL[take.status]}</Chip>
      </div>
      {waiting ? (
        <p className="text-sm text-muted-foreground">{waiting}</p>
      ) : take.status === 'failed' ? (
        <p className="text-sm text-danger">{errorMessageOf({ code: take.errorCode ?? 'VIDEO_FAILED' })}</p>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {take.videos.map((v, i) => {
            const picked = clip.pick?.jobId === take.id && clip.pick.video === i
            return (
              <div key={v.url} className="flex min-w-0 flex-col gap-1">
                <video controls preload="metadata" src={v.url} className={cn('max-h-56 w-full rounded-md bg-black', picked && 'ring-2 ring-primary')} />
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                  <span>{v.durationSec ? secondsText(v.durationSec) : `Bản ${i + 1}`}</span>
                  {picked ? (
                    <span className="inline-flex items-center gap-1 font-medium text-primary">
                      <Check size={12} /> Đang chọn
                    </span>
                  ) : (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void editor.pickClip(clip.index, take.id, i)}>
                      Chọn bản này
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </li>
  )
}

/** Video ghép của dự án (mới nhất trước): trình phát + Tải về, hoặc trạng thái / câu lỗi. */
function MontageList({ montages }: { montages: readonly VideoJobDto[] }) {
  if (!montages.length) return null
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">Video ghép</span>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {montages.map((m) => (
          <li key={m.id} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-2">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{shortTime(m.createdAt)}</span>
              <Chip tone={JOB_STATUS_TONE[m.status]}>{JOB_STATUS_LABEL[m.status]}</Chip>
            </div>
            {m.status === 'done' && m.videos[0] ? (
              <>
                <video controls preload="metadata" src={m.videos[0].url} className="max-h-80 w-full rounded-md bg-black" />
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{secondsText(m.durationSec)}</span>
                  <a
                    href={videoDownloadUrl(m.videos[0].url)}
                    download={videoFileName(m, 0, m.videos[0].format)}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    <Download size={13} /> Tải về
                  </a>
                </div>
              </>
            ) : (
              <p className={cn('rounded-md bg-slate-50 px-3 py-6 text-center text-sm', m.status === 'failed' ? 'text-danger' : 'text-muted-foreground')}>
                {m.status === 'failed'
                  ? errorMessageOf({ code: m.errorCode ?? 'VIDEO_FAILED' })
                  : m.status === 'running'
                    ? 'Đang ghép các clip…'
                    : 'Đang chờ tới lượt ghép…'}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
