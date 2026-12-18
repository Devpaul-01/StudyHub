import type { ComponentType } from 'react'

/**
 * Agent B's relationship widgets. They live in other features' `public.ts`, which may not exist
 * yet, so they are discovered at build time instead of imported: when the export is there the
 * profile uses it, otherwise it falls back to a plain link.
 */
type UserWidget = ComponentType<{ userId: number }>

const connections = import.meta.glob<{ ConnectButton?: UserWidget }>('../../connections/public.{ts,tsx}', { eager: true })
const messages = import.meta.glob<{ MessageButton?: UserWidget }>('../../messages/public.{ts,tsx}', { eager: true })

export const ConnectButtonWidget: UserWidget | undefined = Object.values(connections)[0]?.ConnectButton
export const MessageButtonWidget: UserWidget | undefined = Object.values(messages)[0]?.MessageButton
