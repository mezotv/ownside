interface NuxtChunk {
  dynamicImports?: string[];
}

/** Omit the vendor import from Nuxt's SSR hints. The client import stays intact. */
export const deferOwnside =
  (vendorId: string) => (manifest: Record<string, NuxtChunk>) => {
    for (const chunk of Object.values(manifest)) {
      if (chunk.dynamicImports?.includes(vendorId)) {
        chunk.dynamicImports = chunk.dynamicImports.filter(
          (id) => id !== vendorId
        );
      }
    }
  };
