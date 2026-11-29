export const MIN_PASSWORD_LENGTH = 6
export const MAX_PASSWORD_LENGTH = 128

// HTML patterns count code points. Native minlength and maxlength count UTF-16 units.
export const NEW_PASSWORD_PATTERN = `[^]{${MIN_PASSWORD_LENGTH},${MAX_PASSWORD_LENGTH}}`
