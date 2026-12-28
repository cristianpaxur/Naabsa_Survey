"""Geometry of the BQS v5 client reference, applied to native Word controls."""
from copy import deepcopy
import re

from bqs_naabsa_layout import NS, W, el, font, order_properties, prop, replace_prop, text


def q(name):
    return f'{{{W}}}{name}'


# Proportions of the 13 columns in the client's embedded tank table.
# Retain native, editable cells and the existing data loops and totals.
TANK_WIDTHS = (900, 680, 710, 650, 865, 540, 810, 840, 740, 860, 1065, 805, 795)


def tank_row(cells, *, header=True):
    """A sequence of (span, content[, vertical merge]) over the same grid."""
    row = el('tr')
    settings = prop(row, 'trPr')
    settings.append(el('cantSplit'))
    if header:
        settings.append(el('tblHeader'))
    column = 0
    for span, value, *merge in cells:
        cell = el('tc')
        cp = prop(cell, 'tcPr')
        cp.append(el('tcW', w=sum(TANK_WIDTHS[column:column + span]), type='dxa'))
        if span > 1:
            cp.append(el('gridSpan', val=span))
        if merge:
            cp.append(el('vMerge', val=merge[0]))
        if merge or not header or value in ('Free Water', 'Dip', 'Vol'):
            cp.append(el('shd', val='clear', fill='F2F2F2'))
        cp.append(el('vAlign', val='center'))
        p = el('p')
        pp = prop(p, 'pPr')
        if header:
            pp.append(el('keepNext'))
        pp.append(el('spacing', before=10, after=10))
        pp.append(el('jc', val='center'))
        run = el('r')
        if header and '{' not in value:
            prop(run, 'rPr').append(el('b'))
        for index, line in enumerate(value.split('\n')):
            if index:
                run.append(el('br'))
            if line:
                part = el('t')
                part.text = line
                run.append(part)
        p.append(run)
        font(p, 'Calibri', 13 if len(value) > 14 and '{' not in value else 14)
        cell.append(p)
        row.append(cell)
        column += span
    if column != len(TANK_WIDTHS):
        raise ValueError('Invalid tank row')
    return row


def apply_tank_tables(body):
    fields = [p for p in body.findall('w:p', NS) if text(p).startswith('Draft fore:')]
    if len(fields) != 4:
        raise ValueError('Expected opening and closing drafts for vessel and barge')
    for line in fields:
        table = line.getnext()
        if table.tag != q('tbl'):
            raise ValueError('Expected a native table below the draft readings')
        header, data, total = table.findall('w:tr', NS)
        total_values = [text(c) for c in total.findall('w:tc', NS)]
        values = re.findall(r'\{[^}]+\}(?: m)?', text(line))
        if len(values) != 4 or len(total_values) != 13 or any(
            v for i, v in enumerate(total_values) if i not in (0, 7, 10, 11, 12)
        ):
            raise ValueError('Unexpected draft or total field')
        fore, aft, listing, trim = values
        table.remove(header)
        table.remove(total)
        body.remove(line)
        setup = prop(table, 'tblPr')
        replace_prop(setup, 'tblW', el('tblW', w=sum(TANK_WIDTHS), type='dxa'))
        margin = prop(setup, 'tblCellMar')
        for side in ['left', 'right']:
            replace_prop(margin, side, el(side, w=12, type='dxa'))
        grid = table.findall('w:tblGrid/w:gridCol', NS)
        for width, col, cell in zip(TANK_WIDTHS, grid, data.findall('w:tc', NS), strict=True):
            col.set('{' + W + '}w', str(width))
            replace_prop(prop(cell, 'tcPr'), 'tcW', el('tcW', w=width, type='dxa'))
        table.insert(table.index(data), tank_row([
            (1, 'Draft Fore:'), (2, fore), (1, 'Draft Aft:'), (2, aft),
            (1, 'List:'), (1, listing), (2, 'Trim Correction Applied:'), (1, trim), (2, 'METRIC TONS'),
        ]))
        labels = ['Tank nº', 'Grade', 'Sounding/\nUllage (m)', 'Deg\n°C', 'Total Vol\nObserved (m³)',
                  'Gross Obs\nVol (m3)', 'VCF TAB\n54B', 'Density (S.G.) at\n15° C', 'Gross Std Vol @15°\nC',
                  'IN VAC', 'IN AIR']
        top = [(1, label, 'restart') for label in labels]
        top.insert(5, (2, 'Free Water'))
        bottom = [(1, '', 'continue')] * len(labels)
        bottom[5:5] = [(1, 'Dip'), (1, 'Vol')]
        table.insert(table.index(data), tank_row(top))
        table.insert(table.index(data), tank_row(bottom))
        table.append(tank_row([
            (5, total_values[0]), (2, ''), (1, total_values[7]), (2, ''),
            (1, total_values[10]), (1, total_values[11]), (1, total_values[12]),
        ], header=False))


def narrative_spacing(p, mark, main):
    # The client uses ~15.25 pt lines with a half-line between the two
    # background paragraphs. Word's "paragraph" style adds automatic margins
    # in some editors. Override them instead of relying on blank lines.
    before = after = 0
    if main:
        before = 0 if mark == 'bqs_s1' else 275
        after = 260 if mark in ('bqs_s1', 'bqs_s2', 'bqs_s3') else 70
    elif mark:
        before = 210 if mark.startswith('bqs_s7_') else 275
    elif text(p).strip().startswith('Complying with'):
        before = 145
    following = p.getnext()
    if following is not None and following.tag == q('tbl'):
        after = 250
    spacing = el('spacing', before=before, beforeAutospacing=0, after=after, afterAutospacing=0)
    if not main and not text(p).startswith('Sound:'):
        spacing.set(q('line'), '305')
        spacing.set(q('lineRule'), 'exact')
    replace_prop(prop(p, 'pPr'), 'spacing', spacing)


def volume_unit(p):
    """Preserve the client's superscript while retaining the text 'm3'."""
    for run in p.findall('w:r', NS):
        value = run.find('w:t', NS)
        if value is None or not (value.text or '').endswith(' - m3'):
            continue
        exponent = deepcopy(run)
        value.text = value.text[:-1]
        exponent.find('w:t', NS).text = '3'
        replace_prop(prop(exponent, 'rPr'), 'vertAlign', el('vertAlign', val='superscript'))
        run.addnext(exponent)
        return
    raise ValueError('BQS Gross volume unit changed')


def apply_client_layout(document, model_body, relationships):
    """Retain native tables, photo controls and links, using the client's geometry."""
    body = document.find('w:body', NS)
    cover = list(body)[:22]
    if text(cover[8]) != 'Bunker Quantity Survey' or text(model_body[7]) != text(cover[8]):
        raise ValueError('BQS cover changed')
    # The original page starts with the address block. Keep the existing
    # bookmark before that block without adding an empty title-sized line.
    replace_prop(prop(cover[0], 'pPr'), 'spacing', el('spacing', line=20, lineRule='exact', after=0))
    font(cover[8], 'Tahoma', 56)
    font(cover[9], 'Tahoma', 44)
    replace_prop(prop(cover[8], 'pPr'), 'spacing', el('spacing', after=300))
    replace_prop(prop(cover[12], 'pPr'), 'spacing', el('spacing', after=180))
    for i in (14, 15, 16):
        if text(cover[i]).strip() or cover[i].find('.//w:bookmarkStart', NS) is not None:
            raise ValueError('Non-empty cover spacer')
        body.remove(cover[i])
    # The empty cover remains a replaceable photo control, without an
    # instruction printed as if it were part of the client's report.
    for node in cover[13].iter(q('t')):
        if node.text == 'Vessel photograph':
            node.text = '\u00a0'
    replace_prop(prop(cover[19], 'pPr'), 'shd', model_body[17].find('w:pPr/w:shd', NS))

    # Copy only geometry. No sample people, addresses, highlights or media.
    reference = model_body[19]
    contact = cover[21]
    for tag in ('tblGrid', 'tblPr'):
        replace_prop(contact, tag, reference.find('w:' + tag, NS))
    for cell, sample in zip(contact.iter(q('tc')), reference.iter(q('tc')), strict=True):
        replace_prop(cell, 'tcPr', sample.find('w:tcPr', NS))
        for paragraph in cell.findall('w:p', NS):
            font(paragraph, 'Tahoma', 20)
    # v4 also carries the sanitized BQS header and footer with the original
    # logo and contact line. Resolve by target, not a numeric relationship ID.
    rels = {item.get('Target'): item.get('Id') for item in relationships}
    office = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
    for section in body.iter(q('sectPr')):
        margin = section.find('w:pgMar', NS)
        margin.set(q('left'), '794')
        margin.set(q('right'), '849')
        for link in section.findall('w:headerReference', NS):
            link.set(office + 'id', rels['header2.xml'])
        for link in section.findall('w:footerReference', NS):
            link.set(office + 'id', rels['footer1.xml'])

    contents, = (p for p in body.findall('w:p', NS) if text(p) == 'Contents')
    properties = prop(contents, 'pPr')
    replace_prop(properties, 'jc', el('jc', val='center'))
    replace_prop(properties, 'spacing', el('spacing', before=160, after=220))
    font(contents, 'Tahoma', 20)
    for rp in contents.findall('.//w:r/w:rPr', NS):
        replace_prop(rp, 'b', el('b'))
    for entry in body.findall('w:p', NS):
        link = entry.find('w:hyperlink', NS)
        if link is None or not link.get(q('anchor'), '').startswith('bqs_s'):
            continue
        nested = bool(re.fullmatch(r'bqs_s\d+_\d+', link.get(q('anchor'))))
        properties = prop(entry, 'pPr')
        replace_prop(properties, 'ind', el('ind', left=1050 if nested else 340))
        for stop in properties.findall('w:tabs/w:tab', NS):
            if stop.get(q('val')) == 'right':
                stop.set(q('pos'), '10190')

    # The annotated BQS uses Tahoma 11 for the narrative, 12 for section
    # headings and Calibri 10 for the outline. Don't retouch table cells.
    apply_tank_tables(body)
    in_body = False
    for p in body.findall('w:p', NS):
        mark = next((b.get(q('name')) for b in p.iter(q('bookmarkStart'))
                     if b.get(q('name'), '').startswith('bqs_s')), '')
        if mark == 'bqs_s1':
            in_body = True
        if not in_body or not text(p).strip():
            continue
        main = bool(re.fullmatch(r'bqs_s\d+', mark))
        note = text(p).startswith('Sound:')
        font(p, 'Tahoma', 24 if main else 13 if note else 22)
        if text(p).startswith(('Bunker Quantity Survey Report issued', 'Bunker Delivery Note (BDN)')):
            # Keep the list of three attachments with its heading.
            replace_prop(prop(p, 'pPr'), 'keepNext', el('keepNext'))
        if mark == 'bqs_s7':
            # The last result belongs with Final figures, not the gallery.
            previous = p.getprevious()
            if '{delivery_difference_pct}' not in text(previous):
                raise ValueError('Unexpected final result before the photographs')
            for keep in previous.findall('w:pPr/w:keepNext', NS):
                keep.getparent().remove(keep)
        if mark in ('bqs_s4_2', 'bqs_s4_6'):
            volume_unit(p)
        narrative_spacing(p, mark, main)

    # Loop-only paragraphs survive in opposite corners of the photo grid.
    # Give them zero visual weight so the two photographs align at the top.
    for control in body.findall('w:sdt', NS):
        # The last four (sampling) photographs are slightly wider.
        width = 302 if '{#photos_sampling}' in text(control) else 292
        photo_width = width * 15  # twips at 96 dpi
        for table in control.iter(q('tbl')):
            # Every photo pair clones a single row. Treating that prototype
            # as a repeating header moves the entire gallery in Collabora.
            for header in table.findall('w:tr/w:trPr/w:tblHeader', NS):
                header.getparent().remove(header)
            settings = prop(table, 'tblPr')
            replace_prop(settings, 'tblW', el('tblW', w=2 * photo_width, type='dxa'))
            margin = prop(settings, 'tblCellMar')
            for side in ('left', 'right'):
                replace_prop(margin, side, el(side, w=0, type='dxa'))
            for column in table.findall('w:tblGrid/w:gridCol', NS):
                column.set(q('w'), str(photo_width))
        for cell in control.iter(q('tc')):
            replace_prop(prop(cell, 'tcPr'), 'tcW', el('tcW', w=photo_width, type='dxa'))
            replace_prop(prop(cell, 'tcPr'), 'vAlign', el('vAlign', val='top'))
            for p in cell.findall('w:p', NS):
                spacing = el('spacing', before=0, after=0)
                if text(p) != '{%image}':
                    spacing.set(q('line'), '1')
                    spacing.set(q('lineRule'), 'exact')
                    font(p, 'Calibri', 2)
                replace_prop(prop(p, 'pPr'), 'spacing', spacing)
        for t in control.iter(q('t')):
            if t.text == '—':
                t.text = '\u00a0'
    order_properties(document)
