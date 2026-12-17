# 가짜 명렬표 (실제 개인정보 없음). 나이스 내려받기처럼 맨 위에 제목 줄, 그 아래 열 제목(번호·성명·성별)
import openpyxl, sys
out = sys.argv[1]
wb = openpyxl.Workbook()
ws = wb.active; ws.title = '1학년 1반'
ws.append(['2026학년도 1학년 1반 명렬표']); ws.merge_cells('A1:D1')
ws.append([])
ws.append(['번호', '성 명', '성별', '비고'])
for i, n in enumerate(['김가람', '이나래', '박다온', '남궁하늘'], 1): ws.append([i, n, '남' if i % 2 else '여', ''])
ws.append(['', '', '', '담임 최바다'])
s2 = wb.create_sheet('1학년 2반')
s2.append(['번호', '이름']); s2.append([1, '정하람']); s2.append([2, '윤소리'])
wb.save(out + '/명렬표.xlsx')
rows = '번호,성명,성별\r\n1,김가람,남\r\n2,이나래,여\r\n3,박다온,남\r\n'
open(out + '/명렬표_cp949.csv', 'w', encoding='cp949', newline='').write(rows)
