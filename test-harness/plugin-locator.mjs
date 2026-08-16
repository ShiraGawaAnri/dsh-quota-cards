// Resolves the installed copy of the plugin (profile node_modules) so its
// `schemastery` / `@deepseek-ai/*` imports resolve from the profile tree.
export const plugin = await import(
  'file:///C:/Users/Administrator/.dsh/profiles/web/node_modules/@dsh-external/dsh-quota-cards/lib/index.js'
)
