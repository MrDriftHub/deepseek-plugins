function readSlot(name) {
  const value = document.querySelector('meta[name="' + name + '"]')?.content
  try { return value ? JSON.parse(value) : undefined } catch { return undefined }
}

function localImage(path) {
  return typeof path === 'string' && /^\/(?!\/)[a-z0-9_./-]+$/i.test(path) && !path.includes('..')
}


export { readSlot, localImage }
