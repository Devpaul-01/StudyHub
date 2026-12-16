import { createContext, useContext, type ReactNode } from 'react'
import { getRegistry, type FeatureRegistry } from './registry'

const RegistryContext = createContext<FeatureRegistry | null>(null)

/** Lets tests (and Storybook-style tooling) render the shell against a custom set of features. */
export function RegistryProvider({ registry, children }: { registry: FeatureRegistry; children: ReactNode }) {
  return <RegistryContext.Provider value={registry}>{children}</RegistryContext.Provider>
}

export function useRegistry(): FeatureRegistry {
  return useContext(RegistryContext) ?? getRegistry()
}
