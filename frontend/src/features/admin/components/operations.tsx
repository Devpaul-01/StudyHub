import { useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query'
import { errorMessage } from '@/core/api'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { adminApi } from '../api'

function StatusCard<T>({ title, query, rows }: { title: string; query: UseQueryResult<T>; rows: (data: T) => [string, string][] }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardBody>
        {query.isPending ? <Spinner label={`Loading ${title}`} /> : null}
        {query.error ? <p role="alert" className="text-danger">{errorMessage(query.error)}</p> : null}
        {query.data !== undefined ? (
          <dl className="grid gap-2">
            {rows(query.data).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4">
                <dt className="text-muted">{k}</dt>
                <dd className="min-w-0 text-right break-words">{v}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </CardBody>
    </Card>
  )
}

export function Operations() {
  const health = useQuery({ queryKey: ['admin', 'health'], queryFn: adminApi.health })
  const scheduler = useQuery({ queryKey: ['admin', 'scheduler'], queryFn: adminApi.scheduler })
  const providers = useQuery({ queryKey: ['admin', 'providers'], queryFn: adminApi.providers })
  const reconcile = useMutation({ mutationFn: adminApi.reconcile })
  const snapshot = useMutation({ mutationFn: adminApi.snapshot })

  return (
    <section className="grid gap-3">
      <h2 className="font-title text-2xl">Operations</h2>
      <div className="grid gap-3 lg:grid-cols-3">
        <StatusCard title="Health" query={health} rows={(d) => [
          ['Database', d.database.connected ? 'Connected' : 'Down'],
          ['Redis', d.redis.connected ? `Connected (${d.redis.latency_ms} ms)` : d.redis.configured === false ? 'Not configured' : 'Down'],
          ['Email', d.email_configured ? 'Configured' : 'Not configured'],
          ['Rate limiter', d.rate_limiter_storage],
          ['Environment', d.environment],
        ]} />
        <StatusCard title="Scheduler" query={scheduler} rows={(d) => [
          ['This instance', d.instance_runs_scheduler ? 'Running' : 'Off here'],
          ...(d.jobs ?? []).map((j): [string, string] => [
            j.name || j.id,
            j.last_run ? `${j.last_run.status === 'ok' ? 'ok' : 'FAILED'} · ${new Date(j.last_run.finished_at).toLocaleString()}` : 'never recorded',
          ]),
        ]} />
        <StatusCard title="AI provider" query={providers} rows={(d) => [
          ['Gateway', !d.configured ? 'Not configured' : d.cooling_down ? 'Cooling down' : 'OK'],
          ...(d.configured ? ([['Text model', d.text_model ?? ''], ['Vision model', d.supports_vision ? (d.vision_model ?? '') : 'Not supported']] as [string, string][]) : []),
          ['Cooldown state', d.state_source],
        ]} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={reconcile.isPending} onClick={() => reconcile.mutate()}>Run reconciliation</Button>
        {['daily', 'weekly', 'monthly'].map((t) => (
          <Button key={t} variant="secondary" disabled={snapshot.isPending} onClick={() => snapshot.mutate(t)}>
            Take {t} snapshot
          </Button>
        ))}
      </div>
      <div role="status" className="text-sm">
        {reconcile.data ? <p>Checked {reconcile.data.counters_checked} counters: {reconcile.data.drifts_found} drifted, {reconcile.data.corrected_count} corrected.</p> : null}
        {snapshot.data ? <p>{snapshot.data.snapshot_created ? `Snapshot taken: ${snapshot.data.total_ranked} ranked.` : 'No snapshot taken: already done today, or nobody to rank.'}</p> : null}
        {reconcile.error || snapshot.error ? <p className="text-danger">{errorMessage(reconcile.error ?? snapshot.error)}</p> : null}
      </div>
    </section>
  )
}
