/** How a /cert/:id link names a certificate. */
export type CertificateRef = { token: string } | { hash: string };

const TOKEN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TRANSACTION_HASH = /^0x[0-9a-f]{64}$/i;

/**
 * Reads the id of a certificate link. New links carry an opaque code; links
 * shared before it existed carry the transaction hash and keep working.
 */
export function parseCertificateId(id = ''): CertificateRef | null {
  if (TOKEN.test(id)) return { token: id };
  if (TRANSACTION_HASH.test(id)) return { hash: id };
  return null;
}

/** The public link to a certificate, opened in the language it was shared in. */
export function certificateUrl(id: string, language: string): string {
  return `${window.location.origin}/cert/${id}?lang=${language}`;
}
