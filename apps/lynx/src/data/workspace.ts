export interface AutomationItem {
  id: string
  kind: 'cron' | 'kanban'
  title: string
  status: string
  profile?: string
  enabled?: boolean
  schedule?: string
  boardSlug?: string
  assignee?: string
}

export interface Provider {
  slug: string
  name: string
  authenticated: boolean
  models: string[]
  modelCount: number
}

interface Machine { name: string; status: string; platform: string; profiles?: number; profilesCount?: number }
interface Server { name: string; status?: string; transport?: string; tools?: number; source?: string; enabled?: boolean; disabled?: boolean }
interface Inventory { providers: Provider[]; model?: string; provider?: string }
interface Automation {
  items: AutomationItem[]
  sources?: Partial<Record<AutomationItem['kind'], { available: boolean }>>
}
export type WorkspacePage = 'Automation' | 'Providers' | 'Machines' | 'MCP servers' | 'Skills'
export type WorkspaceData =
  | { page: 'Automation'; data: Automation }
  | { page: 'Providers'; data: Inventory }
  | { page: 'Machines'; data: Machine[] }
  | { page: 'MCP servers'; data: Server[] }
  | { page: 'Skills'; data: Record<string, string[]> }

type Request = <T>(path: string, method?: string, body?: unknown) => Promise<T>
const invalid = 'The PC did not confirm this change. Refresh before trying again.'

function rows<T>(items: T[]): T[] {
  if (!Array.isArray(items)) throw Error('Invalid response from the PC.')
  return items
}

// Only private bridge clients receive this capability. The selected chat's
// profile is not the authority for these PC-wide settings.
export function privateWorkspace(request: Request) {
  return {
    async load(page: WorkspacePage, refresh = false): Promise<WorkspaceData> {
      switch (page) {
        case 'Automation': {
          const data = await request<Automation>('/api/automation')
          rows(data.items)
          return { page, data }
        }
        case 'Providers': {
          const data = await request<Inventory>('/api/providers' + (refresh ? '?refresh=1' : ''))
          rows(data.providers)
          return { page, data }
        }
        case 'Machines':
          return { page, data: rows((await request<{ machines: Machine[] }>('/api/system/machines')).machines) }
        case 'MCP servers':
          return { page, data: rows((await request<{ servers: Server[] }>('/api/mcp/servers')).servers) }
        case 'Skills': {
          const reply = await request<{ result?: { skills?: Record<string, string[]> } }>('/api/rpc', 'POST',
            { method: 'skills.manage', params: { action: 'list' } })
          const data = reply.result?.skills
          if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.values(data).every(Array.isArray)) {
            throw Error('Invalid skills list.')
          }
          return { page, data }
        }
      }
    },
    async toggleJob(job: AutomationItem) {
      if (job.kind !== 'cron' || !job.id.startsWith('cron:') || !job.id.slice(5) || typeof job.enabled !== 'boolean') throw Error(invalid)
      const reply = await request<{ source?: string }>('/api/automation/cron', 'POST', {
        action: job.enabled ? 'pause' : 'resume', name: job.id.slice(5), profile: job.profile || undefined,
      })
      if (reply.source !== 'cron') throw Error(invalid)
    },
    async setDefault(provider: Provider, model: string) {
      if (!provider.authenticated || !provider.slug || !model || !provider.models.includes(model)) throw Error(invalid)
      const reply = await request<{ provider?: string; model?: string }>('/api/providers/default', 'POST', { provider: provider.slug, model })
      if (reply.provider !== provider.slug || reply.model !== model) throw Error(invalid)
    },
    async toggleServer(name: string, enabled: boolean) {
      const reply = await request<{ ok: boolean; name: string; enabled: boolean }>('/api/mcp/toggle', 'POST', { name, enabled })
      if (!reply.ok || reply.name !== name || reply.enabled !== enabled) throw Error(invalid)
    },
    async testServer(name: string) {
      const reply = await request<{ ok: boolean; name: string; result?: { error?: string; ok?: boolean; success?: boolean } }>('/api/mcp/test', 'POST', { name })
      if (!reply.ok || reply.name !== name || reply.result?.error || reply.result?.ok === false || reply.result?.success === false) throw Error(invalid)
    },
  }
}

export type PrivateWorkspace = ReturnType<typeof privateWorkspace>
