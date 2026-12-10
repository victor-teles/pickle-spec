import type { SessionStateValue } from '../contracts/execution-target-types'

const algorithm = 'AES-GCM'
const keyLengthBits = 256
const ivLengthBytes = 12

export interface SealedSessionState {
  /** Base64 12-byte initialization vector, unique per seal. */
  iv: string
  /** Base64 AES-256-GCM ciphertext including the authentication tag. */
  ciphertext: string
}

export interface SessionCipher {
  seal(
    state: SessionStateValue,
    additionalData: string,
  ): Promise<SealedSessionState>
  open(
    sealed: SealedSessionState,
    additionalData: string,
  ): Promise<SessionStateValue>
}

export interface SessionAdditionalDataInput {
  projectKey: string
  sessionName: string
  profileId: string
  setupScenarioRevision: string
  targetConfigurationFingerprint: string
}

/** Binds ciphertext to the project, session, profile, setup revision, and target. */
export function sessionAdditionalData(
  input: SessionAdditionalDataInput,
): string {
  return [
    'pickle-session:v1',
    input.projectKey,
    input.sessionName,
    input.profileId,
    input.setupScenarioRevision,
    input.targetConfigurationFingerprint,
  ].join(':')
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(value, 'base64'))
}

function encoded(value: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(value)
}

async function cipherKey(rawKey: Uint8Array | undefined): Promise<CryptoKey> {
  if (!rawKey) {
    return crypto.subtle.generateKey(
      { name: algorithm, length: keyLengthBits },
      false,
      ['encrypt', 'decrypt'],
    )
  }
  if (rawKey.byteLength !== keyLengthBits / 8) {
    throw new Error('A session key must be 256 bits')
  }
  return crypto.subtle.importKey(
    'raw',
    new Uint8Array(rawKey),
    { name: algorithm },
    false,
    ['encrypt', 'decrypt'],
  )
}

/**
 * Creates an AES-256-GCM cipher for captured session state. Without a raw key
 * the key is generated per cipher, held only in memory, and not extractable.
 */
export async function createSessionCipher(
  options: { key?: Uint8Array } = {},
): Promise<SessionCipher> {
  const key = await cipherKey(options.key)
  return {
    async seal(state, additionalData) {
      const iv = crypto.getRandomValues(new Uint8Array(ivLengthBytes))
      const ciphertext = await crypto.subtle.encrypt(
        { name: algorithm, iv, additionalData: encoded(additionalData) },
        key,
        encoded(JSON.stringify(state)),
      )
      return {
        iv: toBase64(iv),
        ciphertext: toBase64(new Uint8Array(ciphertext)),
      }
    },
    async open(sealed, additionalData) {
      let plaintext: ArrayBuffer
      try {
        plaintext = await crypto.subtle.decrypt(
          {
            name: algorithm,
            iv: fromBase64(sealed.iv),
            additionalData: encoded(additionalData),
          },
          key,
          fromBase64(sealed.ciphertext),
        )
      } catch {
        throw new Error('Captured session state could not be decrypted')
      }
      const value: SessionStateValue = JSON.parse(
        new TextDecoder().decode(plaintext),
      )
      return value
    },
  }
}
