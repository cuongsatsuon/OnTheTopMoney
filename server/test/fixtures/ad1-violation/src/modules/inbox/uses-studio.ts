// Vi phạm AD-25: module khác studio gọi adapters/video-studio (chỉ modules/studio và entrypoint được gọi).
import { createVideoStudioClient } from '../../adapters/video-studio/index.ts'

export const studio = createVideoStudioClient()
