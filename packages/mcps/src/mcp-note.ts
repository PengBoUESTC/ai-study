#!/usr/bin/env node
/**
 * MCP note server (notes-manager)
 * 直接运行（bin / node dist/index.js）时启动 stdio 服务。
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import z from 'zod'

interface Note {
  id: string;
  title: string;
  content: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

const notes: Map<string, Note> = new Map();

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export const server = new McpServer({
  name: 'notes-manager',
  version: '1.0.0'
})

server.registerTool('create_note', {
  description: '创建一条新笔记。当用户说"记一下"、"帮我记录"、"新建笔记"时使用此工具',
  inputSchema: {
    title: z.string().describe('笔记标题'),
    content: z.string().describe('笔记内容'),
    tags: z.array(z.string()).optional().describe('标签列表，用于分类和搜索')
  },
},
  async ({ title, content, tags }) => {
    const note: Note = {
      id: generateId(),
      title,
      content,
      tags,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    notes.set(note.id, note);
    console.log('mcp create_note call')

    return {
      content: [
        {
          type: 'text' as const,
          text: `笔记创建成功！\nID: ${note.id}\n标题: ${note.title}\n标签: ${note.tags?.join(', ') || '无'}`,
        },
      ],
    };
  }
)

export const main = () => {
  const transport = new StdioServerTransport()

  server.connect(transport)

  console.log('mcp server connected')
}

// 作为可执行入口运行时直接启动（node dist/index.js 或 bin 命令）
if (require.main === module) {
  main()
}