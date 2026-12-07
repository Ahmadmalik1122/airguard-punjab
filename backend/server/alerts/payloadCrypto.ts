import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import type { AlertsConfig } from './config'

/**
 * Encryption-at-rest for queued email payloads.
 *
 * Rendered emails contain verification / manage / unsubscribe URLs. Those
 * URLs must work when the queue is drained, but the raw capability tokens must
 * not be readable from a database file, WAL file or backup. Payloads are
 * therefore stored as AES-256-GCM ciphertext:
 *
 *   enc:v1:<base64(iv || ciphertext || authTag)>
 *
 * The key is a dedicated `ALERT_PAYLOAD_ENCRYPTION_KEY` in production. For
 * development and tests it is derived from the existing token secrets so the
 * system still works without an extra local environment variable. Production
 * startup validation refuses to run without the dedicated key (see
 * `assertSecureProductionConfig` in config.ts).
 */

const PAYLOAD_PREFIX = 'enc:v1:'
const IV_BYTES = 12
const TAG_BYTES = 16

export function derivePayloadKey(config: AlertsConfig): Buffer {
  const material =
    config.payloadEncryptionKey ||
    `${config.verificationSecret}|${config.unsubscribeSecret}|airguard-alert-payload-v1`
  // HKDF-like domain separation: an HMAC keyed with a fixed label prevents the
  // payload key from ever being the same bytes as a token-HMAC key.
  return createHmac('sha256', 'airguard-alert-payload-key-v1').update(material).digest()
}

export function isEncryptedPayload(value: string): boolean {
  return value.startsWith(PAYLOAD_PREFIX)
}

export function encryptPayload(plain: string, key: Buffer): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${PAYLOAD_PREFIX}${Buffer.concat([iv, ciphertext, tag]).toString('base64')}`
}

/** Returns null when the payload is not encrypted or authentication fails. */
export function decryptPayload(encoded: string, key: Buffer): string | null {
  try {
    if (!isEncryptedPayload(encoded)) return null
    const raw = Buffer.from(encoded.slice(PAYLOAD_PREFIX.length), 'base64')
    if (raw.length <= IV_BYTES + TAG_BYTES) return null
    const iv = raw.subarray(0, IV_BYTES)
    const tag = raw.subarray(raw.length - TAG_BYTES)
    const ciphertext = raw.subarray(IV_BYTES, raw.length - TAG_BYTES)
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}
