import { z } from 'zod'

/**
 * Public, build-time configuration. Everything here is compiled into the browser bundle,
 * so it must NEVER hold a secret. Backend secrets (SECRET_KEY, DATABASE_NEW_URL, REDIS_URL,
 * MAIL_*, API keys …) live only in the Railway service variables.
 *
 * See STUDYHUB_ENVIRONMENT_AND_DEPLOYMENT.md for the full variable reference.
 */
const schema = z.object({
  /** Same-origin path that reaches the API. Vercel rewrites it in production, Vite proxies it in dev. */
  VITE_API_BASE_PATH: z.string().startsWith('/').default('/api'),
  /**
   * Public origin of the Railway API, e.g. https://studyhub-api.up.railway.app. Used ONLY for
   * Socket.IO, SSE streams and large uploads, which must bypass the Vercel proxy.
   * Leave empty in local development: those calls then go through the dev proxy.
   */
  VITE_DIRECT_API_ORIGIN: z
    .union([z.literal(''), z.url()])
    .default('')
    .transform((v) => v.replace(/\/+$/, '')),
  /**
   * Firebase WEB config for push notifications (Firebase console -> Project settings). These values
   * are public by design. Push stays off unless API key, project id, sender id, app id and the
   * VAPID key are all set (the same rule as services/push_config.py on the server).
   */
  VITE_FIREBASE_API_KEY: z.string().trim().default(''),
  VITE_FIREBASE_AUTH_DOMAIN: z.string().trim().default(''),
  VITE_FIREBASE_PROJECT_ID: z.string().trim().default(''),
  VITE_FIREBASE_STORAGE_BUCKET: z.string().trim().default(''),
  VITE_FIREBASE_MESSAGING_SENDER_ID: z.string().trim().default(''),
  VITE_FIREBASE_APP_ID: z.string().trim().default(''),
  VITE_FIREBASE_VAPID_KEY: z.string().trim().default(''),
})

export type PublicEnv = z.infer<typeof schema>

export function parseEnv(raw: Record<string, unknown>): PublicEnv {
  const result = schema.safeParse(raw)
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Invalid frontend environment (${problems}). Check frontend/.env.example.`)
  }
  return result.data
}

export const env = parseEnv(import.meta.env)
