// The Lynx dev server drives hot reloads through webpack's `import.meta.webpackHot`. It is only
// present in development, so it is optional here rather than required.
interface ImportMeta {
  webpackHot?: {
    accept(): void
  }
}
declare module '*.css'
