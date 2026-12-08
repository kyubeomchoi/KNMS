import argparse
from datetime import datetime, timezone
import json
from pathlib import Path

from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor
from PIL import Image

WORK = Path(__file__).resolve().parent
PROJECT = WORK.parents[2]
IMAGES = PROJECT / 'docs/screenshots'
TARGET = PROJECT / 'docs/manuals'
FONT = 'Noto Sans CJK KR'
FORE = '183241'
TEAL = '00796F'
MUTED = '496873'
TINT = 'E6F2F1'
RULE = 'B7D7D6'
NAVY = '102A3A'

def xml(tag, **attributes):
    node = OxmlElement(tag)
    for key, value in attributes.items():
        node.set(qn('w:' + key), str(value))
    return node

def set_font(font, size, color=FORE, bold=False, family=FONT):
    font.name = family
    font.size = Pt(size)
    font.bold = bold
    font.color.rgb = RGBColor.from_string(color)

def set_east_asian(properties, family=FONT):
    fonts = properties.find(qn('w:rFonts'))
    if fonts is None:
        fonts = xml('w:rFonts')
        properties.insert(0, fonts)
    fonts.set(qn('w:eastAsia'), family)

def custom_style(doc, name, size, color=FORE, bold=False, before=0, after=0, line=1.2, family=FONT):
    style = doc.styles.add_style(name, WD_STYLE_TYPE.PARAGRAPH)
    set_font(style.font, size, color, bold, family)
    set_east_asian(style.element.get_or_add_rPr(), family)
    formatting = style.paragraph_format
    formatting.space_before = Pt(before)
    formatting.space_after = Pt(after)
    formatting.line_spacing = line
    return style

def prepare_styles(doc):
    normal = doc.styles['Normal']
    set_font(normal.font, 10)
    set_east_asian(normal.element.get_or_add_rPr())
    normal.paragraph_format.space_after = Pt(6)
    normal.paragraph_format.line_spacing = 1.23
    for name, size, color, before, after in [
        ('Title', 35, NAVY, 0, 10),
        ('Heading 1', 23, NAVY, 8, 15),
        ('Heading 2', 15, TEAL, 6, 8),
    ]:
        style = doc.styles[name]
        set_font(style.font, size, color, True)
        set_east_asian(style.element.get_or_add_rPr())
        pf = style.paragraph_format
        pf.space_before, pf.space_after = Pt(before), Pt(after)
        pf.keep_with_next, pf.keep_together = True, True
    for args in [
        ('Guide Eyebrow', 10, TEAL, True, 0, 16, 1.10),
        ('Guide Cover Subtitle', 13, MUTED, False, 4, 17, 1.24),
        ('Guide Cover Metadata', 9, MUTED, False, 7, 6, 1.20),
        ('Guide Folio', 8, MUTED, False, 0, 0, 1.0),
        ('Guide Topic', 10, FORE, False, 0, 5, 1.22),
        ('Guide Contents', 12, NAVY, True, 4, 7, 1.2),
        ('Guide Caption', 8.5, MUTED, False, 5, 10, 1.15),
        ('Guide Marker', 9.5, TEAL, True, 7, 5, 1.15),
        ('Guide Edition', 10, TEAL, False, 3, 19, 1.18),
        ('Guide Note', 9.3, FORE, False, 4, 4, 1.2),
    ]:
        custom_style(doc, *args)
    custom_style(doc,'Guide Code',8.3,NAVY,False,4,7,1.08,'DejaVu Sans Mono')

def cover_metadata(document, manual, operator):
    p = document.add_paragraph('IN-NetDeck  /  KNMS', 'Guide Eyebrow')
    p.paragraph_format.space_before = Pt(24)
    p = document.add_paragraph(manual['title'], 'Title')
    p.paragraph_format.keep_with_next = False
    document.add_paragraph(manual['subtitle'], 'Guide Cover Subtitle')
    document.add_paragraph('2026.12.08  |  LAB 검증판  |  주식회사 인화테크윈', 'Guide Edition')
    figure(document, '21-operations.png' if operator else '01-overview.png',
           'IN-NetDeck 운용 점검  ·  LAB 예시' if operator else 'IN-NetDeck 통합현황  ·  LAB 예시',
           max_height=Mm(115))
    document.add_paragraph('대상  ' + manual['audience'], 'Guide Cover Metadata')
    note(document, '이 문서는 IN-NetDeck의 LAB 환경과 합성 데이터 기준입니다. 현장 적용에는 승인된 연동·보안·설치 기준에 따른 별도 검증이 필요합니다.')

def header_footer(document, operator):
    section = document.sections[0]
    section.page_width, section.page_height = Mm(210), Mm(297)
    section.left_margin = section.right_margin = Mm(19)
    section.top_margin, section.bottom_margin = Mm(20), Mm(18)
    section.header_distance, section.footer_distance = Mm(8), Mm(8)
    section.different_first_page_header_footer = True
    h = section.header.paragraphs[0]
    h.style = document.styles['Guide Folio']
    h.add_run('IN-NetDeck   /   ' + ('운용자 지침서' if operator else '사용자 지침서'))
    h._p.get_or_add_pPr().append(border('bottom'))
    f = section.footer.paragraphs[0]
    f.style = document.styles['Guide Folio']
    f._p.get_or_add_pPr().append(border('top'))
    f.paragraph_format.tab_stops.add_tab_stop(Mm(172), WD_TAB_ALIGNMENT.RIGHT)
    f.add_run('주식회사 인화테크윈   ·   LAB 검증판\t')
    f._p.append(xml('w:fldSimple',instr='PAGE'))

def border(side):
    node=xml('w:pBdr')
    node.append(xml('w:'+side,val='single',sz=5,space=7,color=RULE))
    return node

def figure(document, name, caption, max_height=Mm(112)):
    path = IMAGES / name
    if path.name != name or not path.is_file():
        raise ValueError(f'Unknown figure {name}')
    with Image.open(path) as image:
        width, height = image.size
    width_on_page = min(Mm(172), int(max_height * width/height))
    p = document.add_paragraph()
    p.alignment=WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.keep_with_next = True
    image_shape = p.add_run().add_picture(str(path),width=width_on_page)
    image_shape._inline.docPr.set('descr',caption)
    p = document.add_paragraph(caption,'Guide Caption')
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER

def note(document, message):
    t = document.add_table(rows=1, cols=1)
    t.autofit = True
    cell = t.cell(0,0)
    cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
    p = cell.paragraphs[0]
    p.style = document.styles['Guide Note']
    p.add_run(message)
    cell._tc.get_or_add_tcPr().append(xml('w:shd',fill=TINT))
    t.rows[0]._tr.get_or_add_trPr().append(xml('w:cantSplit'))

def bookmark(par, index):
    start=xml('w:bookmarkStart', id=index, name=f'chapter_{index:02}')
    end=xml('w:bookmarkEnd',id=index)
    par._p.insert(1,start)
    par._p.append(end)

def chapter_link(document, index, title):
    p = document.add_paragraph(style='Guide Contents')
    link=xml('w:hyperlink',anchor=f'chapter_{index:02}',history=1)
    run=xml('w:r')
    props=xml('w:rPr')
    props.append(xml('w:color',val=NAVY))
    run.append(props)
    text=xml('w:t')
    text.text=f'{index:02}    {title}'
    run.append(text)
    link.append(run)
    p._p.append(link)
    return p

def action_list(document, items, numbered=False):
    for i,item in enumerate(items,1):
        p=document.add_paragraph(style='Guide Topic')
        p.paragraph_format.left_indent=Mm(7)
        p.paragraph_format.first_line_indent=Mm(-7)
        prefix=p.add_run(f'{i}.  ' if numbered else '•  ')
        set_font(prefix.font,10,TEAL,True)
        p.add_run(item)

def section_content(document, section, seq, start_new, operator):
    h=document.add_heading(section['title'],level=2)
    if start_new:
        h.paragraph_format.page_break_before = True
    if section.get('image'):
        h.paragraph_format.keep_with_next=True
    if section.get('intro'):
        document.add_paragraph(section['intro'])
    if section.get('image'):
        figure(document,section['image'],
            f'화면 {seq:02d}   {section.get("caption",section["title"])}  ·  LAB 예시',
            max_height=Mm(92 if operator else 108))
    if section.get('steps'):
        document.add_paragraph('절차', 'Guide Marker')
        action_list(document,section['steps'],numbered=True)
    if section.get('code'):
        p=document.add_paragraph(section['code'],'Guide Code')
        p._p.get_or_add_pPr().append(xml('w:shd',fill=TINT))
    if section.get('checks'):
        document.add_paragraph('확인', 'Guide Marker')
        action_list(document,section['checks'])
    if section.get('note'):
        note(document,section['note'])

def build(manual, operator):
    doc=Document()
    doc.core_properties.title=manual['title']
    doc.core_properties.subject='IN-NetDeck  |  KNMS'
    doc.core_properties.keywords='IN-NetDeck, KNMS, LAB'
    doc.core_properties.author='주식회사 인화테크윈'
    doc.core_properties.created=doc.core_properties.modified=datetime(2026,12,8,0,0,tzinfo=timezone.utc)
    prepare_styles(doc)
    header_footer(doc,operator)
    cover_metadata(doc,manual,operator)
    doc.add_heading('목차',level=1).paragraph_format.page_break_before = True
    doc.add_paragraph('장을 선택하면 해당 위치로 이동합니다.', 'Guide Cover Metadata')
    for index, chapter in enumerate(manual['chapters'],1):
        chapter_link(doc,index,chapter['title'])
        doc.add_paragraph('  /  '.join(section['title'] for section in chapter['sections']), 'Guide Cover Metadata')
    doc.add_paragraph('문서 근거', 'Guide Marker')
    doc.add_paragraph('제공된 NMS 개통 운용자지침서의 자원·요청·현황 관리와 상태 확인, 장애조치, 예방정비 절차를 참고했습니다. 화면과 실행 명령은 IN-NetDeck LAB의 실제 동작을 기준으로 작성했습니다.')
    seq=0
    for index, chapter in enumerate(manual['chapters'],1):
        h=doc.add_heading(f'{index:02}  {chapter["title"]}',level=1)
        h.paragraph_format.page_break_before=True
        bookmark(h,index)
        for position,section in enumerate(chapter['sections']):
            seq+=bool(section.get('image'))
            start_new = bool(position and (operator or section.get('image')))
            section_content(doc,section,seq,start_new,operator)
    base='IN-NetDeck-Operator-Guide' if operator else 'IN-NetDeck-User-Guide'
    destination=TARGET / f'{base}.docx'
    doc.save(destination)
    print(destination.name, len(manual['chapters']), seq, destination.stat().st_size)

if __name__=='__main__':
    arg=argparse.ArgumentParser()
    arg.add_argument('manual',choices=['user','operator','both'],default='both',nargs='?')
    item=arg.parse_args().manual
    for manual in (['user','operator'] if item=='both' else [item]):
        build(json.loads((WORK/f'{manual}.json').read_text()),operator=manual=='operator')
