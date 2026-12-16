import { Link } from 'react-router'
import { Compass } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { useDocumentTitle } from '@/lib/use-document-title'

export function NotFoundPage() {
  useDocumentTitle('Page not found')
  return (
    <div className="mx-auto max-w-lg py-10">
      <EmptyState
        icon={Compass}
        title="We can’t find that page"
        description="The link may be old, or the page was moved. Head back and pick up from there."
        action={<Button asChild><Link to="/">Back to home</Link></Button>}
      />
    </div>
  )
}
