import { formatBytes } from '@/lib/format'

/** Mirrors `routes/student/learnora/file_handler.py`. The server stays the authority; this saves a round trip. */
export const MAX_ATTACHMENTS = 5
const CODE = ['py', 'js', 'java', 'ts', 'cpp', 'html', 'css', 'php', 'rb', 'c', 'h']
const DOCUMENT = ['pdf', 'doc', 'docx', 'txt', 'csv']
const IMAGE = ['jpg', 'jpeg', 'png', 'webp', 'gif']
const MAX_BYTES = { code: 400_000, document: 5_000_000, image: 5_000_000 } as const

export const ACCEPT = [...CODE, ...DOCUMENT, ...IMAGE].map((e) => `.${e}`).join(',')
export const SUPPORTED_TEXT = [...CODE, ...DOCUMENT, ...IMAGE].join(', ')

const kindOf = (name: string): keyof typeof MAX_BYTES | undefined => {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  if (CODE.includes(ext)) return 'code'
  if (DOCUMENT.includes(ext)) return 'document'
  if (IMAGE.includes(ext)) return 'image'
  return undefined
}

/** `undefined` when the file is acceptable, otherwise a sentence saying why not. */
export function checkAttachment(file: File): string | undefined {
  const kind = kindOf(file.name)
  if (!kind) return `${file.name} isn’t a supported file type. Supported: ${SUPPORTED_TEXT}.`
  if (file.size === 0) return `${file.name} is empty.`
  if (file.size > MAX_BYTES[kind]) return `${file.name} is ${formatBytes(file.size)}. The limit for this kind of file is ${formatBytes(MAX_BYTES[kind])}.`
  return undefined
}
