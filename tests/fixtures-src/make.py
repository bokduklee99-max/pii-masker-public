# 가짜 시험 파일 만들기 (실제 개인정보 없음)
import openpyxl, sys
from openpyxl.comments import Comment
out = sys.argv[1]
wb = openpyxl.Workbook()
ws = wb.active; ws.title = '2학년3반'
ws.append(['학번', '이름', '연락처', '수행평가', '비고'])
ws.append([20301, '김가람', '010-1111-2222', 85, '할머니가 하시는 반찬가게를 도움'])
ws.append([20307, '이나래', '010-3333-4444', 92, '병원 치료 중이라 체육 활동 제외'])
ws.append([20312, '박다온', '010-5555-6666', 78, ''])
ws.row_dimensions[4].hidden = True
ws['B2'].comment = Comment('김가람 보호자 상담 필요', '최바다')
h = wb.create_sheet('숨긴명단'); h.sheet_state = 'hidden'
h.append(['이름', '주민등록번호']); h.append(['정하늘', '090101-3123456'])
wb.properties.creator = '최바다'; wb.properties.lastModifiedBy = '최바다'
wb.save(out + '/성적.xlsx')
open(out + '/명단.csv', 'w', encoding='utf-8').write('학번,이름,보호자 연락처\n20301,김가람,010-1111-2222\n20307,이나래,010-3333-4444\n')
html = '''<html><head><meta charset="utf-8"></head><body><h1>학생 상담 기록</h1>
<p>2학년 3반 7번 이나래 학생은 할머니가 하시는 반찬가게 일을 돕는다.</p>
<p>이나래 학생은 지난달 병원에 입원해 치료를 받았다.</p>
<p>담임 최바다 선생님 연락처 010-7777-8888, 메일 choi.bada@example.com</p>
<p>김가람 학생은 우리동네 행복시장 근처 푸른아파트에 산다.</p></body></html>'''
open(out + '/상담기록.html', 'w', encoding='utf-8').write(html)
