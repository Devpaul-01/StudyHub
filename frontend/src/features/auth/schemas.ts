import { z } from 'zod'

export const loginSchema = z.object({
  username_or_email: z.string().trim().min(1, 'Enter your username or email'),
  password: z.string().min(1, 'Enter your password'),
})

export type LoginValues = z.infer<typeof loginSchema>

/** The backend's own limits: password >= 6 characters, username 3-20 lowercase letters and digits. */
const password = z.string().min(6, 'Use at least 6 characters')
const confirmed = <T extends { password: string; confirm_password: string }>(v: T, ctx: z.RefinementCtx) => {
  if (v.password !== v.confirm_password) ctx.addIssue({ code: 'custom', path: ['confirm_password'], message: 'Passwords do not match' })
}

export const registerSchema = z.object({
  full_name: z.string().trim().min(1, 'Enter your full name').max(100, 'Keep it under 100 characters'),
  email: z.string().trim().toLowerCase().min(1, 'Enter your email').max(120, 'Keep it under 120 characters').pipe(z.email('Enter a valid email address')),
})
export type RegisterValues = z.infer<typeof registerSchema>

export const forgotPasswordSchema = z.object({
  identifier: z.string().trim().min(1, 'Enter your email or username'),
})
export type ForgotPasswordValues = z.infer<typeof forgotPasswordSchema>

export const resetPasswordSchema = z.object({ password, confirm_password: z.string().min(1, 'Repeat your password') }).superRefine(confirmed)
export type ResetPasswordValues = z.infer<typeof resetPasswordSchema>

export const USERNAME_PATTERN = /^[a-z0-9]{3,20}$/

export const completeRegistrationSchema = z
  .object({
    username: z.string().trim().toLowerCase().regex(USERNAME_PATTERN, 'Use 3-20 lowercase letters and numbers, no spaces or symbols'),
    password,
    confirm_password: z.string().min(1, 'Repeat your password'),
  })
  .superRefine(confirmed)
export type CompleteRegistrationValues = z.infer<typeof completeRegistrationSchema>
