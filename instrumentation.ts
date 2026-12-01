export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NEXT_PHASE === 'phase-production-build') return

  // Index in the background so a cold or unavailable knowledge service never delays chat startup.
  void import('@/lib/RAG/rag')
    .then(({ indexProjectDocuments }) => indexProjectDocuments())
    .catch((error) => console.warn('[RAG] 启动索引未完成，普通聊天不受影响', error))
}