import type { ReactNode } from 'react'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'

export function SectionCard({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <div className="grid grid-cols-1 gap-1">
          <CardTitle>{title}</CardTitle>
          {description ? <p className="text-sm text-muted">{description}</p> : null}
        </div>
      </CardHeader>
      <CardBody className="grid grid-cols-1 gap-4">{children}</CardBody>
    </Card>
  )
}
