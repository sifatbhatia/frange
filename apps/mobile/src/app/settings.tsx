import { useCallback, useEffect, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { bridge } from '../lib/bridge'
import { clearPairing } from '../lib/pairing'
import { usePairing } from '../lib/pairing-context'
import { colors, measure, radii, spacing, typography } from '../lib/theme'

interface CronJob {
  job_id: string
  name?: string
  schedule?: string
  next_run_at?: string | null
  last_status?: string | null
  enabled?: boolean
  state?: string | null
  prompt_preview?: string
}

function when(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  )
}

export default function SettingsScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { pairing, setPairing } = usePairing()
  const [health, setHealth] = useState<{ gateway: boolean; version?: string } | 'down' | null>(null)
  const [jobs, setJobs] = useState<CronJob[] | null>(null)
  const [jobsError, setJobsError] = useState<string | null>(null)
  const [skills, setSkills] = useState<Record<string, string[]> | null>(null)
  const [openGroup, setOpenGroup] = useState<string | null>(null)

  const loadJobs = useCallback((live: () => boolean = () => true) => {
    if (!pairing) return Promise.resolve()
    return bridge.rpc<{ jobs?: CronJob[] }>(pairing, 'cron.manage', { action: 'list', include_disabled: true })
      .then(r => { if (live()) { setJobs(r.jobs ?? []); setJobsError(null) } })
      .catch(e => { if (live()) setJobsError((e as Error).message) })
  }, [pairing])

  useEffect(() => {
    if (!pairing) return
    let alive = true
    bridge.health(pairing).then(h => alive && setHealth(h)).catch(() => alive && setHealth('down'))
    void loadJobs(() => alive)
    bridge.rpc<{ skills?: Record<string, string[]> }>(pairing, 'skills.manage', { action: 'list' })
      .then(r => alive && setSkills(r.skills ?? {}))
      .catch(() => alive && setSkills({}))
    return () => { alive = false }
  }, [pairing, loadJobs])

  const toggle = async (job: CronJob) => {
    if (!pairing) return
    const paused = job.enabled === false || job.state === 'paused'
    await bridge.rpc(pairing, 'cron.manage', { action: paused ? 'resume' : 'pause', name: job.job_id }).catch(() => {})
    void loadJobs()
  }

  const disconnect = async () => {
    await clearPairing()
    setPairing(null)
  }

  const skillCount = skills ? Object.values(skills).reduce((n, l) => n + l.length, 0) : 0

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.top}>
        <Pressable onPress={() => router.back()} hitSlop={10}><Text style={styles.back}>Back</Text></Pressable>
        <Text style={styles.title}>Settings</Text>
        <View style={{ width: 32 }} />
      </View>
      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.xxl }]}>
        <Section title="Connection">
          <Text style={styles.line}>{pairing?.baseUrl}</Text>
          <Text style={styles.meta}>
            {health === null ? 'checking…' : health === 'down' ? 'bridge unreachable' : health.gateway ? 'Hermes gateway connected' : 'Hermes gateway reconnecting'}
            {typeof health === 'object' && health?.version ? `  ·  bridge ${health.version}` : ''}
          </Text>
          <Pressable onPress={disconnect} style={styles.linkBtn}><Text style={styles.danger}>Disconnect this device</Text></Pressable>
        </Section>

        <Section title="Scheduled">
          {jobsError ? <Text style={styles.meta}>{jobsError}</Text> : jobs === null ? <Text style={styles.meta}>loading…</Text> : jobs.length === 0 ? (
            <Text style={styles.meta}>No scheduled jobs. Ask Hermes to schedule one.</Text>
          ) : jobs.map(job => {
            const paused = job.enabled === false || job.state === 'paused'
            return (
              <View key={job.job_id} style={styles.job}>
                <View style={styles.jobMain}>
                  <Text style={[styles.line, paused && styles.dim]} numberOfLines={1}>{job.name ?? job.job_id}</Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {job.schedule}  ·  {paused ? 'paused' : `next ${when(job.next_run_at)}`}{job.last_status ? `  ·  last ${job.last_status}` : ''}
                  </Text>
                </View>
                <Pressable onPress={() => toggle(job)} hitSlop={8}><Text style={styles.action}>{paused ? 'resume' : 'pause'}</Text></Pressable>
              </View>
            )
          })}
        </Section>

        <Section title={`Skills${skills ? `  ·  ${skillCount}` : ''}`}>
          {skills === null ? <Text style={styles.meta}>loading…</Text> : Object.entries(skills).map(([group, names]) => (
            <View key={group}>
              <Pressable onPress={() => setOpenGroup(g => (g === group ? null : group))} style={styles.groupLine}>
                <Text style={styles.line}>{group}</Text>
                <Text style={styles.meta}>{names.length}  {openGroup === group ? '–' : '+'}</Text>
              </Pressable>
              {openGroup === group && (
                <Text style={styles.names} selectable>{names.join('  ·  ')}</Text>
              )}
            </View>
          ))}
        </Section>

        <Text style={styles.foot}>Ask Hermes to install or remove skills, change memory, or edit schedules — it takes effect everywhere.</Text>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  back: { ...typography.small, color: colors.textDim },
  title: { ...typography.heading, color: colors.textDim },
  scroll: { padding: spacing.lg, gap: spacing.xxl, width: '100%', maxWidth: measure, alignSelf: 'center' },
  section: { gap: spacing.sm },
  sectionTitle: { ...typography.small, fontSize: 12, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.8 },
  line: { ...typography.body, fontSize: 16, color: colors.text },
  dim: { color: colors.textDim },
  meta: { ...typography.small, color: colors.textDim },
  linkBtn: { paddingTop: spacing.sm },
  danger: { ...typography.small, color: colors.error },
  action: { ...typography.small, color: colors.action },
  job: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  jobMain: { flex: 1, gap: 2 },
  groupLine: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  names: { ...typography.small, color: colors.textDim, lineHeight: 24, paddingVertical: spacing.sm, borderRadius: radii.sm },
  foot: { ...typography.small, color: colors.textFaint },
})
