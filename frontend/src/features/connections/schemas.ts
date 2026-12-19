import { z } from 'zod'

// Limits mirror HELP_REQUEST_SUBJECT_MAX_LEN / HELP_REQUEST_MESSAGE_MAX_LEN in routes/student/connections/crud.py.
export const SUBJECT_MAX = 100
export const MESSAGE_MAX = 300

export const askForHelpSchema = z.object({
  subject: z.string().trim().min(1, 'Say what you need help with').max(SUBJECT_MAX, `Keep it under ${SUBJECT_MAX} characters`),
  message: z.string().trim().max(MESSAGE_MAX, `Keep it under ${MESSAGE_MAX} characters`),
})
export type AskForHelpValues = z.infer<typeof askForHelpSchema>

export const findHelpSchema = z.object({
  subject: z.string().trim().min(1, 'Enter a subject').max(SUBJECT_MAX, `Keep it under ${SUBJECT_MAX} characters`),
})
export type FindHelpValues = z.infer<typeof findHelpSchema>
