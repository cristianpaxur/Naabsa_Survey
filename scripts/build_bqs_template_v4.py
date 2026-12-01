"""Bind the four phase declarations in the existing BQS Word layout."""
from pathlib import Path
from zipfile import ZipFile

from lxml import etree as E

ROOT = Path(__file__).resolve().parents[1]
NS = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
DOCUMENT = 'word/document.xml'
CONTROLS = {
    'bqs_manual_barge_inspector_open': 'barge_open_declared_air',
    'bqs_manual_barge_open_difference': 'barge_open_difference_air',
    'bqs_manual_barge_inspector_close': 'barge_close_declared_air',
    'bqs_manual_barge_close_difference': 'barge_close_difference_air',
}

with ZipFile(ROOT / 'templates/bqs.v3.clean.docx') as base:
    document = E.fromstring(base.read(DOCUMENT))
    for control, field in CONTROLS.items():
        text = document.xpath(
            '//w:sdt[w:sdtPr/w:tag/@w:val=$tag]/w:sdtContent/w:r/w:t',
            namespaces=NS, tag=control,
        )
        if len(text) != 1 or text[0].text != '—':
            raise ValueError(f'Expected one blank value for {control}')
        text[0].text = '{' + field + '}'

    revised = E.tostring(document, encoding='UTF-8', xml_declaration=True, standalone=True)
    with ZipFile(ROOT / 'templates/bqs.v4.clean.docx', 'w') as output:
        for info in base.infolist():
            output.writestr(info, revised if info.filename == DOCUMENT else base.read(info))
