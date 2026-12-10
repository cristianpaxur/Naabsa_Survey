import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { validateSpec } from '@naabsa/core';

describe('0029 — cadastro BQS sem ativação antecipada', () => {
  it('registra spec válido, preserva legado e é idempotente sem ativar o modelo', async () => {
    const sql = await readFile(
      new URL('../migrations/0029_register_bqs.sql', import.meta.url),
      'utf8',
    );
    const fixture = JSON.parse(
      await readFile(
        new URL('../../../tests/fixtures/specs/bqs.v1.json', import.meta.url),
        'utf8',
      ),
    );
    const db = new PGlite();
    try {
      await db.exec(`
        create table report_types(id uuid primary key default gen_random_uuid(), slug text unique, name text, variants text[], active_spec_id uuid);
        create table report_specs(id uuid primary key default gen_random_uuid(), report_type_id uuid references report_types(id), version int, spec jsonb, unique(report_type_id,version));
        insert into report_types(slug,name,variants,active_spec_id) values ('bunker_surveyor','Legacy',array['loading','discharge'],'00000000-0000-0000-0000-000000000001');
      `);
      const before = (
        await db.query(
          "select * from report_types where slug='bunker_surveyor'",
        )
      ).rows;
      await db.exec(sql);
      await db.exec(sql);
      expect(
        (
          await db.query(
            "select * from report_types where slug='bunker_surveyor'",
          )
        ).rows,
      ).toEqual(before);
      const types = (
        await db.query<{ active_spec_id: string | null; variants: string[] }>(
          "select * from report_types where slug='bqs'",
        )
      ).rows;
      expect(types).toHaveLength(1);
      expect(types[0]!.active_spec_id).toBeNull();
      expect(types[0]!.variants).toEqual([]);
      const specs = (
        await db.query<{ spec: unknown }>('select spec from report_specs')
      ).rows;
      expect(specs).toHaveLength(1);
      expect(validateSpec(specs[0]!.spec).valid).toBe(true);
      expect(specs[0]!.spec).toEqual(fixture);
    } finally {
      await db.close();
    }
  }, 30_000);
});

it.each([
  { version: 3, earlier: [], migration: '0032_register_bqs_v3' },
  { version: 4, earlier: ['0032_register_bqs_v3'], migration: '0033_register_bqs_v4' },
  {
    version: 5,
    earlier: ['0032_register_bqs_v3', '0033_register_bqs_v4'],
    migration: '0034_register_bqs_v5',
  },
])('cadastra a v$version sem repinar o BQS ativo nem relatórios existentes', async ({ version, earlier, migration }) => {
  const loadMigration = (name: string) =>
    readFile(
      new URL('../migrations/' + name + '.sql', import.meta.url),
      'utf8',
    );
  const [previousMigrations, candidate, fixture] = await Promise.all([
    Promise.all(['0029_register_bqs', '0030_register_bqs_v2', ...earlier].map(loadMigration)),
    loadMigration(migration),
    readFile(
      new URL(`../../../tests/fixtures/specs/bqs.v${version}.json`, import.meta.url),
      'utf8',
    ),
  ]);
  const db = new PGlite();
  try {
    await db.exec(
      'create table report_types(id uuid primary key default gen_random_uuid(), slug text unique, name text, variants text[], active_spec_id uuid)',
    );
    await db.exec(
      'create table report_specs(id uuid primary key default gen_random_uuid(), report_type_id uuid references report_types(id), version int, spec jsonb, unique(report_type_id,version))',
    );
    await db.exec(
      'create table reports(spec_id uuid references report_specs(id))',
    );
    for (const sql of previousMigrations) await db.exec(sql);
    await db.query(
      'update report_types set active_spec_id = (select id from report_specs where version = $1)',
      [version - 1],
    );
    await db.query(
      'insert into reports(spec_id) select id from report_specs where version = $1',
      [version - 1],
    );
    const activeBefore = (
      await db.query('select active_spec_id from report_types')
    ).rows;
    const reportsBefore = (await db.query('select spec_id from reports')).rows;

    await db.exec(candidate);
    await db.exec(candidate);

    expect(
      (await db.query('select active_spec_id from report_types')).rows,
    ).toEqual(activeBefore);
    expect((await db.query('select spec_id from reports')).rows).toEqual(
      reportsBefore,
    );
    expect(
      (await db.query('select version from report_specs order by version'))
        .rows,
    ).toEqual(Array.from({ length: version }, (_, index) => ({ version: index + 1 })));
    const result = await db.query<{ spec: unknown }>(
      'select spec from report_specs where version = $1',
      [version],
    );
    expect(result.rows[0]!.spec).toEqual(JSON.parse(fixture));
    expect(validateSpec(result.rows[0]!.spec).valid).toBe(true);
  } finally {
    await db.close();
  }
}, 30_000);
