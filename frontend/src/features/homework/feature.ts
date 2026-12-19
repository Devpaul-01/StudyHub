import { Activity, BookOpenCheck } from 'lucide-react'
import { defineFeature, handle } from '@/app/feature'
import { paths } from '@/app/paths'

export default defineFeature({
  id: 'homework',
  appRoutes: [
    {
      path: paths.homework,
      lazy: async () => ({ Component: (await import('./pages/homework')).HomeworkPage }),
      handle: handle({ title: 'Homework' }),
    },
    {
      path: paths.activity,
      lazy: async () => ({ Component: (await import('./pages/activity')).ActivityPage }),
      handle: handle({ title: 'Activity' }),
    },
  ],
  nav: [{ id: 'homework', label: 'Homework', to: paths.homework, icon: BookOpenCheck, order: 300, mobile: true },
    { id: 'activity', label: 'Activity', to: paths.activity, icon: Activity, order: 305, section: 'secondary' },
  ],
})
