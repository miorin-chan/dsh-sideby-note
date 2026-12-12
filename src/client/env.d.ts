/** Chromium exposes the platform hint behind this non-standard shape. */
interface Navigator {
  userAgentData?: { platform?: string }
}

/** `?inline` stylesheets arrive as a string, not as a side-effectful import. */
declare module '*.css?inline' {
  const css: string
  export default css
}
