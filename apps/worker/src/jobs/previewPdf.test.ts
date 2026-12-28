import { describe, it, expect, vi, beforeEach } from 'vitest';
import { previewPdf } from './previewPdf';

// O preview converte o working.docx EDITADO (mesmo caminho do generate_pdf) e sobe
// em um arquivo imutável por revisão e conteúdo, usado também pelo download.
const uploadMock = vi.fn();
const downloadMock = vi.fn();
const pdf = Buffer.from('%PDF-1.7 nova prévia %%EOF');
const svcMock = {
  storage: { from: vi.fn(() => ({ upload: uploadMock, download: downloadMock })) },
};

vi.mock('../lib/supabase', () => ({
  getServiceClient: () => svcMock,
}));

const loadReportMock = vi.fn();
const convertMock = vi.fn();
vi.mock('./generatePdf', () => ({
  isDuplicateObject: (error: { statusCode?: string }) => error.statusCode === '409',
  loadReport: (...args: unknown[]) => loadReportMock(...args),
  convertWorkingDocxToPdf: (...args: unknown[]) => convertMock(...args),
}));

describe('job preview_pdf (012/T-005, T-009)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    uploadMock.mockResolvedValue({ error: null });
    loadReportMock.mockResolvedValue({ status: 'editing', working_docx_revision: 7, working_docx_path: 'r1/working/v7.docx', pdf_paths: [] });
    convertMock.mockResolvedValue({ pdf, docx: Buffer.from('DOCX'), docHash: 'abc' });
  });

  it('vincula a prévia ao Word salvo e não sobrescreve outra versão', async () => {
    await previewPdf({ reportId: 'r1', revision: 7 });
    expect(convertMock).toHaveBeenCalledOnce();
    expect(uploadMock).toHaveBeenCalledWith(
      'r1/previews/r7-abc.pdf',
      pdf,
      { contentType: 'application/pdf', upsert: false },
    );
  });

  it('recupera uma prévia truncada ao tentar novamente sem alterar uma íntegra', async () => {
    const path = 'r1/previews/r7-abc.pdf';
    const duplicate = { error: { statusCode: '409', message: 'Already exists' } };
    uploadMock.mockResolvedValueOnce(duplicate);
    downloadMock.mockResolvedValueOnce({ data: new Blob(['%PDF-1.7 interrompida']), error: null });
    await previewPdf({ reportId: 'r1', revision: 7 });
    expect(downloadMock).toHaveBeenCalledWith(path);
    expect(uploadMock).toHaveBeenLastCalledWith(path, pdf, { contentType: 'application/pdf', upsert: true });
    uploadMock.mockResolvedValueOnce(duplicate);
    downloadMock.mockResolvedValueOnce({ data: new Blob(['%PDF-1.7 anterior %%EOF']), error: null });
    await previewPdf({ reportId: 'r1', revision: 7 });
    expect(uploadMock).toHaveBeenCalledTimes(3);
  });

  it('nunca troca a prévia se a consulta falhar ou a conversão sair incompleta', async () => {
    uploadMock.mockResolvedValueOnce({ error: { statusCode: '409', message: 'Already exists' } });
    downloadMock.mockResolvedValueOnce({ data: null, error: { message: 'Offline' } });
    await expect(previewPdf({ reportId: 'r1', revision: 7 })).rejects.toThrow(/prévia/);
    convertMock.mockResolvedValueOnce({ pdf: Buffer.from('%PDF-1.7 incompleta'), docHash: 'abc' });
    await expect(previewPdf({ reportId: 'r1', revision: 7 })).rejects.toThrow(/incompleta/);
    expect(uploadMock).toHaveBeenCalledTimes(1);
  });

  it('descarta jobs de outra revisão, órfãos e fora da edição', async () => {
    await previewPdf({ reportId: 'r1', revision: 6 });
    await previewPdf({ reportId: 'r1' } as never);
    loadReportMock.mockResolvedValueOnce({ status: 'approved', working_docx_revision: 7 });
    await previewPdf({ reportId: 'r1', revision: 7 });
    expect(convertMock).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it('lança erro pt-BR quando o relatório não existe', async () => {
    loadReportMock.mockResolvedValue(null);
    await expect(previewPdf({ reportId: 'nao-existe', revision: 7 })).rejects.toThrow(/não encontrado/);
    expect(convertMock).not.toHaveBeenCalled();
  });

  it('propaga falha de upload do preview', async () => {
    uploadMock.mockResolvedValue({ error: { message: 'storage indisponível' } });
    await expect(previewPdf({ reportId: 'r1', revision: 7 })).rejects.toThrow(/falha no upload do preview/);
  });
});
