import { embed } from 'ai'
import { createAlibaba, type AlibabaEmbeddingModelOptions } from '@ai-sdk/alibaba'
let done = false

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
})

export const embedding = async (content: string) => {
  try {
    if (done || !content) return ;
    console.log('content :: ', content)
    const { embedding } = await embed({
      model: alibaba.embedding('qwen3.7-text-embedding-flash'),
      value: content,
      providerOptions: {
        alibaba: {
          textType: 'document',
          dimension: 1024,
          outputType: 'dense',
        } satisfies AlibabaEmbeddingModelOptions,
      },
    })
    done = true
    console.log('embedding :: content', embedding)
  } catch (e) {
    console.error(e)
  }
}