import { Sparkles } from 'lucide-react'
import { defineFeature, handle } from '@/app/feature'
import { patterns, paths } from '@/app/paths'

const page = async () => ({ Component: (await import('./pages/learnora')).LearnoraPage })

export default defineFeature({
  id: 'learnora',
  appRoutes: [
    { path: paths.learnora, lazy: page, handle: handle({ title: 'Learnora', fullBleed: true }) },
    { path: patterns.learnoraConversation, lazy: page, handle: handle({ title: 'Learnora', fullBleed: true }) },
  ],
  nav: [{ id: 'learnora', label: 'Learnora', to: paths.learnora, icon: Sparkles, order: 310, mobile: true }],
  legacyRedirects: [{ from: '/student/learnora/', to: paths.learnora }],
})
