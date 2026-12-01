import 'server-only'

import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { embed } from 'ai'
import { createAlibaba, type AlibabaEmbeddingModelOptions } from '@ai-sdk/alibaba'
import { ChromaClient, ChromaNotFoundError, type Collection, type Metadata } from 'chromadb'
import { glob } from 'glob'

const EMBEDDING_MODEL = 'qwen3.7-text-embedding-flash'
const EMBEDDING_DIMENSION = 1024

const fetchEmbedding: typeof fetch = async (input, init) => {
  const response = await fetch(input, init)
  if (!response.ok || typeof init?.body !== 'string') return response

  try {
    const request = JSON.parse(init.body) as { input?: { texts?: unknown } } | null
    const texts = request?.input?.texts
    if (!Array.isArray(texts) || texts.length !== 1 || typeof texts[0] !== 'string') return response

    const data = await response.clone().json() as { output?: { embeddings?: unknown } } | null
    const entries = data?.output?.embeddings
    if (!Array.isArray(entries) || entries.length !== 1) return response

    const entry: unknown = entries[0]
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry) || Object.hasOwn(entry, 'text_index')) {
      return response
    }

    // DashScope may omit the index for a single result; Alibaba SDK validates it before sorting.
    Object.assign(entry, { text_index: 0 })
    const headers = new Headers(response.headers)
    headers.delete('content-length')
    return new Response(JSON.stringify(data), { status: response.status, statusText: response.statusText, headers })
  } catch {
    // Let the SDK handle malformed requests/responses using the untouched response.
    return response
  }
}

const alibaba = createAlibaba({
  embeddingBaseURL: "https://llm-3vy77v4cfq140nxv.cn-beijing.maas.aliyuncs.com/api/v1",
  fetch: fetchEmbedding,
  apiKey: process.env.ALIBABA_API_KEY?.trim(),
})

type EmbeddingTextType = NonNullable<AlibabaEmbeddingModelOptions['textType']>

export const embedding = async (
  content: string,
  textType: EmbeddingTextType = 'document',
  signal = AbortSignal.timeout(8000),
): Promise<number[]> => {
  if (!content.trim()) throw new Error('Embedding content must not be blank')

  const { embedding: vector } = await embed({
    model: alibaba.embedding(EMBEDDING_MODEL),
    value: content,
    abortSignal: signal,
    maxRetries: 0,
    providerOptions: {
      alibaba: {
        textType,
        dimension: EMBEDDING_DIMENSION,
        outputType: 'dense',
      } satisfies AlibabaEmbeddingModelOptions,
    },
  })

  if (vector.length !== EMBEDDING_DIMENSION || !vector.every(Number.isFinite)) {
    throw new Error('Embedding model returned an invalid vector')
  }
  return vector
}

function getChromaClient(signal: AbortSignal): ChromaClient {
  // The SDK accepts an origin as host/port/ssl, not a path prefix.
  const url = new URL(process.env.CHROMA_URL?.trim() || 'http://localhost:8000')
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('CHROMA_URL must be an HTTP(S) origin without credentials')
  }
  const ssl = url.protocol === 'https:'
  return new ChromaClient({
    host: url.hostname,
    port: url.port ? Number(url.port) : ssl ? 443 : 80,
    ssl,
    fetchOptions: { signal },
  })
}

function getCollectionName(): string {
  return process.env.CHROMA_COLLECTION?.trim() || `work-assistant-${EMBEDDING_MODEL}-${EMBEDDING_DIMENSION}`
}

export interface KnowledgeChunk {
  documentId: string
  chunkId: string
  content: string
  metadata?: Metadata
}

/** Upsert a single chunk using caller-supplied IDs that stay stable across edits. */
export async function upsertKnowledgeChunk({ documentId, chunkId, content, metadata }: KnowledgeChunk): Promise<string> {
  if (!documentId.trim() || !chunkId.trim()) throw new Error('Document and chunk IDs must not be blank')

  const signal = AbortSignal.timeout(8000)
  return writeChunk(await getWritableCollection(signal), { documentId, chunkId, content, metadata }, signal)
}

function chunkRecordId(documentId: string, chunkId: string): string {
  return createHash('sha256').update(JSON.stringify([documentId, chunkId])).digest('hex')
}

function getWritableCollection(signal: AbortSignal) {
  return getChromaClient(signal).getOrCreateCollection({
    name: getCollectionName(),
    embeddingFunction: null,
    configuration: { hnsw: { space: 'cosine' } },
  })
}

async function writeChunk(collection: Collection, { documentId, chunkId, content, metadata }: KnowledgeChunk, signal: AbortSignal) {
  const id = chunkRecordId(documentId, chunkId)
  const vector = await embedding(content, 'document', AbortSignal.any([signal, AbortSignal.timeout(8000)]))
  signal.throwIfAborted()
  await collection.upsert({
    ids: [id],
    documents: [content],
    embeddings: [vector],
    metadatas: [{ ...metadata, documentId, chunkId }],
  })
  return id
}

export interface KnowledgeMatch {
  id: string
  content: string | null
  metadata: Metadata | null
  distance: number | null
}

/** Query the existing collection only; a question is never written to Chroma. */
export async function searchKnowledge(
  query: string,
  limit = 5,
  signal = AbortSignal.timeout(2500),
): Promise<KnowledgeMatch[]> {
  if (!query.trim()) return []
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Search limit must be a positive integer')

  const client = getChromaClient(signal)
  const collection = await client.getCollection({ name: getCollectionName() }).catch((error: unknown) => {
    if (error instanceof ChromaNotFoundError) return null
    throw error
  })
  if (!collection) return []

  const vector = await embedding(query, 'query', signal)
  signal.throwIfAborted()
  const { ids, documents, metadatas, distances } = await collection.query({
    queryEmbeddings: [vector],
    nResults: limit,
    include: ['documents', 'metadatas', 'distances'],
  })
  console.log('ids, documents, metadatas, distances ', ids, documents, metadatas, distances )
  return (ids[0] ?? []).map((id, index) => ({
    id,
    content: documents[0]?.[index] ?? null,
    metadata: metadatas[0]?.[index] ?? null,
    distance: distances[0]?.[index] ?? null,
  }))
}

const MAX_FILE_BYTES = 1024 * 1024

async function* documentFiles(directory: string, signal: AbortSignal): AsyncGenerator<string> {
  signal.throwIfAborted()
  if (!(await lstat(directory)).isDirectory()) return // lstat does not follow directory links.
  const entries = await glob('**/*.md', {
    cwd: directory,
    dot: true,
    follow: false,
    withFileTypes: true,
    ignore: { childrenIgnored: entry => entry.isSymbolicLink() },
    signal,
  })
  const files = entries
    .filter(entry => entry.isFile())
    // Sort by path segment, as the previous depth-first walk did.
    .map(entry => ({ path: entry.fullpath(), key: entry.relative().split(sep).join('\0') }))
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  for (const { path } of files) {
    signal.throwIfAborted()
    yield path
  }
}

async function readDocument(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stats = await file.stat()
    if (!stats.isFile() || stats.size > MAX_FILE_BYTES) return ''
    const buffer = Buffer.alloc(stats.size + 1)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset > stats.size || buffer.subarray(0, offset).includes(0)) return ''
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset))
  } finally {
    await file.close()
  }
}

/** Incrementally index the project's doc/ without deleting records in a shared collection. */
export async function indexProjectDocuments(): Promise<void> {
  const root = join(process.cwd(), 'lib/RAG/doc')

  const signal = AbortSignal.timeout(60_000)
  let collection: Collection | undefined

  for await (const path of documentFiles(root, signal)) {
    let text: string
    try {
      text = await readDocument(path)
    } catch {
      console.warn('[RAG] 跳过无法读取或不是 UTF-8 的文档')
      continue
    }

    console.log('text :: ', text)
    const chunks = [text]
    if (chunks.length === 0) continue
    const source = relative(root, path).split(sep).join('/')
    const documentId = `work-assistant:doc/${source}`
    signal.throwIfAborted()
    collection ??= await getWritableCollection(signal)
    const ids = chunks.map((_, index) => chunkRecordId(documentId, String(index)))
    const existing = await collection.get({ ids, include: ['metadatas'] })
    const hashes = new Map(existing.ids.map((id, index) => [id, existing.metadatas[index]?.contentHash]))
    for (const [index, content] of chunks.entries()) {
      signal.throwIfAborted()
      const contentHash = createHash('sha256').update(content).digest('hex')
      if (hashes.get(ids[index]) === contentHash) continue
      await writeChunk(collection, {
        documentId,
        chunkId: String(index),
        content,
        metadata: { source: `doc/${source}`, contentHash },
      }, signal)
    }
  }
}