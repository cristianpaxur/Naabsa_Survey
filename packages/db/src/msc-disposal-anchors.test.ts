import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  resolveReportData,
  runExtraction,
  validateSpec,
  type ReportSpec,
} from '@naabsa/core';
import ExcelJS from 'exceljs';
import { expect, it } from 'vitest';
import { createTestDatabase } from './testDatabase';

const migration = (name: string) =>
  readFile(new URL('../migrations/' + name, import.meta.url), 'utf8');

it('0035 — corrige as duas variantes de Sludge, mantendo as versões congeladas e os valores manuais', async () => {
  const db = await createTestDatabase('0030_register_bqs_v2.sql');
  try {
    const old = JSON.parse(
      await readFile(
        new URL('../../../tests/fixtures/specs/msc.v1.json', import.meta.url),
        'utf8',
      ),
    ) as ReportSpec;
    // Em produção a 0031 herdou uma versão sem os dois campos da 0027.
    delete old.source.common.fields.sludge_disposed;
    delete old.source.common.fields.retained_chief;
    old.version = 12;
    await db.query(
      `insert into report_specs(report_type_id, version, spec)
      select id, 12, $1 from report_types where slug='msc'`,
      [old],
    );
    await db.exec(`update report_types t set active_spec_id=s.id from report_specs s
      where t.id=s.report_type_id and t.slug='msc' and s.version=12`);
    await db.exec(await migration('0031_msc_sludge_flowmeters.sql'));
    const active = async () =>
      (
        await db.query<{ spec: ReportSpec }>(`
      select spec from report_specs s join report_types t on t.active_spec_id=s.id
      where t.slug='msc'`)
      ).rows[0]!.spec;
    const previous = await active();
    expect(previous.source.legacy_layout?.fields).toMatchObject({
      sludge_disposed: null,
      retained_chief: null,
    });
    await db.exec(`
      with actor as (insert into auth.users(id) values (gen_random_uuid()) returning id)
      insert into reports(report_type_id,spec_id,created_by,status,operator_overrides,
        operator_number_formats,working_docx_path,pdf_paths)
      select t.id,t.active_spec_id,actor.id,st::report_status,
        '{"sludge_disposed":50,"retained_chief":0}','{"sludge_disposed":2}',
        'word.docx','{final.pdf}' from report_types t cross join actor
        cross join unnest(array['draft','editing','approved','generated']) st where slug='msc'`);
    const snapshot = async () =>
      (await db.query('select * from reports order by id')).rows;
    const before = await snapshot();
    const sql = await migration('0035_msc_disposal_anchors.sql');
    await db.exec(sql);
    await db.exec(sql);
    const fixed = await active();
    expect(validateSpec(fixed)).toMatchObject({ valid: true });
    expect(fixed.version).toBe(14);
    expect(await snapshot()).toEqual(before);
    expect(
      (
        await db.query(`select spec from report_specs s join report_types t
      on t.id=s.report_type_id where t.slug='msc' and s.version=13`)
      ).rows,
    ).toEqual([{ spec: previous }]);
    expect(
      (
        await db.query(
          "select * from audit_log where action='msc_disposal_anchors_activated'",
        )
      ).rows,
    ).toHaveLength(1);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(
      fileURLToPath(
        new URL(
          '../../../tests/fixtures/planilhas/msc/msc.real.v1.xlsx',
          import.meta.url,
        ),
      ),
    );
    const sheet = wb.getWorksheet('Sludge')!;
    expect(runExtraction(wb, previous).data).not.toHaveProperty(
      'sludge_disposed',
    );
    const legacy = runExtraction(wb, fixed).data;
    expect(legacy.__legacy_layout).toBe(true);
    expect(legacy.sludge_disposed).toBeCloseTo(47.02);
    expect(legacy.retained_chief).toBeCloseTo(16.68);
    sheet.spliceRows(17, 0, [], [], []);
    sheet.getCell('K27').value = { formula: 'E27-I27', result: 82.1 };
    sheet.getCell('D37').value = { formula: 'D33-K27', result: 15.6 };
    sheet.getCell('K39').value = 999;
    for (const revised of [false, true]) {
      if (revised) wb.getWorksheet('LOG Audit')!.getCell('B36').value = null;
      const { data } = runExtraction(wb, fixed);
      expect(Boolean(data.__legacy_layout)).toBe(!revised);
      expect(data).toMatchObject({
        sludge_disposed: 82.1,
        retained_chief: 15.6,
      });
      const manual = { sludge_disposed: 0, retained_chief: '' };
      expect(resolveReportData(fixed, null, data, manual)).toMatchObject(
        manual,
      );
    }
    sheet.getCell('B28').value = 'TOTAL';
    const ambiguous = runExtraction(wb, fixed);
    expect(ambiguous.data.sludge_disposed).toBeNull();
    expect(ambiguous.issues).toContainEqual(
      expect.objectContaining({ field: 'sludge_disposed', level: 'error' }),
    );

    const custom = structuredClone(previous);
    custom.version = 15;
    custom.source.common.fields.sludge_disposed!.cell = 'Z99';
    custom.source.legacy_layout!.fields.retained_chief = {
      ...previous.source.common.fields.retained_chief!,
      cell: 'Z98',
    };
    await db.query(
      `insert into report_specs(report_type_id, version, spec)
      select id, 15, $1 from report_types where slug='msc'`,
      [custom],
    );
    await db.exec(`update report_types t set active_spec_id=s.id from report_specs s
      where t.id=s.report_type_id and t.slug='msc' and s.version=15`);
    await db.exec(sql);
    const preserved = await active();
    expect(preserved.source.common.fields.sludge_disposed?.cell).toBe('Z99');
    expect(preserved.source.legacy_layout?.fields.sludge_disposed).toBeNull();
    expect(preserved.source.legacy_layout?.fields.retained_chief?.cell).toBe(
      'Z98',
    );
  } finally {
    await db.close();
  }
}, 30000);
