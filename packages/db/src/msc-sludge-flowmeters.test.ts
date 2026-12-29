import { PGlite } from '@electric-sql/pglite';
import {
  collectFields,
  recoverReportSourceData,
  resolveReportData,
  runExtraction,
  validateSpec,
  type ReportSpec,
} from '@naabsa/core';
import ExcelJS from 'exceljs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const fixture = (path: string) =>
  new URL(`../../../tests/fixtures/${path}`, import.meta.url);

describe('0031 — MSC Sludge Disposal, production rate and flowmeters', () => {
  it('activates the requested sources with legacy workbook support and retains frozen specs', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        create table report_types(id uuid primary key default gen_random_uuid(), slug text, active_spec_id uuid);
        create table report_specs(id uuid primary key default gen_random_uuid(), report_type_id uuid, version int, spec jsonb, unique(report_type_id, version));
        create table reports(id uuid primary key default gen_random_uuid(), spec_id uuid, status text);
        create table audit_log(action text, payload jsonb);
      `);
      const previous = JSON.parse(
        await readFile(fixture('specs/msc.v1.json'), 'utf8'),
      ) as ReportSpec;
      previous.source.common.fields['purifier_temp']!.label =
        'Temperatura personalizada';
      const { id: typeId } = (
        await db.query<{ id: string }>(
          "insert into report_types(slug) values('msc') returning id",
        )
      ).rows[0]!;
      const { id: previousId } = (
        await db.query<{ id: string }>(
          'insert into report_specs(report_type_id, version, spec) values ($1, 12, $2) returning id',
          [typeId, previous],
        )
      ).rows[0]!;
      await db.query('update report_types set active_spec_id = $1', [
        previousId,
      ]);
      await db.query(
        "insert into reports(spec_id, status) values ($1, 'editing'), ($1, 'generated')",
        [previousId],
      );

      const migration = await readFile(
        new URL(
          '../migrations/0031_msc_sludge_flowmeters.sql',
          import.meta.url,
        ),
        'utf8',
      );
      await db.exec(migration);
      await db.exec(migration);
      const active = (
        await db.query<{ spec: ReportSpec; version: number }>(
          'select s.spec, s.version from report_specs s join report_types t on t.active_spec_id = s.id',
        )
      ).rows[0]!;
      expect(active.version).toBe(13);
      expect(active.spec.version).toBe(13);
      expect(validateSpec(active.spec)).toMatchObject({ valid: true });
      expect(active.spec.source.common.fields['purifier_temp']).toEqual(
        previous.source.common.fields['purifier_temp'],
      );
      expect((await db.query('select spec_id from reports')).rows).toEqual([
        { spec_id: previousId },
        { spec_id: previousId },
      ]);
      expect(
        (
          await db.query('select spec from report_specs where id = $1', [
            previousId,
          ])
        ).rows,
      ).toEqual([{ spec: previous }]);
      expect(
        (await db.query('select action from audit_log')).rows,
      ).toHaveLength(1);

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.readFile(
        fileURLToPath(fixture('planilhas/msc/msc.real.v1.xlsx')),
      );
      const historical = runExtraction(workbook, previous);
      const legacy = runExtraction(workbook, active.spec);
      expect(legacy.issues).toEqual(historical.issues);
      expect(legacy.data).toMatchObject(historical.data);
      const legacyData = resolveReportData(active.spec, null, legacy.data);
      expect(legacyData).not.toHaveProperty('flowmeter_surveyor_total');
      const legacyFields = Object.fromEntries(
        collectFields(active.spec, null, legacyData),
      );
      expect(legacyFields['flowmeter_total']?.cell).toBe('E37');

      const sludge = workbook.getWorksheet('Sludge')!;
      const log = workbook.getWorksheet('LOG Audit')!;
      // Relocate the comparison rows and give all requested cells distinct values.
      for (const cell of ['B44', 'D44', 'E55', 'I27', 'K39'])
        sludge.unMergeCells(cell);
      sludge.getCell('B34').value = null;
      for (const [cell, label] of Object.entries({
        B37: 'Sludge retained aft actual disposal',
        B38: 'SURVEYOR FIGURES',
        B39: 'Sludge ROB at berthing',
        B40: 'Sludge Production',
        B41: 'Log book Consumption',
        B42: 'Per Flowmeter',
        B43: 'Difference btw logbook and FLM',
        B44: 'Flowmeter Accourancy',
        B45: 'Sludge Rate Production',
      }))
        sludge.getCell(cell).value = label;
      for (const [cell, value] of Object.entries({
        K39: 38.25,
        D37: 73.75,
        I27: 78.9,
        E55: 24.5,
        D39: 117.9,
        D40: 108.2,
        D41: 2270.3,
        D42: 511.495,
        D43: -1758.809,
        D44: { formula: 'D43/D42', result: -3.4386 },
        D45: 0.0477,
      }))
        sludge.getCell(cell).value = value;
      sludge.getCell('D44').numFmt = '0.00%';
      sludge.getCell('D45').numFmt = '0.00%';
      for (const [cell, label] of Object.entries({
        B41: 'Per Logbook',
        B42: 'Per Flowmeter',
        B43: 'Flowmeter Discrepancy',
        B44: 'Flowmeter Accourancy',
      })) {
        log.unMergeCells(cell);
        log.getCell(cell).value = label;
      }
      log.getCell('E41').value = 2262.63;
      log.getCell('E42').value = 512.125;
      log.getCell('E43').value = -1750.505;
      log.getCell('E44').value = -341.81;
      log.getCell('E44').numFmt = '0.00"%"';

      const updatedWorkbook = new ExcelJS.Workbook();
      await updatedWorkbook.xlsx.load(await workbook.xlsx.writeBuffer());
      const result = runExtraction(updatedWorkbook, active.spec);
      const expected = {
        sludge_disposed: 38.25,
        retained_chief: 73.75,
        retained_after_discharge: 78.9,
        sludge_pumping_rate: 24.5,
        sludge_rate_surveyor: 4.77,
        consumption_surveyor: 2270.3,
        flowmeter_logbook_total: 2262.63,
        flowmeter_total: 512.125,
        flowmeter_difference: -1750.505,
        flowmeter_accuracy: -341.81,
        flowmeter_surveyor_total: 511.495,
        consumption_flowmeter_difference: -1758.809,
        consumption_flowmeter_percentage: -343.86,
      };
      expect(result.issues.filter(({ field }) => field in expected)).toEqual(
        [],
      );
      for (const [field, value] of Object.entries(expected)) {
        expect(result.data[field], field).toBeCloseTo(value, 8);
      }
      expect(result.numberFormats['consumption_flowmeter_percentage']).toBe(2);
      expect(
        resolveReportData(active.spec, null, result.data, {
          sludge_pumping_rate: 0,
        }),
      ).toMatchObject({ sludge_pumping_rate: 0 });

      sludge.getCell('D44').value = null;
      log.getCell('E43').value = { formula: '0', result: 0 };
      expect(runExtraction(workbook, active.spec).data).toMatchObject({
        consumption_flowmeter_percentage: null,
        flowmeter_difference: 0,
      });
      // Terceiro layout. A linha D42 agora é uma taxa e D43 é volume retido.
      for (const [cell, value] of Object.entries({
        B30: 'Per Logbook', B31: 'Per Flowmeter', B32: 'Flowmeter Discrepancy',
        B33: 'Flowmeter Accourancy', B36: 'REMARKS:',
        E30: 13, E31: 11, E32: -2, E33: -18.18,
      })) {
        log.unMergeCells(cell);
        log.getCell(cell).value = value;
      }
      for (const [cell, value] of Object.entries({
        B37: 'SURVEYOR FIGURES', B41: 'Difference btw logbook and FLM',
        B42: 'Sludge Rate Production', B43: 'Sludge retained',
        B45: '', B52: '', B53: 'Sludge rate - Pumping - m3/h',
        D42: 2.5, D43: 41, E53: 22.5,
      })) {
        sludge.unMergeCells(cell);
        sludge.getCell(cell).value = value;
        sludge.getCell(cell).numFmt = 'General';
      }
      const compact = runExtraction(workbook, active.spec).data;
      expect(compact).toMatchObject({
        flowmeter_logbook_total: 13, flowmeter_total: 11,
        flowmeter_difference: -2, flowmeter_accuracy: -18.18,
        sludge_pumping_rate: 22.5, sludge_rate_surveyor: 2.5, retained_after_discharge: 41,
      });
      expect(compact).not.toHaveProperty('flowmeter_surveyor_total');
      expect(compact).not.toHaveProperty('consumption_flowmeter_difference');
      const restored = recoverReportSourceData(workbook, active.spec, null, {
        ...result.data, sludge_pumping_rate: null, captain: 'Saved',
      });
      const effective = resolveReportData(active.spec, null, restored, { flowmeter_total: 0 });
      expect(effective).toMatchObject({ captain: 'Saved', sludge_pumping_rate: 22.5, flowmeter_total: 0 });
      expect(effective).not.toHaveProperty('consumption_flowmeter_percentage');
      expect(Object.fromEntries(collectFields(active.spec, null, effective)).flowmeter_total?.cell).toBe('E31');
      log.getCell('B31').value = 'Unknown';
      expect(runExtraction(workbook, active.spec).issues).toContainEqual(
        expect.objectContaining({ field: '__fingerprint__', level: 'error' }),
      );
    } finally {
      await db.close();
    }
  }, 30_000);
});
