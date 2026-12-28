import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { belongsToReport, previousWordPath } from '@/lib/word-versions';
import { readSaveProof } from '@/lib/document-save-proof';
import { buildWordDraft, type DraftSource } from '@/lib/word-draft';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface WordReport extends DraftSource {
  status: string;
  vessel_name: string | null;
  working_docx_path: string | null;
  working_docx_revision: number;
  working_docx_generation: string;
  approved_docx_path: string | null;
  approved_docx_revision: number | null;
  data_revision: number;
}

const cache = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers: cache });

function attachment(blob: Blob, name: string, kind: 'draft' | 'fields' | 'saved' | 'approved' | 'previous') {
  const safe = name.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\w-]+/g, '-').slice(0, 80);
  const suffix = { draft: 'rascunho', fields: 'dados-para-revisao', saved: 'salvo', approved: 'aprovado', previous: 'anterior' }[kind];
  return new Response(blob, { headers: {
    ...cache,
    'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'Content-Disposition': `attachment; filename="${safe || 'relatorio'}-${suffix}.docx"`,
    'X-Word-Kind': kind,
  } });
}

/** O GET não altera o documento oficial nem seu status. A sessão e a RLS
 * autorizam o relatório antes de acessar qualquer objeto privado do Storage. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return fail('Sessão expirada. Entre novamente.', 401);
  const query = new URL(req.url).searchParams;
  const draft = query.get('mode') === 'draft';
  const base = 'id,status,vessel_name,working_docx_path,working_docx_revision,working_docx_generation,approved_docx_path,approved_docx_revision,data_revision';
  const { data, error } = await client.from('reports')
    .select(draft ? base + ',variant,spreadsheet_path,extracted_data,operator_overrides,extracted_number_formats,operator_number_formats,extraction_issues,report_specs!reports_spec_id_fkey(spec)' : base)
    .eq('id', id).is('deleted_at', null).maybeSingle();
  if (error) return fail('Não foi possível consultar o relatório. Tente novamente.', 503);
  const row = data as unknown as WordReport | null;
  if (!row || row.id !== id) return fail('Relatório não encontrado.', 404);
  if (row.status === 'purged' && query.has('mode'))
    return fail('Apenas o Word aprovado está disponível após o período de retenção.', 409);
  if (!['extracted', 'in_review', 'editing', 'approved', 'generated', 'purged'].includes(row.status))
    return fail('Envie a planilha para preparar o Word.', 409);
  const filename = row.vessel_name || 'relatorio';
  try {
    if (draft) {
      if (query.has('revision') && query.get('revision') !== String(row.data_revision))
        return fail('Os dados mudaram. Atualize a revisão antes de baixar o Word.', 409);
      const { docx, kind } = await buildWordDraft(row);
      return attachment(new Blob([new Uint8Array(docx)]), filename, kind);
    }

    const approved = ['approved', 'generated', 'purged'].includes(row.status);
    const previous = query.get('mode') === 'previous';
    const path = previous
      ? await previousWordPath(client, id, row.working_docx_generation)
      : approved ? row.approved_docx_path : row.working_docx_path;
    if (previous && !path) return fail('O Word anterior não está disponível nesta versão.', 409);
    const revision = approved ? row.approved_docx_revision : row.working_docx_revision;
    if (!belongsToReport(id, path))
      return fail('O Word salvo ainda não está disponível. Você pode baixar o rascunho dos dados.', 409);
    if (req.headers.has('X-Save-Receipt')) {
      const proof = readSaveProof(req.headers.get('X-Save-Receipt') ?? undefined, 'saved', id, user.id);
      if (!proof || proof.path !== path || proof.revision !== revision)
        return fail('A versão do Word mudou. Salve novamente antes de baixar.', 409);
    }
    const result = await createServiceClient().storage.from('reports').download(path);
    if (result.error || !result.data?.size)
      return fail('O Word salvo não pôde ser recuperado. Tente novamente ou baixe o rascunho dos dados.', 503);
    return attachment(result.data, filename, previous ? 'previous' : approved ? 'approved' : 'saved');
  } catch {
    return fail('Não foi possível preparar o Word. Confira a conexão e tente novamente.', 503);
  }
}
