"""Apply the December BQS changes to the approved Naabsa Word template."""
from pathlib import Path
from zipfile import ZipFile

from lxml import etree as E

ROOT = Path(__file__).resolve().parents[1]
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
NS = {'w': W}
DOCUMENT_PART = 'word/document.xml'

# The Word reference's cell notes are represented in bqs.v3.json. Retain the
# previously approved Naabsa package, including bookmarks, photos and fonts.
REPLACEMENTS = {
    'The vessel {cover_vessel_name} called {cover_port}. Cargo: {cargo}. '
    'Discharging port: {discharging_port}. Operation: —':
        'The vessel {cover_vessel_name} called at {cover_port} to {cargo_operation} '
        'a cargo of {cargo}. Cargo route: {cargo_route}.',
    'The undersigned surveyor boarded the vessel on {arrival_date} at {arrival_start} '
    'local time. The initial meeting was recorded from {meeting_start} to {meeting_end}.':
        'The undersigned surveyor boarded the vessel on {arrival_date} at {arrival_start} '
        'local time. The initial meeting was recorded from {meeting_start} to {meeting_end}. '
        'Bunkering commenced on {bunkering_date} at {bunkering_start} and was completed '
        'on {bunkering_completed_date} at {bunkering_completed_start} local time.',
    'NAABSA opening figures (IN AIR): {vessel_open_air} mt':
        'NAABSA opening figures (IN AIR): {cover_vessel_open_air} mt',
    'Difference (logbook minus opening): {cover_logbook_difference} mt':
        'Difference (opening minus logbook): {cover_logbook_difference} mt / {cover_logbook_percent}',
    'FO storage tanks: {temperature_fo_storage}':
        'Storage tanks: {temperature_storage} / Service tanks: {temperature_service}',
    'DO storage tanks: {temperature_do_storage}': None,
    'FO service and settling tanks: {temperature_fo_service_settling}':
        'Settling tanks: {temperature_settling} / Overflow tank: {temperature_overflow}',
    'DO service and settling tanks: {temperature_do_service_settling}': None,
    'Opening flowmeter reading: {barge_open_flowmeter}':
        'Opening flowmeter reading (m³): {barge_open_flowmeter}',
    'Closing flowmeter reading: {barge_close_flowmeter}':
        'Closing flowmeter reading (m³): {barge_close_flowmeter}',
    'Thermometer: {barge_thermometer}. Thermometer number: —':
        'Thermometer: {barge_thermometer}. Thermometer seal: {barge_thermometer_seal}. '
        'Thermometer calibration date: {barge_thermometer_calibration}.',
}

with ZipFile(ROOT / 'templates/bqs.v2.clean.docx') as base:
    document = E.fromstring(base.read(DOCUMENT_PART))
    body = document.find('w:body', NS)
    for before, after in REPLACEMENTS.items():
        matches = [
            paragraph for paragraph in body.findall('w:p', NS)
            if ''.join(paragraph.xpath('.//w:t/text()', namespaces=NS)) == before
        ]
        if len(matches) != 1:
            raise ValueError(f'Expected one editable paragraph for {before!r}')
        paragraph = matches[0]
        if after is None:
            body.remove(paragraph)
            continue
        for manual in paragraph.findall('w:sdt', NS):
            paragraph.remove(manual)
        tokens = paragraph.findall('w:r/w:t', NS)
        if len(tokens) != 1:
            raise ValueError(f'Unexpected text runs in {before!r}')
        tokens[0].text = after
        if before.startswith(('FO storage', 'FO service')):
            props = paragraph.find('w:pPr', NS)
            if props is None:
                props = E.Element(f'{{{W}}}pPr')
                paragraph.insert(0, props)
            if props.find('w:keepNext', NS) is None:
                keep_next = E.Element(f'{{{W}}}keepNext')
                style = props.find('w:pStyle', NS)
                if style is None:
                    props.insert(0, keep_next)
                else:
                    style.addnext(keep_next)

    revised = E.tostring(document, encoding='UTF-8', xml_declaration=True, standalone=True)
    with ZipFile(ROOT / 'templates/bqs.v3.clean.docx', 'w') as output:
        for info in base.infolist():
            data = revised if info.filename == DOCUMENT_PART else base.read(info)
            output.writestr(info, data)
