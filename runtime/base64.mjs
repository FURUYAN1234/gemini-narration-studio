// A repeated four-character regex group can exhaust V8's stack on large media.
// Check length and terminal padding separately, then scan for invalid bytes.
export function isBase64(data) {
  if (typeof data !== 'string' || !data.length || data.length % 4) return false;
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return !/[^A-Za-z0-9+/]/.test(pad ? data.slice(0, -pad) : data);
}
