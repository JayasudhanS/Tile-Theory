import { randomBytes } from 'node:crypto'
import { storage } from '../storage/index.js'
import type { ProcessedAsset } from './images.js'

/*
  Catalogue PDFs and product videos.

  Separate from images.ts because nothing sharp does applies: there are no
  derivatives to generate, no orientation to bake in, no resizing that would
  make sense. A brochure is a brochure and a video is a video — they are stored
  once, whole, and streamed back.

  What still MUST happen, and does:

  · THE FILE IS IDENTIFIED BY ITS CONTENT. The magic bytes are read, not the
    filename and not the Content-Type — both are supplied by whoever is
    uploading. A .pdf that is really a script must be refused, not stored and
    later served with a PDF content type to a client's phone.

  · THE KEY IS RANDOM. Filenames from an upload are attacker-influenced; a key
    derived from one is a path-traversal question waiting to be asked. The
    original name is kept as metadata for the admin's benefit only.
*/

export type DocumentKind = 'catalogue' | 'video'

/*
  Magic-byte signatures. Deliberately a short, explicit list rather than a
  library: Tile Theory accepts exactly two kinds of document, and a permissive
  sniffer would only widen what can be stored.
*/
const SIGNATURES: Record<DocumentKind, { test: (b: Buffer) => boolean; mime: string; ext: string }[]> = {
  catalogue: [
    {
      /* "%PDF-" */
      test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
      mime: 'application/pdf',
      ext: 'pdf',
    },
  ],
  video: [
    {
      /*
        ISO base media (MP4/M4V/MOV): bytes 4–8 are the box type 'ftyp'. The
        first four bytes are that box's length and vary, which is why this
        cannot be a simple prefix match.
      */
      test: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp',
      mime: 'video/mp4',
      ext: 'mp4',
    },
    {
      /* WebM / Matroska EBML header. */
      test: (b) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
      mime: 'video/webm',
      ext: 'webm',
    },
  ],
}

const FRIENDLY: Record<DocumentKind, string> = {
  catalogue: 'Use a PDF.',
  video: 'Use an MP4 or WebM video.',
}

export async function processDocument(
  buffer: Buffer,
  kind: DocumentKind,
  originalName?: string,
): Promise<ProcessedAsset> {
  if (buffer.length < 16) {
    throw new Error('That file is empty or truncated.')
  }

  const match = SIGNATURES[kind].find((s) => s.test(buffer))
  if (!match) {
    throw new Error(`That file is not the kind Tile Theory expected. ${FRIENDLY[kind]}`)
  }

  const base = `${kind}/${new Date().toISOString().slice(0, 7)}/${randomBytes(8).toString('hex')}`
  const key = `${base}/file.${match.ext}`

  /* originalName travels to the bucket as object metadata, so an operator
     looking at R2 directly can tell what a random key actually holds. */
  await storage.put(key, buffer, match.mime, { originalName })

  return {
    storageKey: base,
    mime: match.mime,
    bytes: buffer.length,
    /* Documents have no pixel dimensions; 0 records "not applicable" rather
       than pretending to a size. */
    width: 0,
    height: 0,
    variants: [`file.${match.ext}`],
  }
}

/** The stored object's key for a document base key — the only variant it has. */
export function documentKey(storageKey: string, mime: string): string {
  const ext = mime === 'application/pdf' ? 'pdf' : mime === 'video/webm' ? 'webm' : 'mp4'
  return `${storageKey}/file.${ext}`
}

export { }
