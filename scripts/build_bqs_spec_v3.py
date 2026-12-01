"""Build the immutable BQS v3 cell contract and its additive registration."""
from pathlib import Path
import json

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / 'tests/fixtures/specs'
spec = json.loads((FIXTURES / 'bqs.v2.json').read_text(encoding='utf-8'))
spec['version'] = 3
source = spec['source']
source['fingerprint'] = {'sheet': 'Capa', 'cell': 'B18', 'expect': 'VESSEL DETAILS'}
fields = source['common']['fields']

moves = {
    'cover_vessel_name': 'C19',
    'vessel_flag': 'C20',
    'vessel_register_port': 'C21',
    'vessel_call_sign': 'C22',
    'vessel_imo': 'C23',
    'vessel_type': 'C24',
    'vessel_delivered': 'C25',
    'vessel_loa': 'C26',
    'cargo': 'C28',
    'captain': 'C32',
    'cover_chief_engineer': 'C33',
    'sounding_person': 'C34',
    'vessel_logbook': 'C36',
    'cover_logbook_difference': 'C38',
    'supplier': 'C42',
    'cover_thermometer': 'C44',
    'barge_inspector': 'C47',
    'engine_room_temperature': 'C53',
    'sea_water_temperature': 'C54',
    'bunker_reference_temperature': 'C56',
    'specific_gravity': 'C57',
    'client': 'C59',
    'operator': 'C60',
    'report_date': 'C15',
    'chief_engineer': 'D99',
    'vessel_thermometer': 'C82',
    'line_condition': 'C83',
    'water_detection': 'C85',
    'vessel_close_air': 'M78',
    'vessel_close_vac': 'L78',
    'bdn_quantity': 'L83',
    'vessel_received': 'L84',
    'delivery_difference': 'L85',
    'delivery_difference_pct': 'L86',
}
for name, cell in moves.items():
    fields[name]['cell'] = cell
fields['surveyor'].update(sheet='Capa', cell='C17')
fields['cover_logbook_difference'].update(label='Abertura menos logbook (mt)', required=True)
for name in ('company_contact', 'discharging_port', 'temperature_fo_storage',
             'temperature_do_storage', 'temperature_fo_service_settling',
             'temperature_do_service_settling'):
    del fields[name]


def add(name, sheet, cell, kind, label, section, **options):
    fields[name] = {
        'sheet': sheet, 'cell': cell, 'type': kind, 'label': label,
        'section': section, **options,
    }


add('cargo_operation', 'Capa', 'C27', 'enum', 'Operação de carga', 'Capa',
    options=['load', 'discharge'])
add('cargo_port', 'Capa', 'C30', 'string', 'Porto de origem ou destino da carga', 'Capa')
add('cover_vessel_open_air', 'Capa', 'C37', 'number', 'Abertura do navio na capa (mt)',
    'Quantidades e densidades', decimals=3, required=True)
add('cover_logbook_difference_pct', 'Capa', 'C39', 'number',
    'Diferença percentual sobre o logbook (%)', 'Quantidades e densidades', decimals=3)

for name, cell, label in (
    ('temperature_storage', 'C49', 'Temperatura dos tanques de armazenamento'),
    ('temperature_service', 'C50', 'Temperatura dos tanques de serviço'),
    ('temperature_settling', 'C51', 'Temperatura dos tanques de decantação'),
    ('temperature_overflow', 'C52', 'Temperatura do tanque de transbordo'),
):
    add(name, 'Capa', cell, 'string', label, 'Capa', pattern='^(?!Incluir opções$).*$')

for phase in ('open', 'close'):
    fields[f'barge_{phase}_flowmeter'].update(type='number', decimals=1)
add('barge_thermometer_calibration', 'Barge', 'D55', 'date',
    'Data de calibração do termômetro da barcaça', 'Barcaça', format='DD/MM/YYYY')
add('barge_thermometer_seal', 'Barge', 'D56', 'string', 'Lacre do termômetro da barcaça',
    'Barcaça')


def event(name, row, label):
    for suffix, col in (('date', 'D'), ('start', 'E'), ('end', 'F')):
        fields[f'{name}_{suffix}'].update(
            cell=f'{col}{row}', row_anchor={'range': 'A16:A36', 'expect': label}
        )


for name, row, label in (
    ('arrival', 20, 'Surveyor embarked'),
    ('barge_arrival', 21, 'Bunker Barge arrived'),
    ('meeting', 22, 'Meeting between Chief Engineer and Surveyor'),
    ('vessel_open', 23, 'Initial soundings / Ullage - Vessel'),
    ('barge_open', 25, 'Initial soundings / Ullage - Barge'),
    ('bunkering', 27, 'Commenced Bunkering operation'),
    ('barge_close', 29, 'Final soundings / Ullage - Barge'),
    ('vessel_close', 30, 'Final soundings / Ullage - Vessel'),
    ('departure', 34, 'Surveyor disembarked'),
):
    event(name, row, label)
fields['survey_date']['row_anchor'] = fields['arrival_date']['row_anchor']
fields['bunkering_start']['label'] = 'Início do abastecimento'
for suffix, col, label in (
    ('date', 'D', 'Data de término do abastecimento'),
    ('start', 'E', 'Hora de término do abastecimento'),
):
    fields[f'bunkering_completed_{suffix}'] = {
        **fields[f'bunkering_{suffix}'],
        'cell': f'{col}28', 'label': label,
        'row_anchor': {'range': 'A16:A36', 'expect': 'Completed Bunkering Operation'},
    }

for table in source['tables']:
    if table['id'] == 'vessel_close':
        table['range'] = 'A53:M77'

spec['validations'] = [
    rule for rule in spec['validations'] if rule['left'] != 'cover_port'
]
spec['validations'][-1].update(
    op='==',
    message='Data de término da capa difere da data de desembarque do surveyor; confira o Time Log.',
)
spec['_meta'] = {
    'sources': ['BQS workbook and annotated Word from December 2026. No customer data.'],
    'notes': [
        'Capa B18 distinguishes the revised workbook. Earlier reports retain their frozen spec.',
        'The cover port is a city, while Vessel I9 includes the terminal and country.',
        'The closing vessel table spans rows 53–77. L84 is the received mass; M84 is the unit.',
        'Capa C29 is derived from C27 and the report uses the effective cargo operation.',
        'Capa C38 is opening AIR minus logbook. C39 is already in percentage points over logbook.',
        'The closing BDN difference still uses received mass as its denominator.',
        'Blank flowmeter readings display Out of order. Numeric zero is a reading.',
        'Barge D55 is thermometer calibration and D56 is the seal, per the workbook labels.',
        'A protest, sample record or photograph is not inferred from example content.',
    ],
}

encoded = json.dumps(spec, ensure_ascii=False, indent=2) + '\n'
(FIXTURES / 'bqs.v3.json').write_text(encoded, encoding='utf-8', newline='\n')
migration = (
    '-- Generated by scripts/build_bqs_spec_v3.py. Register v3 without changing active_spec_id.\n'
    'insert into public.report_specs(report_type_id,version,spec)\n'
    f'select id,3,$bqs_spec${encoded}$bqs_spec$::jsonb\n'
    "from public.report_types where slug='bqs'\n"
    'on conflict(report_type_id,version) do nothing;\n'
)
(ROOT / 'packages/db/migrations/0032_register_bqs_v3.sql').write_text(
    migration, encoding='utf-8', newline='\n'
)
