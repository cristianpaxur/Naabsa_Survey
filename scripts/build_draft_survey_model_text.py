"""Extract the fixed text of the client's annotated Draft Survey Word.

The annotated Word (MV PERSEUS I) is the contract: fixed report text is never
written by the developer. This script reads every body paragraph of that Word,
in document order, and keeps the client's characters, except:

* annotation runs (cell addresses and instructions, coloured EE0000, 00B050,
  E36C0A, F79646, 00B0F0 or FFC000) are removed;
* highlighted runs (yellow = value that changes per vessel; magenta / green =
  loading / discharge wording) become the wildcard ``{*}``. Highlighted runs
  separated only by spaces or by the ``/`` of a variant pair are one wildcard,
  and an annotation next to a wildcard belongs to it;
* the entries of ``MODEL_FIXES`` and ``LAYOUT``, each listed with its reason.
  These are typos, copy-paste duplicates and unmarked data in the reference,
  and the layout already in production. They never add report wording.

Whitespace runs become one space and dot leaders become ``…``, so spacing and
leader length are not treated as wording. Contents entries keep only their
label (no number, leader or page).

The output, ``templates/draft_survey.model-text.json``, is the oracle of
``apps/worker/src/lib/draftSurveyFidelity.test.ts``: each paragraph must appear,
literally and in order, in the generated report.

Usage (repository root):
  python -I scripts/build_draft_survey_model_text.py [--source "MV PERSEUS I - Draft Survey Report.docx"]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path

from lxml import etree

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = ROOT / 'tests/fixtures/reports/draft_survey/MV-PERSEUS-I.model.docx'
OUTPUT = ROOT / 'templates/draft_survey.model-text.json'
SOURCE_SHA256 = '3afd6eb8d51192f557367bd831cf275012c67d1454584901b991cd05c396a384'
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
NS = {'w': W, 'mc': MC}
NOTE_COLOURS = {'EE0000', '00B050', 'E36C0A', 'F79646', '00B0F0', 'FFC000'}
SLOT = '{*}'
PARAGRAPHS = 299
CHECKPOINTS = {8: 'Survey Report', 39: 'Contents', 95: 'Background', 143: 'Initial', 285: 'Photographic Report'}
TOC = range(41, 67)
INTERMEDIATE = set(range(185, 234)) | set(range(50, 56)) | {64}

PARTIES = 'the highlighted parties appear only when cited (client note in the reference)'
FIGURE_PARTY = 'the party label comes from the DS sheet column B (cell note in the reference)'
# (source paragraph, literal text in the extracted paragraph, replacement, reason)
MODEL_FIXES: list[tuple[int, str, str, str]] = [
    (50, 'Initermediate', 'Intermediate', 'typo in the reference Contents; the body heading reads "Intermediate"'),
    (145, 'Terminal, shed from', 'Terminal, shed {*} from', 'Capa!C7 (shed) is annotated in the reference without an example value'),
    (145, 'command, {*}, {*} and', 'command{*} and', PARTIES),
    (178, 'Accordind', 'According', 'typo in the reference'),
    (185, '{*}', 'Intermediate', 'the heading is highlighted because the whole phase is conditional (client note)'),
    (187, 'command, {*}, {*} and', 'command{*} and', PARTIES),
    (187, 'cargo discharged being', 'cargo {*} being', 'loading/discharge wording not highlighted here; highlighted in Background'),
    (194, 'Terminal’s figures', '{*} figures', FIGURE_PARTY),
    (195, 'Buyer’s figures', '{*} figures', FIGURE_PARTY),
    (196, 'Customs’ figures', '{*} figures', FIGURE_PARTY),
    (198, 'Draft readings: Draft readings:', 'Draft readings:', 'label duplicated by copy-paste in the reference'),
    (237, 'command, {*}, {*} and', 'command{*} and', PARTIES),
    (237, 'cargo discharged being', 'cargo {*} being', 'loading/discharge wording not highlighted here; highlighted in Background'),
    (244, 'Terminal’s figures', '{*} figures', FIGURE_PARTY),
    (245, 'Canpotex’s figures', '{*} figures', FIGURE_PARTY),
    (246, 'Customs’ figures', '{*} figures', FIGURE_PARTY),
    (248, 'Draft readings: Draft readings:', 'Draft readings:', 'label duplicated by copy-paste in the reference'),
]
# Paragraphs of the reference left out of the oracle, with the reason.
OMITTED = {
    43: 'Contents entry "Draft Survey" has no section in the reference body',
}
# Layout in production since 2026-09-14 (commit 28a5b35, "fix cover and phase
# photo sections"): each phase ends with its own "Photographic Report"
# subsection instead of one section after Final. Not in the reference; the
# wording is the reference's own heading.
PHOTO_LAYOUT = 'photos sit under each phase since 2026-09-14 (commit 28a5b35); the reference has one section after Final'
LAYOUT_OMITTED = {
    62: PHOTO_LAYOUT, 63: PHOTO_LAYOUT, 64: PHOTO_LAYOUT, 65: PHOTO_LAYOUT,
    285: PHOTO_LAYOUT, 287: PHOTO_LAYOUT, 289: PHOTO_LAYOUT, 291: PHOTO_LAYOUT,
}
# (insert after source paragraph, copied from source paragraph)
LAYOUT_INSERTED = [(49, 62), (55, 62), (61, 62), (180, 285), (231, 285), (282, 285)]

# Runtime gate (apps/worker/src/lib/clientModelGate.ts). A party figure line
# exists only for a party cited in the DS sheet (client note), one per party.
PARTY_LINES = {194: 'intermediate_party_1', 195: 'intermediate_party_2', 196: 'intermediate_party_3',
               244: 'final_party_1', 245: 'final_party_2', 246: 'final_party_3'}
# Values the reference allows to be empty: the cited parties (client note);
# the heel/list side and the deflection type when the value is zero.
OPTIONAL_SLOTS = {145: [5], 187: [3], 237: [3], 166: [1], 217: [1], 267: [1], 172: [1], 223: [1], 273: [1]}
# Wording the app adds that the reference has no example for. Accepted by the
# gate and listed for the client's confirmation.
TOLERATED = [{
    'pattern': r' on [A-Z][a-z]+ \d{1,2}(?:st|nd|rd|th), \d{4} \(local time\)',
    'replacement': ' local time',
    'reason': 'survey ending after midnight: the app names the end date '
              '(formatDraftSurveyEndTimeSuffix); the reference only shows same-day times',
}]


def q(name: str) -> str:
    return f'{{{W}}}{name}'


def normalize(text: str) -> str:
    """Same rule as `normalize` in draftSurveyFidelity.test.ts."""
    text = re.sub(r'\s+', ' ', text)
    text = re.sub(r'\s*[.…]{2,}', '…', text)
    return text.strip()


def toc_label(text: str) -> str:
    """Same rule as `tocLabel` in draftSurveyFidelity.test.ts."""
    text = normalize(text)
    text = re.sub(r'^\d+(?:\.\d+)*\.?\s+', '', text)
    text = re.sub(r'\s*\d+$', '', text)
    return text.rstrip('.… ')


def own_runs(paragraph: etree._Element) -> list[etree._Element]:
    """Runs of this paragraph, without those of nested text-box paragraphs."""
    return [run for run in paragraph.iter(q('r'))
            if next(run.iterancestors(q('p'))) is paragraph]


def run_text(run: etree._Element) -> str:
    parts = []
    for node in run:
        if node.tag == q('t'):
            parts.append(node.text or '')
        elif node.tag == q('tab'):
            parts.append('\t')
        elif node.tag in (q('br'), q('cr')):
            parts.append('\n')
    return ''.join(parts)


def run_kind(run: etree._Element) -> str:
    rpr = run.find('w:rPr', NS)
    if rpr is None:
        return 'text'
    colour = rpr.find('w:color', NS)
    if colour is not None and (colour.get(q('val')) or '').upper() in NOTE_COLOURS:
        return 'note'
    highlight = rpr.find('w:highlight', NS)
    if highlight is not None and highlight.get(q('val')) not in (None, 'none'):
        return 'value'
    return 'text'


def paragraph_template(paragraph: etree._Element) -> str:
    """Client text with highlighted values as wildcards and notes removed."""
    pieces: list[list] = []  # ['text', str] | ['slot', has_value]
    for run in own_runs(paragraph):
        text = run_text(run)
        if not text:
            continue
        # A coloured or highlighted space is still the space between words.
        kind = 'text' if not text.strip() else run_kind(run)
        if kind == 'text':
            if pieces and pieces[-1][0] == 'text':
                pieces[-1][1] += text
            else:
                pieces.append(['text', text])
        else:
            pieces.append(['slot', kind == 'value'])
    merged: list[list] = []
    for piece in pieces:
        if piece[0] == 'slot':
            # A slot absorbs the preceding slot when only spaces or the "/"
            # of a variant pair separate them.
            if len(merged) >= 2 and merged[-1][0] == 'text' and merged[-2][0] == 'slot' \
                    and re.fullmatch(r'[\s/]*', merged[-1][1]):
                merged.pop()
                merged[-1][1] = merged[-1][1] or piece[1]
                continue
            if merged and merged[-1][0] == 'slot':
                merged[-1][1] = merged[-1][1] or piece[1]
                continue
        merged.append(piece)
    # Leading and trailing notes are cell addresses or instructions; a note in
    # the middle of a sentence that is not next to a value is dropped too
    # (MODEL_FIXES lists the data positions the reference left unmarked).
    out = []
    for piece in merged:
        if piece[0] == 'text':
            out.append(piece[1])
        elif piece[1]:
            out.append(SLOT)
    return normalize(''.join(out).replace(SLOT + SLOT, SLOT))


def extract(document_xml: bytes) -> list[dict]:
    root = etree.fromstring(document_xml)
    paragraphs = root.xpath('//w:body//w:p', namespaces=NS)
    if len(paragraphs) != PARAGRAPHS:
        raise RuntimeError(f'Unexpected reference layout: {len(paragraphs)} body paragraphs')
    for index, expected in CHECKPOINTS.items():
        if not normalize(''.join(run_text(r) for r in own_runs(paragraphs[index]))).startswith(expected):
            raise RuntimeError(f'Reference paragraph {index} changed')

    texts: dict[int, str] = {}
    for index, paragraph in enumerate(paragraphs):
        if paragraph.xpath('ancestor::mc:Fallback', namespaces=NS):
            continue
        if index in TOC:
            text = toc_label(''.join(run_text(r) for r in own_runs(paragraph) if run_kind(r) != 'note'))
        else:
            text = paragraph_template(paragraph)
        texts[index] = text

    used = set()
    for index, old, new, _reason in MODEL_FIXES:
        if texts[index].count(old) != 1:
            raise RuntimeError(f'Fix {index} {old!r} not found once in {texts[index]!r}')
        texts[index] = texts[index].replace(old, new)
        used.add(index)

    items = []
    inserted = dict(LAYOUT_INSERTED)
    for index in sorted(texts):
        text = texts[index]
        if index in OMITTED or index in LAYOUT_OMITTED:
            pass
        elif text.replace(SLOT, '').strip():
            items.append(item(index, text))
        if index in inserted:
            items.append(item(inserted[index], texts[inserted[index]], placed_after=index))
    return items


def item(index: int, text: str, placed_after: int | None = None) -> dict:
    result: dict = {'source': index, 'text': text}
    if index in TOC:
        result['toc'] = True
    phase_of = placed_after if placed_after is not None else index
    if phase_of in INTERMEDIATE:
        result['when'] = 'intermediate'
    if placed_after is None and index in PARTY_LINES:
        result['when'] = PARTY_LINES[index]
    if placed_after is None and index in OPTIONAL_SLOTS:
        slots = text.count(SLOT)
        if max(OPTIONAL_SLOTS[index]) >= slots:
            raise RuntimeError(f'Paragraph {index} has {slots} values; review OPTIONAL_SLOTS')
        result['optional_slots'] = OPTIONAL_SLOTS[index]
    if placed_after is not None:
        result['placed_after'] = placed_after
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE)
    args = parser.parse_args()
    data = args.source.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != SOURCE_SHA256:
        raise RuntimeError(f'Reference SHA-256 changed ({digest}); review before rebuilding')
    with zipfile.ZipFile(args.source) as package:
        items = extract(package.read('word/document.xml'))
    payload = {
        'source': 'MV PERSEUS I - Draft Survey Report.docx',
        'source_sha256': SOURCE_SHA256,
        'note': 'Generated by scripts/build_draft_survey_model_text.py. Client text; {*} marks a value.',
        'empty_slots': 'error',
        'tolerated': TOLERATED,
        'fixes': [
            {'source': index, 'from': old, 'to': new, 'reason': reason}
            for index, old, new, reason in MODEL_FIXES
        ],
        'omitted': [
            {'source': index, 'reason': reason}
            for index, reason in sorted({**OMITTED, **LAYOUT_OMITTED}.items())
        ],
        'paragraphs': items,
    }
    with OUTPUT.open('w', encoding='utf-8', newline='\n') as output:
        output.write(json.dumps(payload, ensure_ascii=False, indent=2) + '\n')
    print(f'Wrote {OUTPUT.relative_to(ROOT)}: {len(items)} paragraphs')
    return 0


if __name__ == '__main__':
    sys.exit(main())
