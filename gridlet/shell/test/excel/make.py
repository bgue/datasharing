# Makes the Excel files for excel.test.mjs. Needs openpyxl and LibreOffice: python3 make.py
import datetime as d, subprocess, os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.styles.colors import Color
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.formatting.rule import CellIsRule
from openpyxl.worksheet.datavalidation import DataValidation
os.chdir(os.path.dirname(os.path.abspath(__file__)))
w = Workbook(); s = w.active; s.title = 'Orders'
s.append(['Item', 'Price', 'Many', 'Total', 'When', 'Paid'])
for i, r in enumerate([['Tea & "milk"', 2.5, 3, d.date(2026, 12, 28), True], ['Jam <big>', 5, 2, d.datetime(2026, 1, 31, 12, 30), False], ['Café ☕', 1, 4, d.date(1900, 1, 15), True], ['  two spaces\nand a line', 0.1, 0.2, None, None]], 2):
    s.append([r[0], r[1], r[2], f'=B{i}*C{i}', r[3], r[4]])
for c in s[1]: c.font = Font(bold=True, color='FFFFFF'); c.fill = PatternFill('solid', fgColor='2F74D0'); c.alignment = Alignment(horizontal='center')
for r in range(2, 6): s.cell(r, 2).number_format = '"$"#,##0.00'; s.cell(r, 4).number_format = '#,##0.00_);[Red]\\(#,##0.00\\)'
s['A2'].border = Border(bottom=Side('medium', color='FF0000')); s['A3'].font = Font(name='Georgia', size=16, italic=True); s['A5'].alignment = Alignment(wrap_text=True, vertical='top')
s['C3'].fill = PatternFill('solid', fgColor=Color(theme=4, tint=0.8)); s['C4'].number_format = '# ?/?'
s.freeze_panes = 'A2'; s.column_dimensions['A'].width = 30; s.row_dimensions[3].height = 30
s.merge_cells('H1:I2'); s['H1'] = 'joined'
s.conditional_formatting.add('B2:B5', CellIsRule(operator='greaterThan', formula=['3'], fill=PatternFill('solid', bgColor='FFFF00')))
v = DataValidation(type='list', formula1='"a,b"'); s.add_data_validation(v); v.add('G2')
t = w.create_sheet("Bob's sums"); rows = [
  '=SUM(Orders!D2:D5)', '=SUMIF(Orders!C2:C5,">2",Orders!B2:B5)', '=IF(Orders!F2,"yes","no")', '=VLOOKUP("Jam*",Orders!A2:C5,2,FALSE)', '=IFERROR(1/0,"none")', '=TEXT(Orders!E2,"yyyy-mm-dd")',
  '=Tax*100', '=ROUND(-2.5,0)&"|"&-2^2', '=NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,31))', '=A9+1', '=1/0', '=SUMPRODUCT(Orders!B2:B5,Orders!C2:C5)', '=INDEX(Orders!A2:A5,MATCH(5,Orders!B2:B5,0))', '=COUNTA(Orders!A:A)', '=Orders!E2+1', '=10%', "=LEN('Bob''s sums'!A3)", '=Rate*2']
for i, f in enumerate(rows, 1): t.cell(i, 1, f)
t['A15'].number_format = 'd mmmm yyyy'
w.defined_names['Tax'] = DefinedName('Tax', attr_text='Orders!$C$5'); w.defined_names['Rate'] = DefinedName('Rate', attr_text='0.25')
h = w.create_sheet('Quiet'); h.sheet_state = 'hidden'; h['A1'] = 'psst'
w.save('plain.xlsx') # no answers in it, as openpyxl writes formulas only
subprocess.run(['soffice', '--headless', '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', 'out', 'plain.xlsx'], check=True, capture_output=True)
os.replace('out/plain.xlsx', 'office.xlsx'); os.rmdir('out')
