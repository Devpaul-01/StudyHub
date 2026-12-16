import { z } from 'zod'

export const loginSchema = z.object({
  username_or_email: z.string().trim().min(1, 'Enter your username or email'),
  password: z.string().min(1, 'Enter your password'),
})

export type LoginValues = z.infer<typeof loginSchema>
