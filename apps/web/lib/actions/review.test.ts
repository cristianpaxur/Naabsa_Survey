import { beforeEach, describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { confirmData, getReviewStatus, setOverride, startWordRevision } from './review';
import bqsSpec from '../../../../tests/fixtures/specs/bqs.v4.json';
import draftSurveySpec from '../../../../tests/fixtures/specs/draft_survey.v1.json';
import {
  completeDraftSurveyData,
  completeDraftSurveyDataWithoutIntermediate,
} from '../__fixtures__/client-model';

// Base completa: o modelo do cliente exige os dados que imprime.
const draftComplete = await completeDraftSurveyData();
const draftWithoutIntermediate = await completeDraftSurveyDataWithoutIntermediate();

const memory = vi.hoisted(() => ({ user: true, row: {} as Record<string, any>, concurrent: false }));
const auditLog = vi.hoisted(() => vi.fn(async () => {}));
const download = vi.hoisted(() => vi.fn());
vi.mock('@/lib/audit', () => ({ audit: auditLog }));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({ storage: { from: () => ({ download }) } }),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: memory.user ? { id: 'u1' } : null } }) },
  from: () => {
    const filters: [string, unknown][] = []; let patch: Record<string, any> | undefined;
    let projection = '';
    const result = async () => {
      if (patch && memory.concurrent) memory.row.data_revision++;
      if (!filters.every(([key, value]) => memory.row[key] === value)) return { data: null, error: null };
      if (patch) {
        Object.assign(memory.row, patch); memory.row.data_revision++;
        memory.row.ai_review = { ...memory.row.ai_review, status: 'stale' };
      }
      const columns = projection.split(',').map((column) => column.trim().split('!')[0]!);
      return { data: Object.fromEntries(columns.map((column) => [column, memory.row[column]])), error: null };
    };
    const query = { select: (columns: string) => { projection = columns; return query; },
      eq: (key: string, value: unknown) => { filters.push([key, value]); return query; },
      is: (key: string, value: unknown) => { filters.push([key, value]); return query; },
      update: (value: Record<string, any>) => { patch = value; return query; },
      single: result, maybeSingle: result,
    }; return query;
  },
}) }));
beforeEach(() => {
  memory.user = true; memory.concurrent = false; auditLog.mockClear();
  download.mockReset();
  memory.row = { id: 'r1', status: 'in_review', deleted_at: null, working_docx_path: null, wopi_lock: null, variant: null, data_revision: 2, extracted_data: { imo: '111', vessel: 'Alpha', draft_fwd: 95 }, operator_overrides: {},
    extracted_number_formats: { summer_dwt: 2 }, operator_number_formats: {},
    extraction_issues: [{
      field: 'draft_fwd', origin: 'ai', level: 'warning', cell: 'C30',
      message: 'Calado AV: 95 m está muito fora da faixa plausível (2 a 25 m).', claim: { tipo: 'faixa', min: 2, max: 25 },
    }],
    ai_review: { status: 'done', data: { imo: '111', vessel: 'Alpha', draft_fwd: 95 }, dependencies: { draft_fwd: ['draft_fwd'] } },
    report_specs: { spec: { source: { common: { fields: {
      imo: { type: 'string', label: 'IMO', cell: 'C17', section: 'Navio' }, vessel: { type: 'string', label: 'Navio', cell: 'C18', section: 'Navio' },
      summer_dwt: { type: 'number', label: 'Porte bruto', cell: 'D10', section: 'Navio', decimals: 3 },
      draft_fwd: { type: 'number', label: 'Calado AV', cell: 'C30', section: 'Calados', unit: 'm' },
    } }, by_variant: {} }, validations: [] } },
  };
});
describe('revisão integrada nas server actions', () => {
  it('recupera o total BQS de um relatório salvo e conserva o ajuste do operador', async () => {
    const workbook = new ExcelJS.Workbook();
    const vessel = workbook.addWorksheet('Vessel');
    vessel.getCell('A53').value = 'Tanque inicial da tabela';
    vessel.getCell('L53').value = 124.125;
    vessel.getCell('A61').value = 'Tanque final da tabela';
    vessel.getCell('L61').value = 0.375;
    vessel.getCell('L78').value = { formula: 'SUM(L60:L77)', result: 0.375 };
    const spreadsheet = await workbook.xlsx.writeBuffer();
    download.mockResolvedValue({ data: { arrayBuffer: async () => spreadsheet }, error: null });
    const extracted = { vessel_close_vac: 0.375 };
    memory.row.report_specs.spec = bqsSpec;
    memory.row.spreadsheet_path = 'r1/spreadsheet.xlsx';
    memory.row.extracted_data = extracted;
    memory.row.extraction_issues = [
      { field: 'vessel_close_vac', cell: 'L78', level: 'warning', origin: 'ai', message: 'Total incompatível' },
    ];
    memory.row.ai_review = { status: 'done', data: extracted };

    const status = await getReviewStatus('r1');
    if ('error' in status) throw new Error(status.error);
    expect(status.issues).not.toContainEqual(expect.objectContaining({ field: 'vessel_close_vac' }));
    expect(await setOverride('r1', 'vessel_close_vac', null)).toMatchObject({
      savedField: { value: 124.5, isOverride: false },
    });
    expect(await setOverride('r1', 'vessel_close_vac', 125.1)).toMatchObject({
      savedField: { value: 125.1, isOverride: true },
    });
    expect(memory.row.extracted_data).toEqual({ vessel_close_vac: 0.375 });
  });

  it('consulta O19 na planilha de um relatório antigo com o espelho C38 desatualizado', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Intermediario').getCell('O19').value = {
      formula: '1/0', result: { error: '#DIV/0!' },
    };
    const spreadsheet = await workbook.xlsx.writeBuffer();
    download.mockResolvedValue({ data: { arrayBuffer: async () => spreadsheet }, error: null });
    memory.row.report_specs.spec = draftSurveySpec;
    memory.row.spreadsheet_path = 'r1/spreadsheet.xlsx';
    memory.row.extracted_data = {
      ...draftWithoutIntermediate,
      vessel_name: 'MV Alpha', port: 'Santos', cargo: 'Grãos',
      initial_date: '2026-07-28', intermediate_date: '2026-07-27', final_date: '2026-07-30',
      int_fig_naabsa: 60000,
      int_fwd_mean: 0, int_mid_mean: 0, int_aft_mean: 0,
    };
    memory.row.extraction_issues = [
      { field: 'intermediate_date', cell: 'C5', level: 'warning', origin: 'ai', message: 'Data anterior à inicial' },
    ];
    memory.row.ai_review = null;

    expect(await getReviewStatus('r1')).toMatchObject({ issues: [] });
    expect(download).toHaveBeenCalledWith('r1/spreadsheet.xlsx');
    expect(await confirmData('r1')).toEqual({ ok: true });
  });

  it.each([true, false])('recupera os horários da planilha de um relatório antigo (snapshot da IA: %s)', async (hasSnapshot) => {
    const workbook = new ExcelJS.Workbook();
    const initial = workbook.addWorksheet('Inicial');
    initial.getCell('G7').value = { formula: 'TIME(0,0,0)', result: 0 };
    initial.getCell('H7').value = 10 / 24;
    workbook.addWorksheet('final').getCell('H5').value = 16 / 24;
    const spreadsheet = await workbook.xlsx.writeBuffer();
    download.mockResolvedValue({ data: { arrayBuffer: async () => spreadsheet }, error: null });

    const spec = structuredClone(draftSurveySpec);
    Object.assign(spec.source.common.fields.initial_start, { sheet: 'Capa', cell: 'M7' });
    Object.assign(spec.source.common.fields.initial_end, { sheet: 'Capa', cell: 'N7' });
    Object.assign(spec.source.common.fields.final_start, { sheet: 'Capa', cell: 'M9' });
    Object.assign(spec.source.common.fields.final_end, { sheet: 'Capa', cell: 'N9' });
    const extracted = {
      ...draftWithoutIntermediate,
      vessel_name: 'MV Alpha', port: 'Santos', cargo: 'Grãos',
      initial_date: '2026-11-01', final_date: '2026-11-03',
      initial_start: null, initial_end: '08:50', final_start: null, final_end: '16:00',
      intermediate_cargo_quantity: null, lbp: 1900,
    };
    // A IA não opina sobre campo vazio: a ausência é da validação determinística.
    const missingWarning = { field: 'final_start', cell: 'M9', level: 'warning', origin: 'ai', message: 'Início final ausente' };
    const finalWarning = {
      field: 'lbp', cell: 'C21', level: 'warning', origin: 'ai',
      message: 'LBP: 1.900 m está muito fora da faixa plausível (50 a 400 m).', claim: { tipo: 'faixa', min: 50, max: 400 },
    };
    memory.row.report_specs.spec = spec;
    memory.row.spreadsheet_path = 'r1/spreadsheet.xlsx';
    memory.row.extracted_data = { ...extracted };
    memory.row.extraction_issues = [
      { field: 'initial_start', cell: 'M7', level: 'warning', origin: 'ai', message: 'Início inicial ausente' },
      missingWarning,
      finalWarning,
    ];
    memory.row.ai_review = { status: 'done', ...(hasSnapshot ? { data: extracted } : {}) };

    // O aviso da IA sobre o início final vazio sai; a validação cobra o campo,
    // que o modelo do cliente imprime ("from … up to …").
    expect(await getReviewStatus('r1')).toMatchObject({ issues: [
      expect.objectContaining({ field: 'final_start', cell: 'M9', level: 'error', origin: 'validation' }),
    ] });
    expect(await setOverride('r1', 'initial_end', null)).toMatchObject({
      savedField: { value: '10:00', isOverride: false },
    });
    expect(await setOverride('r1', 'initial_start', '00:25')).toMatchObject({
      savedField: { value: '00:25', isOverride: true },
    });
    expect(memory.row.operator_overrides.initial_start).toBe('00:25');
    expect(await setOverride('r1', 'initial_start', null)).toMatchObject({
      savedField: { value: '00:00', isOverride: false },
    });
    expect(memory.row.extracted_data).toEqual(extracted);
  });

  it.each(['24:00', '09:60', '9:00', 0])('rejeita hora fora do formato HH:MM: %s', async (value) => {
    memory.row.report_specs.spec = draftSurveySpec;
    expect(await setOverride('r1', 'initial_start', value)).toHaveProperty('error');
    expect(memory.row.operator_overrides).toEqual({});
  });

  it('bloqueia cronologia inválida com carga intermediária mesmo com a IA desativada', async () => {
    memory.row.report_specs.spec = draftSurveySpec;
    memory.row.extracted_data = {
      ...draftComplete,
      vessel_name: 'MV Alpha', port: 'Santos', cargo: 'Grãos',
      initial_date: '2026-07-28', intermediate_date: '2026-07-27', final_date: '2026-07-30',
      intermediate_cargo_quantity: 60000,
      int_fwd_mean: 10, int_mid_mean: 11, int_aft_mean: 12,
    };
    memory.row.extraction_issues = [];
    memory.row.ai_review = { status: 'disabled' };

    expect(await getReviewStatus('r1')).toMatchObject({
      issues: [expect.objectContaining({ field: 'intermediate_date', level: 'error' })],
    });
    expect(await confirmData('r1')).toHaveProperty('error');
    expect(auditLog).not.toHaveBeenCalled();

    expect(await setOverride('r1', 'intermediate_date', '2026-07-28')).toMatchObject({ issues: [] });
    expect(await confirmData('r1')).toEqual({ ok: true });
  });

  it('salvar somente precisão preserva os dígitos sem reativar aviso antigo', async () => {
    memory.row.extracted_data.summer_dwt = 81.2345;
    memory.row.ai_review = {
      status: 'done', data: { ...memory.row.extracted_data },
      numberFormats: { summer_dwt: 2 }, dependencies: { draft_fwd: ['summer_dwt'] },
    };
    expect(await setOverride('r1', 'summer_dwt', 81.2345, 3)).toMatchObject({
      issues: [], revision: 3,
      savedField: { value: 81.2345, displayDecimals: 3, isOverride: true },
    });
    expect(await getReviewStatus('r1')).toMatchObject({ issues: [] });
    expect(memory.row.operator_overrides).toEqual({ summer_dwt: 81.2345 });
  });

  it('salva número e casas juntos e audita alteração apenas de formato', async () => {
    memory.row.operator_overrides = { summer_dwt: 81 };
    memory.row.operator_number_formats = { summer_dwt: 2, outro: 4 };
    expect(await setOverride('r1', 'summer_dwt', 81, 1)).toMatchObject({ revision: 3, savedField: { value: 81, displayDecimals: 1, isOverride: true } });
    expect(memory.row.operator_overrides).toEqual({ summer_dwt: 81 });
    expect(memory.row.operator_number_formats).toEqual({ summer_dwt: 1, outro: 4 });
    expect(auditLog).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      payload: expect.objectContaining({ before: 81, after: 81, beforeFormat: 2, afterFormat: 1 }),
    }));
  });

  it.each([0, 100])('preserva o limite válido de %i casas', async (decimals) => {
    expect(await setOverride('r1', 'summer_dwt', 81, decimals)).toMatchObject({ revision: 3 });
    expect(memory.row.operator_number_formats).toEqual({ summer_dwt: decimals });
  });

  it('limpar override remove precisão sem tocar no formato extraído', async () => {
    memory.row.operator_overrides = { summer_dwt: 81 };
    memory.row.extracted_data.summer_dwt = 80;
    memory.row.operator_number_formats = { summer_dwt: 1, outro: 4 };
    expect(await setOverride('r1', 'summer_dwt', null, undefined)).toMatchObject({ savedField: { value: 80, displayDecimals: 2, isOverride: false } });
    expect(memory.row.operator_overrides).toEqual({ summer_dwt: null });
    expect(memory.row.operator_number_formats).toEqual({ outro: 4 });
    expect(memory.row.extracted_number_formats).toEqual({ summer_dwt: 2 });
    expect(auditLog).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      payload: expect.objectContaining({ beforeFormat: 1, afterFormat: null }),
    }));
  });

  it('edição sem precisão remove formato antigo para voltar ao fallback', async () => {
    memory.row.operator_number_formats = { summer_dwt: 1 };
    await setOverride('r1', 'summer_dwt', 82);
    expect(memory.row.operator_number_formats).toEqual({});
  });

  it.each([-1, 1.5, 101, NaN, Infinity, '2', null])('rejeita precisão inválida %s antes de salvar', async (decimals) => {
    expect(await setOverride('r1', 'summer_dwt', 81, decimals as number)).toHaveProperty('error');
    expect(memory.row.data_revision).toBe(2);
    expect(memory.row.operator_overrides).toEqual({});
    expect(memory.row.operator_number_formats).toEqual({});
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('rejeita precisão em campo textual', async () => {
    expect(await setOverride('r1', 'vessel', 'Beta', 2)).toHaveProperty('error');
    expect(memory.row.data_revision).toBe(2);
  });

  it.each(['81', NaN, Infinity, true])('rejeita valor não numérico ou não finito em campo number: %s', async (value) => {
    expect(await setOverride('r1', 'summer_dwt', value, 2)).toHaveProperty('error');
    expect(memory.row.data_revision).toBe(2);
  });

  it('conflito de revisão não persiste valor nem formato nem auditoria', async () => {
    memory.concurrent = true;
    expect(await setOverride('r1', 'summer_dwt', 81, 2)).toHaveProperty('error');
    expect(memory.row.operator_overrides).toEqual({});
    expect(memory.row.operator_number_formats).toEqual({});
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('mantém avisos de leitura do Draft e descarta avisos históricos de IA', async () => {
    const warning = { origin: 'extraction', field: 'fin_figures_acting_as', level: 'warning', cell: 'J49', message: 'Peso não informado.' };
    memory.row.report_specs.spec = draftSurveySpec;
    memory.row.extracted_data = draftComplete;
    memory.row.extraction_issues.push(warning);
    expect(await getReviewStatus('r1')).toMatchObject({ issues: [warning] });
    expect(await setOverride('r1', 'operator', 'Novo')).toMatchObject({ issues: [warning] });
  });

  it('ignora toda sugestão de IA de relatórios antigos', async () => {
    expect(await getReviewStatus('r1')).toMatchObject({ issues: [], revision: 2 });
  });
  it('revalida localmente tanto a edição relacionada quanto a de outro dado', async () => {
    expect(await setOverride('r1', 'vessel', 'Beta')).toMatchObject({ issues: [], revision: 3 });
    expect(await setOverride('r1', 'draft_fwd', 9.5)).toMatchObject({ issues: [], revision: 4 });
  });
  it('preserva mudança concorrente e não expõe revisão em sessão expirada', async () => {
    memory.concurrent = true;
    expect(await setOverride('r1', 'imo', '222')).toHaveProperty('error');
    expect(memory.row.operator_overrides).toEqual({});
    memory.user = false;
    expect(await getReviewStatus('r1')).toHaveProperty('error');
  });

  it('mostra a falha de leitura do BQS até a correção explícita do campo', async () => {
    memory.row.report_specs.spec = {
      ...memory.row.report_specs.spec,
      report_type: 'bqs',
      source: { common: { fields: {
        meeting_end: { type: 'time', label: 'Fim da reunião', cell: 'F22', section: 'Cronologia' },
      } } },
    };
    memory.row.extracted_data = { meeting_end: null };
    const extractionError = {
      field: 'meeting_end', cell: 'F23', origin: 'extraction', level: 'error',
      message: "Hora inválida: 'falha de cálculo'.",
    };
    memory.row.extraction_issues = [extractionError];
    memory.row.ai_review = { status: 'disabled' };

    expect(await getReviewStatus('r1')).toMatchObject({ issues: [extractionError] });
    expect(await confirmData('r1')).toHaveProperty('error');
    expect(await setOverride('r1', 'meeting_end', '00:00')).toMatchObject({ issues: [] });
    expect(await getReviewStatus('r1')).toMatchObject({ issues: [] });
    expect(await confirmData('r1')).toEqual({ ok: true });
  });

  it('oculta texto livre e sugestões de faixa já salvas da IA (BQS)', async () => {
    memory.row.report_specs.spec = bqsSpec;
    const extracted = {
      arrival_end: null, departure_end: null, bunkering_end: null, meeting_end: '23:20',
      bunkering_completed_date: '2026-11-02', bunkering_completed_start: '00:00', vessel_open_fore: 95,
    };
    const warning = (field: string) => ({ field, cell: null, level: 'warning', origin: 'ai', message: 'Conferir horário' });
    const verified = {
      field: 'vessel_open_fore', cell: null, level: 'warning', origin: 'ai',
      message: 'Calado proa: 95 está muito fora da faixa plausível (2 a 20).', claim: { tipo: 'faixa', min: 2, max: 20 },
    };
    memory.row.extracted_data = extracted;
    memory.row.extraction_issues = [...['arrival_end', 'departure_end', 'bunkering_end', 'meeting_end'].map(warning), verified];
    memory.row.ai_review = { status: 'done', data: extracted };

    const status = await getReviewStatus('r1');
    if ('error' in status) throw new Error(status.error);
    expect(status.issues.filter(i => i.origin === 'ai')).toEqual([]);
  });

});

describe('integridade dos dados revisados', () => {
  it.each([
    ['date', '2026-02-29'], ['date', '03/10/2026'], ['boolean', 'false'],
    ['enum', 'Outra opção'], ['string', 19], ['string', false],
  ] as const)('rejeita um valor incompatível com %s sem alterar a revisão', async (type, value) => {
    memory.row.report_specs.spec.source.common.fields.new_field = {
      type, label: 'Novo campo', cell: 'A1', section: 'Dados', options: ['Opção'],
    };
    expect(await setOverride('r1', 'new_field', value)).toHaveProperty('error');
    expect(memory.row.data_revision).toBe(2);
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('não sobrescreve uma revisão mais recente a partir de uma aba desatualizada', async () => {
    expect(await setOverride('r1', 'vessel', 'Old', undefined, 1)).toHaveProperty('error');
    expect(await confirmData('r1', 1)).toHaveProperty('error');
    expect(memory.row.operator_overrides).toEqual({});
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('distingue limpeza explícita de restaurar o dado da planilha', async () => {
    expect(await setOverride('r1', 'draft_fwd', '')).toMatchObject({ savedField: { value: '', isOverride: true } });
    expect(await setOverride('r1', 'draft_fwd', null)).toMatchObject({ savedField: { value: 95, isOverride: false } });
  });
});


describe('nova versão a partir da revisão', () => {
  beforeEach(() => {
    Object.assign(memory.row, {
      working_docx_path: 'r1/working/original.docx', working_docx_revision: 7,
      working_docx_generation: 'g1', working_docx_saved_at: '2026-05-01',
      approved_docx_path: 'r1/working/approved.docx', approved_docx_revision: 3,
    });
  });

  it('impede substituir dados silenciosamente de um Word já montado', async () => {
    expect(await setOverride('r1', 'vessel', 'Beta', undefined, 2))
      .toMatchObject({ error: expect.stringMatching(/nova versão/i) });
    expect(memory.row.operator_overrides).toEqual({});
  });
  it('preserva o original e o aprovado, e permite corrigir a nova versão', async () => {
    expect(await startWordRevision('r1', 2, 7)).toEqual({ ok: true });
    expect(memory.row).toMatchObject({
      working_docx_path: null, working_docx_saved_at: null, working_docx_revision: 8,
      approved_docx_path: 'r1/working/approved.docx', approved_docx_revision: 3,
      status: 'in_review', extracted_data: { vessel: 'Alpha' },
    });
    expect(memory.row.working_docx_generation).not.toBe('g1');
    expect(auditLog).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'word_version_archived',
      payload: expect.objectContaining({
        path: 'r1/working/original.docx', revision: 7, nextGeneration: memory.row.working_docx_generation,
      }),
    }));
    expect(await setOverride('r1', 'vessel', 'Beta', undefined, memory.row.data_revision))
      .toHaveProperty('savedField.value', 'Beta');
  });
  it.each([{ working_docx_revision: 8 }, { data_revision: 3 }, { wopi_lock: 'editor' },
    { deleted_at: '2026-05-02' }, { status: 'editing' }])('não invalida um Word inacessível ou em uso %j', async patch => {
    Object.assign(memory.row, patch);
    expect(await startWordRevision('r1', 2, 7)).toHaveProperty('error');
    expect(memory.row.working_docx_path).toBe('r1/working/original.docx');
  });
  it('não perde a versão anterior se a auditoria estiver indisponível', async () => {
    auditLog.mockRejectedValueOnce(new Error('offline'));
    expect(await startWordRevision('r1', 2, 7)).toHaveProperty('error');
    expect(memory.row.working_docx_path).toBe('r1/working/original.docx');
  });
});
