"""Extract the fixed text of the client's annotated MSC Word ("MSC Report - revisado").

The annotated Word is the contract: fixed report text is never written by the
developer. In this reference the example values are plain text followed by a
red note (cell address or instruction), so a value is not marked by colour.
The value spans are the ones `scripts/build_msc_template.py` already declares
(its `build_document_xml` is imported, not copied). For every body paragraph:

* red notes are removed (the template builder's `sanitize`);
* each declared value span becomes the wildcard ``{*}``;
* every other character must equal the client's paragraph — checked here
  paragraph by paragraph against the Word, or the build stops.

The one paragraph the template turns into a single code-built sentence
("After calculations, the logbook and VRS were updated…") keeps the client's
sentence literally. Conditional paragraphs carry ``when``. Whitespace runs
become one space and dot leaders become ``…``. Contents entries keep only
their label.

Output: ``templates/msc.model-text.json``, the oracle of
``apps/worker/src/lib/mscTemplateFidelity.test.ts``.

Usage (repository root):
  python -I scripts/build_msc_model_text.py [--source "MSC Report - revisado.docx"]
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import re
import sys
import zipfile
from pathlib import Path

from lxml import etree

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'templates/msc.model-text.json'
SOURCE_SHA256 = '837c43da11ec830b2d11d26c5a2c2b533c8a7d7a05fc2e5b264a9a933fe7fcd0'
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
NS = {'w': W}
SLOT = '{*}'
TOKEN = re.compile(r'\{[a-z0-9_:]+\}')
# Paragraphs that the report builder drops when the condition is off
# (apps/worker/src/lib/buildDocxMsc.ts: optionalSections, fillGradeRows,
# templateData.records_updated_sentence).
SLUDGE_TEXT = (
    'Follow-up the sludge disposal',
    'To disclose the fuel oil consumption and to ascertain the sludge rate production',
    'and to verify the total amount of sludge disposed',
)
RECORDS_UPDATED = 'records_updated_sentence'
# Same rule as MSC_ROB_ONLY_BLANK in apps/worker/src/lib/buildDocxMsc.ts: in a
# ROB-only service these values are printed as "—" (not applicable).
ROB_ONLY_BLANK = re.compile(r'^(sludge_|retained_|consumption_chief$|consumption_surveyor$)')
# Sections the app does not fill yet: "—" there does not block the editor.
MANUAL_REGIONS = [{
    'when': 'last_attendance',
    'reason': 'the previous attendance figures have no source in the spreadsheet or the '
              'system; the table reaches the editor to be filled by hand',
}]


def load_template_builder():
    path = ROOT / 'scripts/build_msc_template.py'
    spec = importlib.util.spec_from_file_location('build_msc_template', path)
    module = importlib.util.module_from_spec(spec)
    # Sem scripts/__pycache__ no repositório.
    sys.dont_write_bytecode = True
    spec.loader.exec_module(module)
    return module


def q(name: str) -> str:
    return f'{{{W}}}{name}'


def normalize(text: str) -> str:
    """Same rule as `normalize` in apps/worker/src/lib/modelTextFidelity.ts."""
    text = re.sub(r'\s+', ' ', text)
    text = re.sub(r'\s*[.…]{2,}', '…', text)
    return text.strip()


def toc_label(text: str) -> str:
    """Same rule as `tocLabel` in apps/worker/src/lib/modelTextFidelity.ts."""
    text = normalize(text)
    text = re.sub(r'^\d+(?:\.\d+)*\.?\s+', '', text)
    text = re.sub(r'\s*\d+$', '', text)
    return text.rstrip('.… ')


def pattern(text: str) -> re.Pattern:
    """Same rule as `modelPattern` in apps/worker/src/lib/modelTextFidelity.ts."""
    parts = text.split(SLOT)
    fixed = []
    for index, part in enumerate(parts):
        if index > 0:
            part = part.lstrip()
        if index < len(parts) - 1:
            part = part.rstrip()
        fixed.append(re.escape(part))
    return re.compile('^' + r'\s*(.*?)\s*'.join(fixed) + '$')


def paragraph_text(paragraph: etree._Element) -> str:
    """Text of the paragraph's own runs (not of nested text-box paragraphs)."""
    parts = []
    for run in paragraph.iter(q('r')):
        if next(run.iterancestors(q('p'))) is not paragraph:
            continue
        for node in run:
            if node.tag == q('t'):
                parts.append(node.text or '')
            elif node.tag == q('tab'):
                parts.append('\t')
            elif node.tag in (q('br'), q('cr')):
                parts.append('\n')
    return ''.join(parts)


def bookmarks(paragraph: etree._Element) -> set[str]:
    return set(paragraph.xpath('.//w:bookmarkStart/@w:name', namespaces=NS))


def extract(source_xml: bytes) -> list[dict]:
    builder = load_template_builder()
    template_xml, sanitized_xml, _slots = builder.build_document_xml(source_xml)
    template = etree.fromstring(template_xml).xpath('//w:body//w:p', namespaces=NS)
    client = etree.fromstring(sanitized_xml).xpath('//w:body//w:p', namespaces=NS)
    if len(template) != len(client) or len(client) != 351:
        raise RuntimeError('Unexpected MSC reference layout')

    items = []
    when_block = None
    grade_row = 0
    grade_rows = template[0].getroottree().xpath(
        '//w:tbl[.//w:bookmarkStart[@w:name="msc_grade_rows"]]/w:tr', namespaces=NS)
    grade_of = {}
    for number, row in enumerate(grade_rows[1:], 1):
        for paragraph in row.xpath('.//w:p', namespaces=NS):
            grade_of[id(paragraph)] = number
    for index, (shaped, original) in enumerate(zip(template, client)):
        names = bookmarks(shaped)
        if 's3_8' in names:
            when_block = 'last_attendance'
        elif 's4' in names:
            when_block = None
        shaped_text = paragraph_text(shaped)
        client_text = normalize(paragraph_text(original))
        item: dict = {'source': index}
        if '{toc_' in shaped_text:
            item['toc'] = True
            item['text'] = toc_label(paragraph_text(original))
            if '{toc_s3_8}' in shaped_text:
                item['when'] = 'last_attendance'
        elif not TOKEN.sub('', shaped_text).strip() and all(
                token.startswith('{' + RECORDS_UPDATED) for token in TOKEN.findall(shaped_text)):
            item['text'] = client_text
            item['when'] = 'records_updated'
        else:
            text = normalize(TOKEN.sub(SLOT, shaped_text))
            while SLOT + SLOT in text:
                text = text.replace(SLOT + SLOT, SLOT)
            if not pattern(text).fullmatch(client_text):
                raise RuntimeError(f'Paragraph {index} differs from the client: {text!r} vs {client_text!r}')
            item['text'] = text
            if when_block:
                item['when'] = when_block
            elif id(shaped) in grade_of:
                item['when'] = f'grade_{grade_of[id(shaped)]}'
            elif any(fragment in client_text for fragment in SLUDGE_TEXT):
                item['when'] = 'sludge'
            names = [token.strip('{}').split(':')[0] for token in TOKEN.findall(shaped_text)]
            if item.get('when') != 'sludge' and any(ROB_ONLY_BLANK.match(name) for name in names):
                item['blank_unless'] = 'sludge'
        if item['text'].replace(SLOT, '').strip():
            items.append(item)
    return items


def main() -> int:
    builder = load_template_builder()
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--source', type=Path, default=builder.SOURCE)
    args = parser.parse_args()
    data = args.source.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != SOURCE_SHA256 or digest != builder.EXPECTED_SHA256:
        raise RuntimeError(f'Reference SHA-256 changed ({digest}); review before rebuilding')
    with zipfile.ZipFile(args.source) as package:
        items = extract(package.read('word/document.xml'))
    payload = {
        'source': 'MSC Report - revisado.docx',
        'source_sha256': SOURCE_SHA256,
        'note': 'Generated by scripts/build_msc_model_text.py. Client text; {*} marks a value.',
        'empty_slots': 'ignore',
        'manual_regions': MANUAL_REGIONS,
        'paragraphs': items,
    }
    with OUTPUT.open('w', encoding='utf-8', newline='\n') as output:
        output.write(json.dumps(payload, ensure_ascii=False, indent=2) + '\n')
    print(f'Wrote {OUTPUT.relative_to(ROOT)}: {len(items)} paragraphs')
    return 0


if __name__ == '__main__':
    sys.exit(main())
