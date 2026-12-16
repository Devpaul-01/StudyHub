import { Bell, Bookmark, Inbox, MoreHorizontal, Plus, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { UserAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox, Switch } from '@/components/ui/checkbox'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { Field } from '@/components/ui/field'
import { Input, Textarea } from '@/components/ui/input'
import { Pagination } from '@/components/ui/pagination'
import { SearchInput } from '@/components/ui/search-input'
import { Select } from '@/components/ui/select'
import { Skeleton, SkeletonText } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/toaster'
import { Tooltip } from '@/components/ui/tooltip'
import { PageHeader } from '@/components/ui/page-header'
import { ApiError } from '@/core/api'
import { useTheme } from '@/core/theme/theme'

const SWATCHES = ['bg', 'surface', 'sunken', 'fg', 'muted', 'line', 'primary', 'primary-soft', 'accent', 'success', 'warning', 'danger', 'info'] as const

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-t border-line pt-8">
      <h2 className="text-xl font-bold">{title}</h2>
      {children}
    </section>
  )
}

/** Development-only gallery of every shared primitive. `/design-system` is not shipped in production builds. */
export default function DesignSystemPage() {
  const { preference, setPreference } = useTheme()
  const [confirm, setConfirm] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(2)

  return (
    <div className="mx-auto grid max-w-5xl gap-10 px-4 py-8 sm:px-6">
      <PageHeader
        title="Design system"
        description="Every shared primitive in one place. If it isn’t here, ask whether a feature really needs a new one."
        breadcrumbs={[{ label: 'Foundation', to: '#' }, { label: 'Design system' }]}
        actions={
          <Button variant="secondary" onClick={() => setPreference(preference === 'dark' ? 'light' : 'dark')}>
            Switch to {preference === 'dark' ? 'light' : 'dark'}
          </Button>
        }
      />

      <Section title="Colour">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {SWATCHES.map((s) => (
            <div key={s} className="grid gap-1.5">
              <div className="h-14 rounded-md border border-line" style={{ background: `var(--color-${s})` }} />
              <code className="font-mono text-xs text-muted">{s}</code>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Type">
        <div className="grid gap-2">
          <p className="font-title text-4xl">Page title in DM Serif Display</p>
          <p className="text-xl font-bold">Section heading, Plus Jakarta Sans 700</p>
          <p>Body text at 15px. Reading comfortably means a measure around 65 characters and a line height near 1.55.</p>
          <p className="text-sm text-muted">Secondary text, 14px, muted.</p>
          <p className="font-mono text-sm">JetBrains Mono for code and identifiers</p>
        </div>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-3">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Delete</Button>
          <Button variant="link">Link</Button>
          <Button loading>Saving</Button>
          <Button disabled>Disabled</Button>
          <Button size="sm">Small</Button>
          <Button size="lg">Large</Button>
          <Tooltip content="Add a post"><Button size="icon" aria-label="Add a post"><Plus /></Button></Tooltip>
        </div>
      </Section>

      <Section title="Form controls">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title" hint="Keep it specific." required><Input placeholder="Why does gradient descent diverge?" /></Field>
          <Field label="Username" error="That username is taken"><Input defaultValue="alice_codes" /></Field>
          <Field label="Department">
            <Select options={[{ value: 'cs', label: 'Computer science' }, { value: 'math', label: 'Mathematics' }, { value: 'phys', label: 'Physics' }]} placeholder="Choose a department" />
          </Field>
          <Field label="Search"><SearchInput value={search} onValueChange={setSearch} placeholder="Search posts" /></Field>
          <Field label="Details" className="sm:col-span-2"><Textarea placeholder="What have you tried so far?" /></Field>
          <label className="flex items-center gap-3 text-sm"><Checkbox defaultChecked /> Notify me about replies</label>
          <label className="flex items-center gap-3 text-sm"><Switch defaultChecked /> Study mode</label>
        </div>
      </Section>

      <Section title="Badges and avatars">
        <div className="flex flex-wrap items-center gap-3">
          <Badge>Neutral</Badge><Badge tone="primary">Question</Badge><Badge tone="accent">Top contributor</Badge>
          <Badge tone="success">Solved</Badge><Badge tone="warning">Pending</Badge><Badge tone="danger">Reported</Badge><Badge tone="info">Info</Badge>
          <UserAvatar name="Alice Codes" size="xs" /><UserAvatar name="Bob Math" size="sm" /><UserAvatar name="Chidi Okafor" /><UserAvatar name="D" size="lg" />
        </div>
      </Section>

      <Section title="Cards and tabs">
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Linear algebra: eigenvalues</CardTitle><Badge tone="success">Solved</Badge></CardHeader>
            <CardBody className="text-sm text-muted">Flat surface, one-pixel rule, no shadow. Shadows are reserved for floating layers.</CardBody>
            <CardFooter><Button size="sm" variant="secondary"><Bookmark /> Save</Button></CardFooter>
          </Card>
          <Tabs defaultValue="a">
            <TabsList><TabsTrigger value="a">Overview</TabsTrigger><TabsTrigger value="b">Activity</TabsTrigger><TabsTrigger value="c">Settings</TabsTrigger></TabsList>
            <TabsContent value="a">Arrow keys move between tabs.</TabsContent>
            <TabsContent value="b">Activity panel.</TabsContent>
            <TabsContent value="c">Settings panel.</TabsContent>
          </Tabs>
        </div>
      </Section>

      <Section title="Overlays and feedback">
        <div className="flex flex-wrap items-center gap-3">
          <Dialog>
            <DialogTrigger asChild><Button variant="secondary">Open dialog</Button></DialogTrigger>
            <DialogContent title="Share this thread" description="Anyone you invite can read and reply." footer={<Button>Send invite</Button>}>
              <Field label="Email"><Input type="email" placeholder="name@school.edu" /></Field>
            </DialogContent>
          </Dialog>
          <Button variant="secondary" onClick={() => setConfirm(true)}><Trash2 /> Confirm dialog</Button>
          <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Delete this post?" description="Comments and reactions are removed with it. This can’t be undone." confirmLabel="Delete post" tone="danger" onConfirm={() => new Promise((r) => setTimeout(r, 600))} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="secondary" size="icon" aria-label="More actions"><MoreHorizontal /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="start"><DropdownMenuItem><Bookmark />Save</DropdownMenuItem><DropdownMenuItem tone="danger"><Trash2 />Delete</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
          <Button variant="secondary" onClick={() => toast.success('Saved to bookmarks')}><Bell /> Toast</Button>
          <Spinner label="Loading example" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-3 rounded-md border border-line p-4"><Skeleton className="h-6 w-1/2" /><SkeletonText lines={3} /></div>
          <EmptyState icon={Inbox} title="No messages yet" description="When someone sends you a message it shows up here." action={<Button>Start a conversation</Button>} />
        </div>
        <ErrorState compact error={new ApiError({ kind: 'network', message: '' })} onRetry={() => toast('Retrying…')} />
      </Section>

      <Section title="Table and pagination">
        <Table aria-label="Leaderboard">
          <TableHead><TableRow><TableHeaderCell>Rank</TableHeaderCell><TableHeaderCell>Student</TableHeaderCell><TableHeaderCell className="text-right">Reputation</TableHeaderCell></TableRow></TableHead>
          <TableBody>
            {[['1', 'alice_codes', '1,240'], ['2', 'bob_math', '980'], ['3', 'chidi_o', '812']].map(([r, n, p]) => (
              <TableRow key={r}><TableCell className="tabular">{r}</TableCell><TableCell>@{n}</TableCell><TableCell className="tabular text-right">{p}</TableCell></TableRow>
            ))}
          </TableBody>
        </Table>
        <Pagination page={page} pageSize={20} total={87} onPageChange={setPage} />
      </Section>
    </div>
  )
}
