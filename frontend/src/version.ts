/*
  One place for the version string.

  It was hard-coded into the home top bar, which is exactly the sort of number
  that goes stale silently — nobody looks at it again until a client mentions it.
  Read from the build so it cannot disagree with what actually shipped.
*/
export const APP_VERSION: string = __APP_VERSION__
