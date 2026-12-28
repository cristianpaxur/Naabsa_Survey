"""Build BQS v5 from the annotated client Word with native v4 tables and photo controls.

The narrative of v2-v4 was rewritten by hand and diverged from the client's
model. v5 copies every narrative paragraph from the annotated reference, run by
run: yellow and cyan runs become the listed fields, red notes (cell addresses
and instructions) are removed, and every other character is kept literally,
including dot leaders, tabs and line breaks. Bold, italic and underline follow
the reference runs. The cover, contents and narrative follow the BQS example.

Nothing here paraphrases the client. A paragraph whose highlighted runs do not
match the expected fields, or whose result still contains a cell note or an
example value, stops the build.

Usage (repository root):
  python scripts/build_bqs_template_v5.py [--source "Bunker Quantity Survey - Report (1).docx"]

Writes templates/bqs.v5.clean.docx and templates/bqs.v5.model-text.json.
"""
import argparse
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZipFile

from lxml import etree as E

from bqs_v5_layout import apply_client_layout

ROOT = Path(__file__).resolve().parents[1]
SOURCE_SHA256 = '2d847bfea159fe4ea672c57a5e60d2f0d8987c6a126287193ed0557f3d2a9a87'
DEFAULT_SOURCE = Path.home() / 'Downloads' / 'Bunker Quantity Survey - Report (1).docx'
BASE = ROOT / 'templates' / 'bqs.v4.clean.docx'
OUTPUT = ROOT / 'templates' / 'bqs.v5.clean.docx'
MODEL_TEXT = ROOT / 'templates' / 'bqs.v5.model-text.json'
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
XML_SPACE = '{http://www.w3.org/XML/1998/namespace}space'
NS = {'w': W}
DOCUMENT = 'word/document.xml'
RED = {'EE0000', 'FF0000', 'C00000', 'E00000'}
HIGHLIGHT = {'yellow', 'cyan'}
VERBOSE = False
NOTE = re.compile(r'\((?:capa|time\s*log|barge|vessel)\b|obs\.\s*:', re.I)

# CT_RPr child order (ECMA-376) for the properties touched here.
RPR_ORDER = [
    'rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike',
    'dstrike', 'outline', 'shadow', 'emboss', 'imprint', 'noProof', 'snapToGrid',
    'vanish', 'webHidden', 'color', 'spacing', 'w', 'kern', 'position', 'sz',
    'szCs', 'highlight', 'u', 'effect', 'bdr', 'shd', 'fitText', 'vertAlign',
    'rtl', 'cs', 'em', 'lang', 'eastAsianLayout', 'specVanish', 'oMath',
]

# (reference body index, reference text prefix, v4 paragraph text, fields for
# the highlighted run groups in order, literal example values to bind).
# An example value written without highlight in the reference is listed in
# `literal`; the digit check below rejects any other leftover example.
NARRATIVE = [
    (4, 'Ref:', 'Ref: {report_reference}', ['report_reference'], {}),
    (9, '', '“{cover_vessel_name}”', ['cover_vessel_name_bare'], {}),
    (10, 'Flag', 'Flag {vessel_flag} – IMO {vessel_imo}', ['vessel_flag', 'vessel_imo'], {}),
    (11, 'at', 'at {cover_port} / Brazil – {report_date}', ['cover_port', 'report_date_long'], {}),
    (84, 'The MV', 'The vessel {cover_vessel_name} called at {cover_port} to {cargo_operation} a cargo of {cargo}. Cargo route: {cargo_route}.',
     ['cover_vessel_name_bare', 'cover_port', 'cargo_operation', 'cargo', 'cargo_direction', 'cargo_preposition', 'cargo_port'], {}),
    (86, 'Complying', 'Complying with the appointment from {client}, we attended to carry out a Bunker Quantity Survey to ascertain the quantity of {fuel_grade} delivered by {barge_name}.',
     ['client_upper'], {}),
    (90, 'Flag', 'Flag: {vessel_flag}', ['vessel_flag'], {}),
    (91, 'Port registry', 'Port registry: {vessel_register_port}', ['vessel_register_port'], {}),
    (92, 'Call sign', 'Call sign: {vessel_call_sign}', ['vessel_call_sign'], {}),
    (93, 'IMO number', 'IMO number: {vessel_imo}', ['vessel_imo'], {}),
    (94, 'Type', 'Type: {vessel_type}', ['vessel_type'], {}),
    (95, 'Delivered', 'Delivered: {vessel_delivered}', ['vessel_delivered'], {}),
    (96, 'LOA', 'LOA: {vessel_loa} m', ['vessel_loa'], {}),
    (100, 'The undersigned surveyor boarded', None, ['arrival_date_long', 'arrival_start'], {}),
    (105, "The opening soundings of the vessel's", None,
     ['sounding_person', 'vessel_open_date_long', 'vessel_open_start', 'vessel_open_end'], {}),
    (107, 'Sound:', ('nth', 'Sound: (U)=Ullage / (S)=Deep Sounding', 0), [], {}),
    (110, 'Logbook', 'Logbook ({fuel_grade}): {vessel_logbook} mt', ['vessel_logbook'], {}),
    (111, 'NAABSA figures', 'NAABSA opening figures (IN AIR): {cover_vessel_open_air} mt', ['cover_vessel_open_air'], {}),
    (112, 'Difference (mt)', 'Difference (opening minus logbook): {cover_logbook_difference} mt / {cover_logbook_percent}',
     ['cover_logbook_difference'], {'+ 0.181': 'cover_logbook_percent'}),
    (116, 'Interpolated according to the vessel', None, [], {}),
    (119, 'Storage tanks', 'Storage tanks: {temperature_storage} / Service tanks: {temperature_service}', ['temperature_storage'], {}),
    (120, 'Service tanks', 'Settling tanks: {temperature_settling} / Overflow tank: {temperature_overflow}', ['temperature_service'], {}),
    (121, 'Settling tanks', ('after', 120), ['temperature_settling'], {}),
    (122, 'Overflow tank', ('after', 121), ['temperature_overflow'], {}),
    (123, 'Engine Room Temp', 'Engine room: {engine_room_temperature} °C / Sea water: {sea_water_temperature} °C',
     ['engine_room_temperature', 'sea_water_temperature'], {}),
    (126, 'Applied according', None, [], {}),
    (131, "The opening soundings of the Barge's", None,
     ['barge_open_date_long', 'barge_open_start', 'barge_open_end'], {}),
    (135, 'Barge’s inspector figures', 'Barge inspector opening figures (mt): {barge_open_declared_air}', ['barge_open_declared_air'], {}),
    (136, 'Surveyor’s figures', 'Surveyor opening figures (IN AIR): {barge_open_air} mt', ['barge_open_air'], {}),
    (137, 'Difference', 'Opening difference (mt): {barge_open_difference_air}', ['barge_open_difference_air'], {}),
    (138, 'Flowmeter readings', 'Opening flowmeter reading (m³): {barge_open_flowmeter}', ['barge_open_flowmeter'], {}),
    (139, 'Calibration date', 'Flowmeter calibration date: {barge_flowmeter_calibration}', ['barge_flowmeter_calibration'], {}),
    (140, 'Flowmeter seal', 'Flowmeter seal: {barge_flowmeter_seal}', ['barge_flowmeter_seal'], {}),
    (143, 'Interpolated according to the barge', None, [], {}),
    # The reference notes D55/D56 are swapped against the workbook labels; the
    # spec reads the seal (number) and the calibration date by label.
    (146, 'Storage tanks', 'Thermometer: {barge_thermometer}. Thermometer seal: {barge_thermometer_seal}. Thermometer calibration date: {barge_thermometer_calibration}.',
     ['barge_thermometer', 'barge_thermometer_seal', 'barge_thermometer_calibration'], {}),
    (149, 'According to the BDN', 'According to the BDN issued by suppliers.', [], {}),
    (156, "The closing sounding of the vessel's", None,
     ['vessel_close_date_long', 'vessel_close_start', 'vessel_close_end'], {}),
    (159, 'Sound:', ('nth', 'Sound: (U)=Ullage / (S)=Deep Sounding', 1), [], {}),
    (161, 'Total quantity supplied', 'Total quantity supplied as per the vessel’s tanks', [], {}),
    (163, 'Initial quantity disclosed', 'Initial quantity (IN AIR): {vessel_open_air} mt', ['vessel_open_air'], {}),
    (164, 'Final Quantity disclosed', 'Final quantity (IN AIR): {vessel_close_air} mt', ['vessel_close_air'], {}),
    (165, 'Difference', 'Quantity received: {vessel_received} mt', ['vessel_received'], {}),
    (168, "The closing sounding of the barge's", None,
     ['barge_close_date_long', 'barge_close_start', 'barge_close_end'], {}),
    (170, 'Barge’s inspector figures', 'Barge inspector closing figures (mt): {barge_close_declared_air}', ['barge_close_declared_air'], {}),
    (171, 'Surveyor’s figures', 'Surveyor closing figures (IN AIR): {barge_close_air} mt', ['barge_close_air'], {}),
    (172, 'Difference', 'Closing difference (mt): {barge_close_difference_air}', ['barge_close_difference_air'], {}),
    (173, 'Flowmeter readings', 'Closing flowmeter reading (m³): {barge_close_flowmeter}', ['barge_close_flowmeter'], {}),
    (187, 'BDN', 'BDN quantity: {bdn_quantity} mt', ['bdn_quantity'], {}),
    (188, 'Surveyor', 'Surveyor vessel tanks: {vessel_received} mt', ['vessel_received'], {}),
    (189, 'Difference', None, ['delivery_difference', 'delivery_difference_pct'], {}),
    (222, 'Bunker Quantity Survey Report issued', 'Attachment references: —', [], {}),
    (223, 'Bunker Delivery Note', ('after', 222), [], {}),
    (224, 'Barge Tank Measurement', ('after', 223), [], {}),
]

# v4 paragraphs whose text starts with these prefixes (no other source).
V4_BY_PREFIX = {
    100: 'The undersigned surveyor boarded the vessel on {arrival_date}',
    105: 'Opening soundings of the vessel’s tanks were carried out by',
    116: 'Interpolated according to the vessel’s sounding table',
    126: 'Applied according to the vessel’s records',
    131: 'Opening soundings of the barge’s tanks were recorded on',
    143: 'Interpolated according to the barge’s sounding table',
    156: 'Closing soundings of the vessel’s tanks were recorded on',
    168: 'Closing soundings of the barge’s tanks were recorded on',
    189: 'Difference (vessel minus BDN):',
}

# Paragraphs of the v4 layout that do not exist in the reference.
REMOVE_PREFIXES = ['Surveyor’s final remarks:']

# Contacts table: (cell paragraph index, [(text, bold)]). The labels and the
# command line follow the reference; names stay bound to the cover fields.
CONTACTS = {
    3: [('Undersigned Surveyor', False)],
    6: [('Vessel’s Command', False)],
    7: [('Master / Chief Engineer', True)],
    8: [('{captain} / {cover_chief_engineer}', False)],
}


def q(name):
    return f'{{{W}}}{name}'


def text_of(paragraph):
    return ''.join(paragraph.xpath('.//w:t/text()', namespaces=NS))


def same(text):
    """Compare layout text regardless of the apostrophe glyph."""
    return re.sub(r"[’'´`]", "'", text)


def flag(rpr, name):
    if rpr is None:
        return None
    node = rpr.find(f'w:{name}', NS)
    if node is None:
        return None
    value = node.get(q('val'))
    if value in ('0', 'false', 'none'):
        return None
    return value or 'true'


def run_kind(run):
    rpr = run.find('w:rPr', NS)
    if rpr is not None:
        color = rpr.find('w:color', NS)
        if color is not None and (color.get(q('val')) or '').upper() in RED:
            return 'note'
        highlight = rpr.find('w:highlight', NS)
        if highlight is not None and highlight.get(q('val')) in HIGHLIGHT:
            return highlight.get(q('val'))
    return 'text'


def run_content(run):
    parts = []
    for node in run:
        name = E.QName(node).localname
        if name == 't':
            parts.append(node.text or '')
        elif name == 'tab':
            parts.append('\t')
        elif name in ('br', 'cr'):
            parts.append('\n')
    return ''.join(parts)


def run_style(run):
    rpr = run.find('w:rPr', NS)
    return {'b': bool(flag(rpr, 'b')), 'i': bool(flag(rpr, 'i')), 'u': flag(rpr, 'u')}


def convert(paragraph, fields, literal, index):
    """Return [(text, style)] with highlighted groups bound to fields."""
    segments = []
    group = None  # (kind, [text], style)
    removed_note = False
    pending_space = False
    note_text = ''
    bound = []

    def previous():
        return segments[-1][0] if segments else ''

    def after_note(text, style):
        """Spaces typed around a removed note collapse into one separator."""
        nonlocal removed_note, pending_space, note_text
        if note_text[:1].isspace() or note_text[-1:].isspace():
            pending_space = True
        note_text = ''
        if text[:1] in '.,;:)':
            if segments:
                segments[-1] = (previous().rstrip(' '), segments[-1][1])
        elif pending_space and previous() and not previous()[-1].isspace():
            segments.append((' ', style))
        removed_note = False
        pending_space = False

    def append(text, style):
        nonlocal pending_space
        if not text:
            return
        if removed_note:
            stripped = text.lstrip(' ')
            if len(stripped) < len(text):
                pending_space = True
            if not stripped:
                return
            text = stripped
            after_note(text, style)
        segments.append((text, style))

    def token(name, style):
        if removed_note:
            after_note('{', style)
        segments.append(('{' + name + '}', style))

    def flush():
        nonlocal group
        if group is None:
            return
        _kind, parts, style = group
        raw = ''.join(parts)
        if not fields[len(bound):]:
            raise ValueError(f'Reference paragraph {index}: unexpected highlight {raw!r}')
        name = fields[len(bound)]
        bound.append((name, raw))
        lead = raw[: len(raw) - len(raw.lstrip())]
        tail = raw[len(raw.rstrip()):]
        append(lead, style)
        token(name, style)
        append(tail, style)
        group = None

    for run in paragraph.iter(q('r')):
        if any(E.QName(a).localname == 'del' for a in run.iterancestors()):
            continue
        content = run_content(run)
        if not content:
            continue
        kind = run_kind(run)
        if kind == 'note':
            flush()
            removed_note = True
            note_text += content
            continue
        if kind in HIGHLIGHT:
            if group is not None and group[0] == kind:
                group[1].append(content)
            else:
                flush()
                group = (kind, [content], run_style(run))
            continue
        flush()
        append(content, run_style(run))
    flush()
    if len(bound) != len(fields):
        raise ValueError(f'Reference paragraph {index}: bound {bound}, expected {fields}')

    for example, name in literal.items():
        hits = [i for i, (text, _s) in enumerate(segments) if example in text]
        if len(hits) != 1:
            raise ValueError(f'Reference paragraph {index}: literal {example!r} not unique')
        text, style = segments[hits[0]]
        before, after = text.split(example, 1)
        segments[hits[0]:hits[0] + 1] = [
            (before, style), ('{' + name + '}', style), (after, style),
        ]
        bound.append((name, example))

    # Paragraph-level edges: the reference pads some titles with spaces.
    while segments and not segments[0][0].strip(' '):
        segments.pop(0)
    while segments and not segments[-1][0].strip(' '):
        segments.pop()
    if segments:
        segments[0] = (segments[0][0].lstrip(' '), segments[0][1])
        segments[-1] = (segments[-1][0].rstrip(' '), segments[-1][1])
    segments = [s for s in segments if s[0]]

    result = ''.join(t for t, _s in segments)
    plain = re.sub(r'\{[a-z0-9_]+\}', '', result)
    if NOTE.search(plain):
        raise ValueError(f'Reference paragraph {index}: cell note left in {result!r}')
    if re.search(r'\d', plain):
        raise ValueError(f'Reference paragraph {index}: example value left in {result!r}')
    return segments


def insert_ordered(rpr, child):
    name = E.QName(child).localname
    rank = RPR_ORDER.index(name)
    for position, existing in enumerate(rpr):
        other = E.QName(existing).localname
        if other in RPR_ORDER and RPR_ORDER.index(other) > rank:
            rpr.insert(position, child)
            return
    rpr.append(child)


def base_rpr(paragraph):
    run = paragraph.find('.//w:r', NS)
    source = run.find('w:rPr', NS) if run is not None else None
    rpr = deepcopy(source) if source is not None else E.Element(q('rPr'))
    for name in ('b', 'bCs', 'i', 'iCs', 'u', 'highlight', 'color', 'shd'):
        for node in rpr.findall(f'w:{name}', NS):
            rpr.remove(node)
    return rpr


def write(paragraph, segments, base=None):
    rpr_base = base if base is not None else base_rpr(paragraph)
    keep = (q('pPr'), q('bookmarkStart'), q('bookmarkEnd'))
    for child in list(paragraph):
        if child.tag not in keep:
            paragraph.remove(child)
    for text, style in segments:
        run = E.SubElement(paragraph, q('r'))
        rpr = deepcopy(rpr_base)
        if style.get('b'):
            insert_ordered(rpr, E.Element(q('b')))
            insert_ordered(rpr, E.Element(q('bCs')))
        if style.get('i'):
            insert_ordered(rpr, E.Element(q('i')))
            insert_ordered(rpr, E.Element(q('iCs')))
        if style.get('u'):
            underline = E.Element(q('u'))
            underline.set(q('val'), style['u'] if style['u'] != 'true' else 'single')
            insert_ordered(rpr, underline)
        if len(rpr):
            run.append(rpr)
        for piece in re.split(r'(\t|\n)', text):
            if piece == '\t':
                E.SubElement(run, q('tab'))
            elif piece == '\n':
                E.SubElement(run, q('br'))
            elif piece:
                node = E.SubElement(run, q('t'))
                node.text = piece
                node.set(XML_SPACE, 'preserve')


def unique(body, predicate, label):
    matches = [p for p in body.iter(q('p')) if predicate(p)]
    if len(matches) != 1:
        raise ValueError(f'Expected one v4 paragraph for {label!r}, found {len(matches)}')
    return matches[0]


def build(source):
    raw = source.read_bytes()
    if hashlib.sha256(raw).hexdigest() != SOURCE_SHA256:
        raise ValueError('Unrecognized reference Word SHA-256; re-inventory required')
    with ZipFile(source) as reference:
        model = E.fromstring(reference.read(DOCUMENT))
    model_body = list(model.find('w:body', NS))

    with ZipFile(BASE) as base:
        document = E.fromstring(base.read(DOCUMENT))
        body = document.find('w:body', NS)

        placed = {}
        model_text = []
        for index, prefix, target, fields, literal in NARRATIVE:
            reference = model_body[index]
            reference_text = ''.join(reference.xpath('.//w:t/text()', namespaces=NS)).strip()
            if E.QName(reference).localname != 'p' or not reference_text.startswith(prefix):
                raise ValueError(f'Reference paragraph {index} changed: {reference_text[:60]!r}')
            segments = convert(reference, fields, literal, index)
            if isinstance(target, tuple) and target[0] == 'nth':
                matches = [p for p in body.iter(q('p')) if same(text_of(p)) == same(target[1])]
                if len(matches) != 2:
                    raise ValueError(f'Expected two v4 paragraphs for {target[1]!r}')
                paragraph = matches[target[2]]
                write(paragraph, segments)
            elif isinstance(target, tuple):
                anchor = placed[target[1]]
                paragraph = deepcopy(anchor)
                for mark in paragraph.findall('w:bookmarkStart', NS) + paragraph.findall('w:bookmarkEnd', NS):
                    paragraph.remove(mark)
                anchor.addnext(paragraph)
                write(paragraph, segments, base_rpr(anchor))
            else:
                if target is None:
                    start = V4_BY_PREFIX[index]
                    paragraph = unique(body, lambda p, s=start: same(text_of(p)).startswith(same(s)), start)
                else:
                    paragraph = unique(body, lambda p, t=target: same(text_of(p)) == same(t), target)
                write(paragraph, segments)
            placed[index] = paragraph
            model_text.append(''.join(t for t, _s in segments))
            if VERBOSE:
                print(index, repr(model_text[-1]))

        for prefix in REMOVE_PREFIXES:
            paragraph = unique(body, lambda p, s=prefix: same(text_of(p)).startswith(same(s)), prefix)
            paragraph.getparent().remove(paragraph)

        contacts = [
            t for t in body.findall('w:tbl', NS)
            if text_of(t).startswith('Client{client}{operator}Undersigned surveyor')
        ]
        if len(contacts) != 1:
            raise ValueError('Contacts table not found')
        cells = list(contacts[0].iter(q('p')))
        for position, parts in CONTACTS.items():
            write(cells[position], [(t, {'b': b}) for t, b in parts])

        # A missing barge draft has no unit. Keep number and unit together in
        # the same run so the renderer can replace both with "Not reported".
        for phase in ('open', 'close'):
            for side in ('fore', 'aft'):
                name = f'barge_{phase}_{side}'
                original = '{' + name + '} m'
                nodes = [t for t in body.iter(q('t')) if original in (t.text or '')]
                if len(nodes) != 1:
                    raise ValueError(f'Expected one barge draft with unit for {name}')
                nodes[0].text = nodes[0].text.replace(original, '{' + name + '_display}')

        leftovers = [
            text_of(p) for p in body.iter(q('p'))
            if re.search(r'Cargo route|Bunkering commenced|final remarks|Attachment references|'
                         r'The vessel \{|delivered by \{|recorded on \{', text_of(p))
        ]
        if leftovers:
            raise ValueError(f'Paraphrased v4 text left: {leftovers}')

        apply_client_layout(document, model_body, E.fromstring(base.read('word/_rels/document.xml.rels')))
        revised = E.tostring(document, encoding='UTF-8', xml_declaration=True, standalone=True)
        with ZipFile(OUTPUT, 'w') as output:
            for info in base.infolist():
                output.writestr(info, revised if info.filename == DOCUMENT else base.read(info))

    MODEL_TEXT.write_text(
        json.dumps(
            {
                'source': 'Bunker Quantity Survey - Report (1).docx',
                'source_sha256': SOURCE_SHA256,
                'note': 'Generated by scripts/build_bqs_template_v5.py. Fixed text of the '
                        'client reference with highlighted values bound to fields.',
                'paragraphs': model_text,
                'contacts': [t for parts in CONTACTS.values() for t, _b in parts],
            },
            ensure_ascii=False,
            indent=2,
        ) + '\n',
        encoding='utf-8',
        newline='\n',
    )


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE)
    parser.add_argument('--verbose', action='store_true')
    args = parser.parse_args()
    VERBOSE = args.verbose
    build(args.source)
    print(f'Wrote {OUTPUT.relative_to(ROOT)} and {MODEL_TEXT.relative_to(ROOT)}')
