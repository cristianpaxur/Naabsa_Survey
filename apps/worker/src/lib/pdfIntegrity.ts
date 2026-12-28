/** Detecta respostas HTML e transferências interrompidas antes da publicação. */
export function hasPdfEnvelope(bytes: Buffer): boolean {
  return (
    bytes.subarray(0, 5).equals(Buffer.from('%PDF-')) &&
    bytes.subarray(-1024).includes('%%EOF')
  );
}
