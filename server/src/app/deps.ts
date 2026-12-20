// Dựng phụ thuộc của api từ config — tách khỏi main.ts để test được mà không khởi động tiến trình.
import type { PgBoss } from 'pg-boss'
import { createSecretCipher, type SecretCipher } from '../adapters/crypto/index.ts'
import { createMediaStores, type MediaStores } from '../adapters/media/index.ts'
import { createVideoStudioClient, type VideoStudioClient } from '../adapters/video-studio/index.ts'
import { createMetaClients, type ConnectionsDeps } from '../modules/connections/index.ts'
import type { Config } from '../platform/config/index.ts'
import type { Db } from '../platform/db/index.ts'
import { createJobSender } from '../platform/jobs/index.ts'
import type { Logger } from '../platform/log/index.ts'
import type { PrivacyDeps } from './privacy.ts'
import type { WebhooksDeps } from './webhooks.ts'

/**
 * Bộ mã hoá bí mật từ `APP_ENCRYPTION_KEYS` + `APP_ENCRYPTION_ACTIVE_KEY`. Config đã bảo đảm production
 * luôn có cặp hợp lệ; dev không đặt (không chạy qua `npm run dev`) → `null` (lưu khoá trả
 * `ENCRYPTION_NOT_CONFIGURED`).
 */
export function cipherFromConfig(config: Pick<Config, 'APP_ENCRYPTION_KEYS' | 'APP_ENCRYPTION_ACTIVE_KEY'>): SecretCipher | null {
  if (!config.APP_ENCRYPTION_KEYS || !config.APP_ENCRYPTION_ACTIVE_KEY) return null
  return createSecretCipher({ keys: config.APP_ENCRYPTION_KEYS, activeKeyId: config.APP_ENCRYPTION_ACTIVE_KEY })
}

/** Kho ảnh/file Cloudinary (AD-14) từ config cho logo hồ sơ (Story 3.1); thiếu `CLOUDINARY_URL` → kho chưa cấu hình. */
export function mediaStoresFromConfig(config: Pick<Config, 'CLOUDINARY_URL' | 'CLOUDINARY_FOLDER'>): MediaStores {
  return createMediaStores({ CLOUDINARY_URL: config.CLOUDINARY_URL, CLOUDINARY_FOLDER: config.CLOUDINARY_FOLDER })
}

/** Story 10.1: client sidecar Xưởng video; thiếu `VIDEO_STUDIO_URL` / `VIDEO_STUDIO_TOKEN` → "chưa cấu hình". */
export function videoStudioFromConfig(config: Pick<Config, 'VIDEO_STUDIO_URL' | 'VIDEO_STUDIO_TOKEN'>): VideoStudioClient {
  return createVideoStudioClient({ VIDEO_STUDIO_URL: config.VIDEO_STUDIO_URL, VIDEO_STUDIO_TOKEN: config.VIDEO_STUDIO_TOKEN })
}

/** Phần `ai` của `buildApp` cho entrypoint thật. */
export function aiOptionsFromConfig(config: Pick<Config, 'APP_ENCRYPTION_KEYS' | 'APP_ENCRYPTION_ACTIVE_KEY'>): { cipher: SecretCipher | null } {
  return { cipher: cipherFromConfig(config) }
}

/**
 * Phần `connections` của `buildApp` (Story 2.2, 2.3): client Graph + Threads dựng từ config (fake khi `META_FAKE=1`),
 * mã hoá token bằng cùng khoá chủ với khoá OpenAI. Story 4.2: `jobs` (pg-boss của api) để xác nhận trang enqueue
 * `connections.subscribe_page` trong cùng transaction.
 */
export function connectionsOptionsFromConfig(
  config: Config,
  db: Db,
  logger: Logger,
  boss: Pick<PgBoss, 'send'>,
): Omit<ConnectionsDeps, 'db' | 'events' | 'log'> {
  const { graph, threads } = createMetaClients({ config, db, log: logger.child({ component: 'meta' }) })
  return {
    graph,
    threads,
    jobs: createJobSender(boss),
    cipher: cipherFromConfig(config),
    config: {
      META_APP_ID: config.META_APP_ID,
      META_APP_SECRET: config.META_APP_SECRET,
      META_LOGIN_CONFIG_ID: config.META_LOGIN_CONFIG_ID,
      META_GRAPH_VERSION: config.META_GRAPH_VERSION,
      META_FAKE: config.META_FAKE,
      PUBLIC_BASE_URL: config.PUBLIC_BASE_URL,
      WEB_BASE_URL: config.WEB_BASE_URL,
      THREADS_APP_ID: config.THREADS_APP_ID,
      THREADS_APP_SECRET: config.THREADS_APP_SECRET,
    },
  }
}

/**
 * Phần `webhooks` của `buildApp` (Story 4.1, AD-4): hàng đợi `webhook.route` (pg-boss của api), verify token
 * (`META_VERIFY_TOKEN`) + app secret của từng app, gốc công khai để dựng URL callback hiển thị ở Cài đặt.
 */
export function webhooksOptionsFromConfig(
  config: Pick<Config, 'META_VERIFY_TOKEN' | 'META_APP_SECRET' | 'THREADS_APP_SECRET' | 'THREADS_WEBHOOK_SECRET' | 'PUBLIC_BASE_URL'>,
  boss: Pick<PgBoss, 'send'>,
): Omit<WebhooksDeps, 'db' | 'log'> {
  return {
    jobs: createJobSender(boss),
    ...(config.META_VERIFY_TOKEN ? { verifyToken: config.META_VERIFY_TOKEN } : {}),
    ...(config.META_APP_SECRET ? { metaAppSecret: config.META_APP_SECRET } : {}),
    // Story 9.4: `THREADS_WEBHOOK_SECRET` (tuỳ chọn) thay secret ký webhook Threads khi xác nhận bằng sự kiện thật cho
    // kết quả khác giả định (runbook mục 10); không đặt → `THREADS_APP_SECRET` như cũ.
    ...(config.THREADS_WEBHOOK_SECRET || config.THREADS_APP_SECRET
      ? { threadsAppSecret: config.THREADS_WEBHOOK_SECRET ?? config.THREADS_APP_SECRET }
      : {}),
    publicBaseUrl: config.PUBLIC_BASE_URL,
  }
}

/**
 * Phần `privacy` của `buildApp` (Story 9.1, AD-22): app secret để verify `signed_request`, gốc công khai cho URL trạng
 * thái, tên + email đơn vị vận hành cho trang chính sách (tuỳ chọn).
 */
export function privacyOptionsFromConfig(
  config: Pick<Config, 'META_APP_SECRET' | 'THREADS_APP_SECRET' | 'PUBLIC_BASE_URL' | 'PRIVACY_CONTROLLER_NAME' | 'PRIVACY_CONTACT_EMAIL'>,
): Omit<PrivacyDeps, 'db' | 'events' | 'log'> {
  return {
    ...(config.META_APP_SECRET ? { metaAppSecret: config.META_APP_SECRET } : {}),
    // Story 9.4: callback gỡ app / xoá dữ liệu của Threads app.
    ...(config.THREADS_APP_SECRET ? { threadsAppSecret: config.THREADS_APP_SECRET } : {}),
    publicBaseUrl: config.PUBLIC_BASE_URL,
    operator: { name: config.PRIVACY_CONTROLLER_NAME, email: config.PRIVACY_CONTACT_EMAIL },
  }
}
