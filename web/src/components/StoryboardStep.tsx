// Bước 4 "Storyboard" của dự án video (Story 10.5) — tuỳ chọn, có thể đi thẳng tới Video.
// - Đầu bước: "Tạo khung cho N cảnh còn thiếu" (cảnh chưa có khung / khung lỗi; mỗi khung 1 ảnh AI), băng "Bước trước đã
//   đổi" + "Giữ nguyên" khi có khung cũ, câu "Bước này tuỳ chọn".
// - Mỗi cảnh một thẻ: trái = số cảnh, mốc giây, mô tả cảnh, người nói + lời, dòng "Dùng: …" (ảnh tham khảo sẽ dùng); phải =
//   khung đang chọn đúng tỉ lệ khung hình (ô chờ khi đang tạo, câu lỗi khi lỗi, nhãn "Khung cũ"), nút Tạo khung / Tạo lại,
//   Sửa khung (ô góp ý + Gửi), dải phương án nhỏ — bấm để chọn làm khung.
// - "Duyệt storyboard" → khung cảnh 1 thành ảnh số 1 gửi Muse. Hỏi lại khi còn ô đang tạo: `useVideoProject`.
// Không log mô tả cảnh / câu sửa.
import { AlertTriangle, Check, Pencil, RefreshCw, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { VIDEO_FRAME_EDIT_MAX, type VideoFrameDto, type VideoProjectDto, type VideoSceneDraft } from '@ottm/shared'
import { useApp } from '../lib/app-context'
import { FRAME_ASPECT_CLASS, castLabel, frameRefsText, framesToGenerate, type useProjectEditor } from '../lib/studio-project'
import { AiLockHint } from './AiLockHint'
import { StudioImageTile } from './StudioLibraryParts'
import { Button, Card, CardHeader, Chip, Input, cn } from './ui'

type Editor = ReturnType<typeof useProjectEditor>

const fmtSec = (n: number) => n.toFixed(1).replace('.', ',')

export function StoryboardStep({ editor, project, onNext }: { editor: Editor; project: VideoProjectDto; onNext: () => void }) {
  const { aiLock } = useApp()
  const frames = project.storyboard.frames
  const scenes = project.script?.scenes ?? []
  const missing = framesToGenerate(project)
  const busy = editor.busy !== null
  const approve = async () => {
    if (await editor.approve('storyboard')) onNext()
  }
  return (
    <Card>
      <CardHeader
        title="4 · Storyboard"
        subtitle="Khung đầu của từng cảnh — xem trước bố cục, nhân vật và sản phẩm trước khi tốn lượt Muse"
        action={project.approved.storyboard ? <Chip tone="success">Đã duyệt</Chip> : null}
      />
      <div className="flex flex-col gap-4 p-4 pt-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Bước này tuỳ chọn — có thể đi thẳng tới Video.</p>
          <div className="flex flex-wrap items-center gap-2">
            {missing.length > 0 && (
              <>
                <span className="text-xs text-muted-foreground">Mỗi khung là 1 ảnh AI</span>
                <AiLockHint locked={aiLock.locked}>
                  <Button variant="ai" icon={<Sparkles size={14} />} disabled={aiLock.locked || busy} onClick={() => void editor.frames(missing)}>
                    Tạo khung cho {missing.length} cảnh còn thiếu
                  </Button>
                </AiLockHint>
              </>
            )}
            <Button size="sm" variant="ghost" onClick={onNext}>
              Tới bước Video
            </Button>
          </div>
        </div>
        {project.stale.storyboard && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <span className="inline-flex items-center gap-2">
              <AlertTriangle size={14} /> Bước trước đã đổi — mô tả cảnh, người trong cảnh hoặc ảnh tham khảo đã đổi sau khi tạo khung. Tạo lại khung cũ, hoặc Giữ nguyên.
            </span>
            <Button size="sm" disabled={busy} onClick={() => void editor.keep('storyboard')}>
              Giữ nguyên
            </Button>
          </div>
        )}
        {frames.length === 0 ? (
          <p className="rounded-md bg-slate-50 px-3 py-3 text-sm text-muted-foreground">Chưa có kịch bản — viết và duyệt kịch bản trước.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {frames.map((frame) => {
              const scene = scenes[frame.index]
              return scene ? <FrameCard key={frame.index} editor={editor} project={project} frame={frame} scene={scene} /> : null
            })}
          </ul>
        )}
        {editor.actionError && (
          <ul className="flex flex-col gap-1 rounded-md bg-red-50 px-3 py-2 text-sm text-danger">
            {editor.actionError.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
          <Button variant="primary" icon={<Check size={14} />} disabled={busy || frames.length === 0} onClick={() => void approve()}>
            Duyệt storyboard
          </Button>
        </div>
      </div>
    </Card>
  )
}

function FrameCard({ editor, project, frame, scene }: { editor: Editor; project: VideoProjectDto; frame: VideoFrameDto; scene: VideoSceneDraft }) {
  const { aiLock } = useApp()
  const [editing, setEditing] = useState(false)
  const [instruction, setInstruction] = useState('')
  const cast = project.story?.cast ?? []
  const busy = editor.busy !== null
  const n = frame.index + 1
  const aspect = FRAME_ASPECT_CLASS[project.brief.aspect]
  const line = scene.line.trim()
  const voice = project.brief.voice
  const speaker = scene.speaker ? castLabel(cast, scene.speaker) : voice === 'voiceover' ? 'Giọng đọc' : ''
  const ready = frame.image?.status === 'ready'
  const pending = frame.image?.status === 'pending'

  const send = async () => {
    if (await editor.editFrame(frame.index, instruction)) {
      setInstruction('')
      setEditing(false)
    }
  }

  return (
    <li className="grid grid-cols-1 gap-4 rounded-md border border-border p-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-sm font-medium">
          Cảnh {n} <span className="font-normal text-muted-foreground">· {fmtSec(scene.startSec)}–{fmtSec(scene.endSec)} giây</span>
        </span>
        <p className="text-sm">{scene.shot.trim() || '(chưa có mô tả cảnh)'}</p>
        {line ? (
          <p className="text-sm text-muted-foreground">
            {speaker ? `${speaker}: ` : ''}“{line}”
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">Không lời</p>
        )}
        {scene.onScreen.length > 0 && <p className="text-xs text-muted-foreground">Trong cảnh: {scene.onScreen.map((k) => castLabel(cast, k)).join(', ')}</p>}
        <p className="text-xs text-muted-foreground">{frameRefsText(frame.refs)}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex items-start gap-3">
          <StudioImageTile
            image={frame.image}
            label={`Khung cảnh ${n}`}
            empty="Chưa có khung"
            className={cn('w-full max-w-[200px] shrink-0', aspect, frame.stale && 'ring-2 ring-amber-400')}
          />
          {frame.stale && <Chip tone="warning">Khung cũ</Chip>}
        </div>
        <div className="flex flex-wrap gap-2">
          <AiLockHint locked={aiLock.locked}>
            <Button size="sm" variant="ai" icon={frame.image ? <RefreshCw size={13} /> : <Sparkles size={13} />} disabled={aiLock.locked || busy || pending} onClick={() => void editor.frames([frame.index])}>
              {frame.image ? 'Tạo lại' : 'Tạo khung'}
            </Button>
          </AiLockHint>
          <AiLockHint locked={aiLock.locked}>
            <Button size="sm" icon={<Pencil size={13} />} disabled={aiLock.locked || busy || !ready} aria-expanded={editing} onClick={() => setEditing((e) => !e)}>
              Sửa khung
            </Button>
          </AiLockHint>
        </div>
        {editing && (
          <div className="flex flex-col gap-2 rounded-md border border-border bg-slate-50/60 p-2">
            <div className="flex flex-wrap gap-2">
              <Input
                className="min-w-0 flex-1"
                aria-label={`Sửa khung cảnh ${n}`}
                maxLength={VIDEO_FRAME_EDIT_MAX}
                placeholder="Vd: cho cô gái cầm chai bằng tay phải"
                value={instruction}
                disabled={busy}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && instruction.trim() && !busy && void send()}
              />
              <Button size="sm" variant="ai" disabled={busy || !instruction.trim()} onClick={() => void send()}>
                Gửi
              </Button>
            </div>
            <span className="text-xs text-muted-foreground">
              {instruction.length}/{VIDEO_FRAME_EDIT_MAX} — AI chỉ sửa đúng điều này, giữ nguyên người, sản phẩm và bố cục
            </span>
          </div>
        )}
        {frame.candidates.length > 1 && (
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Phương án ({frame.candidates.length}) — bấm để chọn làm khung</span>
            <ul className="flex flex-wrap gap-2">
              {frame.candidates.map((c, i) => {
                const current = c.assetId === frame.image?.assetId
                return (
                  <li key={c.assetId}>
                    <button
                      type="button"
                      disabled={busy || current || c.status !== 'ready'}
                      aria-pressed={current}
                      aria-label={`Phương án ${i + 1} của cảnh ${n}`}
                      onClick={() => void editor.pickFrame(frame.index, c.assetId)}
                      className={cn('block w-12 rounded-md disabled:cursor-default', current && 'ring-2 ring-primary ring-offset-1')}
                    >
                      <StudioImageTile image={c} label={`Phương án ${i + 1}`} className={cn('w-12', aspect)} />
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </li>
  )
}
