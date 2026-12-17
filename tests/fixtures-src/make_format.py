# 서식이 많은 가짜 성적표 (실제 개인정보 없음): 제목 줄·병합·색·테두리·열 너비·수식·숫자 형식·조건부 서식·입력 제한·틀 고정·인쇄 머리말
# 실행: python3 tests/fixtures-src/make_format.py tests/가짜데이터
import openpyxl, sys
from openpyxl.styles import Font, PatternFill, Border, Side, Alignment
from openpyxl.formatting.rule import CellIsRule
from openpyxl.worksheet.datavalidation import DataValidation
out = sys.argv[1]
wb = openpyxl.Workbook(); ws = wb.active; ws.title = '2학년3반'
ws.merge_cells('A1:F1'); ws['A1'] = '2학년 3반 수행평가 (담임 최바다)'
ws['A1'].font = Font(bold=True, sz=16, color='FF24477A'); ws['A1'].alignment = Alignment(horizontal='center')
thin = Side(style='thin'); B = Border(left=thin, right=thin, top=thin, bottom=thin)
for i, h in enumerate(['학번', '이름', '연락처', '수행평가', '비율', '비고'], 1):
    c = ws.cell(2, i, h); c.font = Font(bold=True, color='FFFFFFFF'); c.fill = PatternFill('solid', fgColor='FF24477A'); c.border = B; c.alignment = Alignment(horizontal='center')
data = [(20301, '김가람', '010-1111-2222', 85, '할머니가 하시는 반찬가게를 도움'), (20307, '이나래', '010-3333-4444', 92, '병원 치료 중이라 체육 활동 제외'), (20312, '박다온', '010-5555-6666', 78, '')]
for r, (a, b, c, d, e) in enumerate(data, 3):
    for col, v in enumerate([a, b, c, d, f'=D{r}/100', e], 1):
        x = ws.cell(r, col, v if v != '' else None); x.border = B
    ws.cell(r, 5).number_format = '0.0%'; ws.cell(r, 4).alignment = Alignment(horizontal='right')
ws['C6'] = '평균'; ws['D6'] = '=AVERAGE(D3:D5)'; ws['D6'].number_format = '0.00'; ws['D6'].font = Font(italic=True)
for k, w in zip('ABCDEF', [9, 10, 16, 10, 8, 34]): ws.column_dimensions[k].width = w
ws.row_dimensions[1].height = 28; ws.freeze_panes = 'A3'
ws.conditional_formatting.add('D3:D5', CellIsRule(operator='greaterThan', formula=['90'], fill=PatternFill('solid', fgColor='FFFCE4D6')))
dv = DataValidation(type='whole', operator='between', formula1='0', formula2='100'); ws.add_data_validation(dv); dv.add('D3:D5')
ws.page_setup.orientation = 'landscape'; ws.oddHeader.center.text = '2학년 3반 최바다'
wb.properties.creator = '최바다'
wb.save(out + '/서식성적.xlsx')
