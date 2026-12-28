import { readReportPdf } from '@/lib/actions/editor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

/** Sem recibo, somente o PDF final. O recibo privado jamais vai na URL. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const result = await readReportPdf(id, req.headers.get('X-Save-Receipt') ?? undefined);
    if ('pending' in result) return new Response(null, { status: 202, headers });
    if ('error' in result) return Response.json(result, { status: 409, headers });
    return new Response(result.pdf, {
      headers: {
        ...headers,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="relatorio.pdf"',
        'Content-Length': String(result.pdf.size),
        ...(result.receipt && { 'X-Save-Receipt': result.receipt }),
      },
    });
  } catch {
    return Response.json({ error: 'Falha ao recuperar o PDF. Tente novamente.' }, { status: 503, headers });
  }
}
