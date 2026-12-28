import { NextResponse, type NextRequest } from 'next/server';
import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
import { runExtraction, resolveVariant, type ReportSpec } from '@naabsa/core';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { audit } from '@/lib/audit';
import { publishSpreadsheet, TransitionConflict } from '@/lib/state-machine';
import { enqueueRenderSheets } from '@/lib/queue';
import { rateLimit } from '@/lib/rate-limit';

const MAX_BYTES = 20 * 1024 * 1024; // 20 MB (RF-04)
const BUCKET = 'reports';
const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Upload da planilha + extração (RF-04..RF-10). Valida XLSX/XLSM, roda o motor do
 * @naabsa/core sobre o spec congelado, persiste extracted_data/issues (imutáveis)
 * + vessel_name. Também aceita substituição explícita durante a revisão.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });
  }

  // Rate limit de upload (RNF-05): 10/min por usuário.
  const rl = rateLimit(`spreadsheet:${user.id}`, 10, 60_000);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error:
          'Muitas requisições. Aguarde alguns instantes e tente novamente.',
      },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    );
  }

  const form = await req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Arquivo ausente.' }, { status: 400 });
  }
  if (!/\.xls[xm]$/i.test(file.name)) {
    return NextResponse.json(
      { error: 'Envie uma planilha .xlsx ou .xlsm.' },
      { status: 415 },
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: 'Arquivo acima do limite de 20 MB.' },
      { status: 413 },
    );
  }

  const { data: reportRow } = await supabase
    .from('reports')
    .select('id,status,variant,spec_id,data_revision,working_docx_path,working_docx_revision,wopi_lock')
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();
  const report = reportRow as {
    id: string;
    status: string;
    variant: string | null;
    spec_id: string;
    data_revision: number;
    working_docx_path: string | null;
    working_docx_revision: number;
    wopi_lock: string | null;
  } | null;
  if (!report) {
    return NextResponse.json(
      { error: 'Relatório não encontrado.' },
      { status: 404 },
    );
  }
  const replacement = form.has('replaceDataRevision') || form.has('replaceWordRevision');
  const allowed = replacement
    ? report.status === 'in_review' && report.working_docx_path === null && report.wopi_lock === null &&
      form.get('replaceDataRevision') === String(report.data_revision) &&
      form.get('replaceWordRevision') === String(report.working_docx_revision)
    : report.status === 'draft';
  if (!allowed) {
    return NextResponse.json(
      { error: 'A revisão mudou ou já existe um Word em uso. Atualize a página e confira a versão antes de substituir a planilha.' },
      { status: 409 },
    );
  }

  const { data: specRow } = await supabase
    .from('report_specs')
    .select('spec')
    .eq('id', report.spec_id)
    .single();
  const spec = (specRow as { spec: ReportSpec } | null)?.spec;
  if (!spec) {
    return NextResponse.json(
      { error: 'Spec do relatório não encontrado.' },
      { status: 500 },
    );
  }

  // Extração (motor do core).
  let buffer: Buffer = Buffer.from(await file.arrayBuffer());
  let wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    // ExcelJS lê o cache de fórmulas, não executa VBA. Serializar somente
    // a planilha e reler os mesmos bytes que ficarão disponíveis ao worker.
    if (/\.xlsm$/i.test(file.name) || buffer.includes('vbaProject.bin')) {
      buffer = Buffer.from(await wb.xlsx.writeBuffer());
      wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    }
  } catch {
    return NextResponse.json({
      error: 'Não foi possível ler a planilha. Salve uma cópia .xlsx ou .xlsm no Excel, sem senha de abertura, e envie novamente.',
    }, { status: 422 });
  }
  // Variante AUTORITATIVA da planilha (spec resolve de Capa!L4). Persistida abaixo
  // para a coluna `variant` não ficar stale (UI/worker usam a mesma fonte).
  const resolvedVariant = resolveVariant(wb, spec).variant ?? report.variant;
  const { data, issues, numberFormats } = runExtraction(
    wb,
    spec,
    resolvedVariant,
  );

  // Formato incompatível preserva a revisão atual e permite tentar novamente.
  const blocking = issues.find(
    (i) => ['__fingerprint__', '__sheet__', '__variant__'].includes(i.field),
  );
  if (blocking) {
    return NextResponse.json({ error: blocking.message }, { status: 422 });
  }

  // Sobe o arquivo ao Storage (service role; bucket privado).
  const svc = createServiceClient();
  await svc.storage.createBucket(BUCKET, { public: false }).catch(() => {
    /* bucket já existe */
  });
  const path = `${id}/spreadsheets/${randomUUID()}.xlsx`;
  const { error: upErr } = await svc.storage
    .from(BUCKET)
    .upload(path, buffer, { upsert: false, contentType: XLSX_MIME });
  if (upErr) {
    return NextResponse.json(
      { error: 'Falha ao armazenar a planilha. Os dados atuais foram mantidos. Tente novamente.' },
      { status: 503 },
    );
  }

  try {
    await publishSpreadsheet(supabase, id, user.id, {
      path, specId: report.spec_id, variant: resolvedVariant, data, numberFormats, issues,
      vesselName: typeof data.vessel_name === 'string' ? data.vessel_name : null,
    }, report.data_revision, replacement ? report.working_docx_revision : undefined);
  } catch (error) {
    // Apenas o conflito confirmado deixa este arquivo sem referência.
    // Falha de rede pode ocorrer depois do commit e não autoriza remoção.
    if (error instanceof TransitionConflict) {
      await svc.storage.from(BUCKET).remove([path]).catch(() => {});
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return NextResponse.json({
      error: 'Não foi possível confirmar o envio. Recarregue o relatório antes de tentar novamente.',
    }, { status: 503 });
  }

  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = issues.filter((i) => i.level === 'warning').length;
  await audit(supabase, {
    reportId: id,
    actor: user.id,
    action: 'upload',
    payload: { file: file.name, size: file.size },
  });
  await audit(supabase, {
    reportId: id,
    actor: null,
    action: 'extraction',
    payload: {
      fields: Object.keys(data).length,
      formattedFields: Object.keys(numberFormats).length,
      errors,
      warnings,
    },
  });

  // O Draft Survey também pode renderizar sob demanda se a fila estiver indisponível.
  if (spec.report_type === 'draft_survey') {
    try {
      await enqueueRenderSheets({ reportId: id });
    } catch (err) {
      console.error('[spreadsheet] falha ao enfileirar render_sheets:', err);
    }
  }

  return NextResponse.json({ ok: true, reportId: id, errors, warnings });
}
