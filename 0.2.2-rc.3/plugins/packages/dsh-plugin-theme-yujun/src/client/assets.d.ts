declare module '*.svg' {
  const imageUrl: string
  export default imageUrl
}

declare module '*.css?inline' {
  const stylesheet: string
  export default stylesheet
}
