import openpyxl, datetime, re, copy
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import PatternFill, Font, Alignment, Border, Side
from openpyxl.utils import get_column_letter

wb = openpyxl.load_workbook('/tmp/xl/in.xlsx')
MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']
DIAS = ['Lunes','Martes','Miércoles','Jueves','Viernes','Sábado','Domingo']

# ---------- 1) Diciembre 2027 (copia de Diciembre 2026, mismas filas) ----------
src = wb['Diciembre 2026']
dic27 = wb.copy_worksheet(src); dic27.title = 'Diciembre 2027'
dic27['A1'] = src['A1'].value.replace('2026', '2027')
d = datetime.date(2027, 12, 1); semanas = []
for i in range(31):
    day = d + datetime.timedelta(days=i)
    ini = day - datetime.timedelta(days=day.weekday()); fin = ini + datetime.timedelta(days=6)
    ini = max(ini, datetime.date(2027,12,1)); fin = min(fin, datetime.date(2027,12,31))
    lab = f"{ini:%d/%m}–{fin:%d/%m}"
    if lab not in semanas: semanas.append(lab)
    r = 6 + i
    dic27[f'A{r}'] = lab; dic27[f'B{r}'] = DIAS[day.weekday()]; dic27[f'C{r}'] = datetime.datetime(day.year, day.month, day.day)
assert len(semanas) == 5, semanas
for j, lab in enumerate(semanas): dic27[f'A{41+j}'] = lab
dic27.sheet_view.tabSelected = False

# ---------- 2) Hoja Pedidos (la llena el bot) ----------
ped = wb.create_sheet('Pedidos', 2)
COLS = [('Fecha',12),('Hora',8),('Pedido',9),('Cliente',22),('Celular',13),('Canal',17),('Promo',8),('Unid.',7),
        ('Total S/',10),('Adelanto S/',11),('Saldo / cobrar S/',15),('Dirección',30),('Distrito / Prov.',18),
        ('Agencia Shalom (solo Shalom)',22),('Estado',13),('Clave recojo',11),('Titular Yape',20),('DNI',11),('Ubicación Maps',28),('Costo envío S/',12),('Desc. cliente S/',12),('Observaciones',30)]
morado = PatternFill('solid', fgColor='6B21A8'); blanco = Font(bold=True, color='FFFFFF')
ped['A1'] = 'ZÖE-PET – PEDIDOS (los llena el bot de WhatsApp cuando el cliente paga su adelanto)'
ped['A1'].font = Font(bold=True, size=14, color='6B21A8')
ped['A2'] = 'SOLO LLENAS: Fecha, Pedido, Cliente, Celular, Promo (X1/X2/X3), Dirección, Distrito / Prov. (ej. San Isidro / Lima) y, si es Shalom, el flete en Costo envío. Lo demás (canal, unidades, total, adelanto, saldo, costo de envío del courier) se calcula SOLO. TODOS los pedidos van aquí. El color de la fila dice el canal (celeste = contraentrega Lima, naranja = Shalom Lima, naranja oscuro = Shalom provincia, amarillo = por definir). Costo envío = tarifa del courier (contraentrega) o flete de la guía (Shalom). Cambia el ESTADO con la lista: Confirmado → Cargado → Enviado → En agencia → Saldo pagado → Recogido (o Devuelto / Cancelado). El TABLERO de la derecha cuenta cuántos hay en cada paso. Escribe libremente en Observaciones. Los cuadros diarios de cada mes se llenan solos desde aquí.'
ped['A2'].font = Font(italic=True, color='555555'); ped.merge_cells('A2:V2'); ped['A2'].alignment = Alignment(wrap_text=True)
ped.row_dimensions[2].height = 30
thin = Side(style='thin', color='D9D2E3')
for i,(t,w) in enumerate(COLS, start=1):
    c = ped.cell(row=4, column=i, value=t); c.fill = morado; c.font = blanco
    c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
    ped.column_dimensions[get_column_letter(i)].width = w
ped.row_dimensions[4].height = 30
ped.freeze_panes = 'D5'
ped.auto_filter.ref = 'A4:V2000'
for r in range(5, 2001):
    ped[f'A{r}'].number_format = 'dd/mm/yyyy'
    for col in 'IJK': ped[f'{col}{r}'].number_format = '#,##0.00'
    ped[f'E{r}'].number_format = '@'; ped[f'P{r}'].number_format = '@'; ped[f'R{r}'].number_format = '@'
dv_estado = DataValidation(type='list', formula1='"Confirmado,Cargado,Enviado,En agencia,Saldo pagado,Recogido,Devuelto,Cancelado"', allow_blank=True)
dv_canal = DataValidation(type='list', formula1='"Por definir,Contraentrega Lima,Contraentrega Provincia,Shalom Lima,Shalom Provincia"', allow_blank=True)
dv_promo = DataValidation(type='list', formula1='"X1,X2,X3"', allow_blank=True)
for dv, rng in ((dv_estado,'O5:O2000'),(dv_canal,'F5:F2000'),(dv_promo,'G5:G2000')):
    dv.errorStyle = 'warning'; dv.showErrorMessage = True; dv.errorTitle = 'Elige de la lista'
    dv.error = 'Toca la celda y elige una opción de la lista (flechita).'
    dv.showInputMessage = True; dv.promptTitle = 'Elige de la lista'
    ped.add_data_validation(dv); dv.add(rng)
dv_promo.prompt = 'X1 = por 1 · X2 = por 2 · X3 = por 3'
dv_canal.prompt = 'Se pone solo según el distrito. Cámbialo solo si hace falta.'
dv_estado.prompt = 'Confirmado → Cargado → Enviado → En agencia → Saldo pagado → Recogido'

# ---------- 2b) Tarifas + fórmulas automáticas en Pedidos ----------
import json
TJ = json.load(open('/home/user/bot-whatsapp-zoepet/contenido/tarifas-lima.json'))
ta = wb.create_sheet('Tarifas')
ta['A1'] = 'ZÖE-PET – TARIFAS DEL COURIER POR DISTRITO (Lima y Callao)'; ta['A1'].font = Font(bold=True, size=14, color='6B21A8')
ta['A2'] = 'Hasta este monto va contraentrega a domicilio; si cuesta más, va por Shalom:'; ta['E2'] = TJ['limite_contraentrega']
ta['E2'].fill = PatternFill('solid', fgColor='FEF08A'); ta['E2'].number_format = '"S/ "0'; ta['E2'].font = Font(bold=True)
ta['A3'] = 'Puedes cambiar precios o agregar distritos abajo (celdas amarillas). El Pedidos usa esta lista para poner el canal y el costo de envío solos.'
ta['A3'].font = Font(italic=True, color='555555')
for i,(t,w) in enumerate([('Distrito',30),('Tarifa S/',11)], start=1):
    c = ta.cell(row=4, column=i, value=t); c.fill = morado; c.font = blanco
    ta.column_dimensions[get_column_letter(i)].width = w
dist = TJ['distritos'] if isinstance(TJ['distritos'], dict) else dict(TJ['distritos'])
filas_t = sorted(dist.items()) + [(a, dist[b]) for a,b in (TJ['otros_nombres'].items() if isinstance(TJ['otros_nombres'], dict) else TJ['otros_nombres']) if b in dist]
for i,(n,pr) in enumerate(filas_t):
    ta.cell(row=5+i, column=1, value=n); c = ta.cell(row=5+i, column=2, value=pr); c.fill = PatternFill('solid', fgColor='FEF9C3')
import unicodedata
sin_tilde = lambda t: ''.join(ch for ch in unicodedata.normalize('NFD', t) if unicodedata.category(ch) != 'Mn')
CJ = json.load(open('/home/user/bot-whatsapp-zoepet/contenido/cobertura-courier.json'))
ta['D3'] = 'COBERTURA DEL COURIER EN PROVINCIAS (contraentrega a domicilio). Fuente: coberturasalidriver.web.app. Lo que no está aquí va por Shalom.'
ta['D3'].font = Font(bold=True, color='1E7B4F')
for i,(t,w) in enumerate([('Clave',4),('Distrito',30),('Provincia',18),('Horas',8)], start=4):
    c = ta.cell(row=4, column=i, value=t); c.fill = PatternFill('solid', fgColor='1E7B4F'); c.font = blanco
    ta.column_dimensions[get_column_letter(i)].width = w
filas_c = []
for prov, v in CJ['provincias'].items():
    for d in v['distritos']:
        for dd, pp in {(d, prov), (sin_tilde(d), sin_tilde(prov))}:
            filas_c.append((dd, pp, v['horas']))
for i,(d,pv,hh) in enumerate(filas_c):
    r = 5 + i
    ta.cell(row=r, column=4, value=f'=E{r}&"|"&F{r}').font = Font(color='BBBBBB', size=8)
    ta.cell(row=r, column=5, value=d); ta.cell(row=r, column=6, value=pv); ta.cell(row=r, column=7, value=hh)
CV = f'Tarifas!$D$5:$G${5+len(filas_c)+50}'; CVD = f'Tarifas!$E$5:$G${5+len(filas_c)+50}'
TF = 'Tarifas!$A$5:$B$300'
for r in range(5, 2001):
    ped[f'AE{r}'] = f'=IF(M{r}="","",TRIM(LEFT(SUBSTITUTE(M{r},",","/"),FIND("/",SUBSTITUTE(M{r},",","/")&"/")-1)))'
    nn = f'SUBSTITUTE(M{r},",","/")&"//"'
    ped[f'AG{r}'] = f'=IF(M{r}="","",TRIM(MID({nn},FIND("/",{nn})+1,FIND("/",{nn},FIND("/",{nn})+1)-FIND("/",{nn})-1)))'
    ped[f'AF{r}'] = f'=IF(AE{r}="","",IFERROR(VLOOKUP(AE{r},{TF},2,FALSE),""))'
    ped[f'AH{r}'] = f'=IF(AE{r}="","",IFERROR(VLOOKUP(AE{r}&"|"&AG{r},{CV},4,FALSE),IF(AG{r}="",IFERROR(VLOOKUP(AE{r},{CVD},3,FALSE),""),"")))'
    eslima = f'OR(LOWER(AG{r})="lima",LOWER(AG{r})="callao",AND(AG{r}="",AF{r}<>""))'
    ped[f'F{r}'] = (f'=IF(M{r}="","",IF({eslima},IF(AF{r}="",IF(AH{r}<>"","Contraentrega Lima","Por definir"),IF(AF{r}<=Tarifas!$E$2,"Contraentrega Lima","Shalom Lima")),'
                    f'IF(AH{r}<>"","Contraentrega Provincia",IF(AG{r}="","Por definir","Shalom Provincia"))))')
    ped[f'H{r}'] = f'=IF(G{r}="","",IFERROR(VALUE(RIGHT(TRIM(G{r}),1)),""))'
    ped[f'I{r}'] = f'=IF(N(H{r})=0,"",IF(LEFT(F{r},6)="Shalom",INDEX(Precios!$C$4:$C$6,H{r}),INDEX(Precios!$B$4:$B$6,H{r})))'
    ped[f'J{r}'] = f'=IF(D{r}="","",Precios!$B$10)'
    ped[f'K{r}'] = f'=IF(N(I{r})=0,"",I{r}-N(J{r})-N(U{r})-IF(LEFT(F{r},6)="Shalom",N(T{r}),0))'
    ped[f'O{r}'] = f'=IF(D{r}="","","Confirmado")'
    ped[f'T{r}'] = f'=IF(F{r}="Contraentrega Lima",AF{r},"")'
    ped[f'T{r}'].number_format = '#,##0.00'; ped[f'U{r}'].number_format = '#,##0.00'
for hc in ('AE','AF','AG','AH'): ped.column_dimensions[hc].hidden = True

# Colores: la FILA según el canal (cobertura contraentrega vs Shalom); Devuelto/Cancelado pintan toda la fila;
# la celda ESTADO tiene su propio color para ver en qué paso va cada pedido.
FILA = [('$O5="Devuelto"','FCA5A5'),('$O5="Cancelado"','D1D5DB'),
        ('$F5="Contraentrega Lima"','DBEAFE'),('$F5="Contraentrega Provincia"','D1FAE5'),('$F5="Shalom Lima"','FFEDD5'),('$F5="Shalom Provincia"','FED7AA'),('$F5="Por definir"','FEF9C3')]
ESTADO_COL = {'Confirmado':'FDE68A','Cargado':'93C5FD','Enviado':'C4B5FD','En agencia':'FDBA74','Saldo pagado':'86EFAC','Recogido':'22C55E','Devuelto':'EF4444','Cancelado':'9CA3AF'}
for est, col in ESTADO_COL.items():
    ped.conditional_formatting.add('O5:O2000', FormulaRule(formula=[f'$O5="{est}"'], fill=PatternFill('solid', fgColor=col), font=Font(bold=True), stopIfTrue=True))
for f, col in FILA:
    ped.conditional_formatting.add('A5:V2000', FormulaRule(formula=[f], fill=PatternFill('solid', fgColor=col), stopIfTrue=True))
# Leyenda (fila 3)
ley = [('Contraentrega Lima','DBEAFE'),('Contraentrega Provincia','D1FAE5'),('Shalom Lima','FFEDD5'),('Shalom Provincia','FED7AA'),('Por definir cobertura','FEF9C3'),('Devuelto','FCA5A5'),('Cancelado','D1D5DB')]
ped['A3'] = 'Colores:'; ped['A3'].font = Font(bold=True)
for i,(t,col) in enumerate(ley):
    c = ped.cell(row=3, column=2+i*2, value=t); c.fill = PatternFill('solid', fgColor=col); c.font = Font(bold=True, size=9)
    ped.merge_cells(start_row=3, start_column=2+i*2, end_row=3, end_column=3+i*2)
    c.alignment = Alignment(horizontal='center')
ped.row_dimensions[3].height = 18
# Tablero: cuántos pedidos hay en cada paso, por canal
X0 = 24  # columna X
ped.cell(row=4, column=X0, value='TABLERO').fill = morado; ped.cell(row=4, column=X0).font = blanco
CAN = ['Contraentrega Lima','Contraentrega Provincia','Shalom Lima','Shalom Provincia','Por definir']
for j,cn in enumerate(CAN):
    c = ped.cell(row=4, column=X0+1+j, value=cn); c.fill = morado; c.font = blanco; c.alignment = Alignment(wrap_text=True, horizontal='center')
    ped.column_dimensions[get_column_letter(X0+1+j)].width = 13
c = ped.cell(row=4, column=X0+len(CAN)+1, value='Total'); c.fill = morado; c.font = blanco
ped.column_dimensions[get_column_letter(X0)].width = 14
for i,est in enumerate(ESTADO_COL):
    r = 5+i
    c = ped.cell(row=r, column=X0, value=est); c.fill = PatternFill('solid', fgColor=ESTADO_COL[est]); c.font = Font(bold=True)
    for j,cn in enumerate(CAN):
        ped.cell(row=r, column=X0+1+j, value=f'=COUNTIFS($F$5:$F$2000,"{cn}",$O$5:$O$2000,"{est}")')
    L1, L2 = get_column_letter(X0+1), get_column_letter(X0+len(CAN))
    ped.cell(row=r, column=X0+len(CAN)+1, value=f'=SUM({L1}{r}:{L2}{r})').font = Font(bold=True)

# ---------- 3) Cuadros diarios: se calculan desde Pedidos ----------
CANALES = {'D':('Contraentrega*','X1'),'E':('Contraentrega*','X2'),'F':('Contraentrega*','X3'),
           'H':('Shalom Lima','X1'),'I':('Shalom Lima','X2'),'J':('Shalom Lima','X3'),
           'L':('Shalom Provincia','X1'),'M':('Shalom Provincia','X2'),'N':('Shalom Provincia','X3')}
DEV = {'R':'Contraentrega*','S':'Shalom Lima','T':'Shalom Provincia'}
P = "Pedidos!$A$5:$A$2000"
mes_sheets = [ws for ws in wb.worksheets if re.match(r'^(%s) 20\d\d$' % '|'.join(MESES), ws.title)]
for ws in mes_sheets:
    ws['A2'] = 'Los cuadros se llenan SOLOS desde la pestaña "Pedidos" (fecha del adelanto, canal y promoción). Los pedidos Cancelados no cuentan; los Devueltos cuentan como salida y como devolución.'
    r = 6
    while isinstance(ws[f'C{r}'].value, datetime.datetime):
        z = lambda a,b: f'IF(SUM({a}{r}:{b}{r})=0,"",'
        for col,(canal,promo) in CANALES.items():
            ws[f'{col}{r}'] = f'=IFERROR(1/(1/COUNTIFS({P},$C{r},Pedidos!$F$5:$F$2000,"{canal}",Pedidos!$H$5:$H$2000,{promo[1]},Pedidos!$O$5:$O$2000,"<>Cancelado")),"")'
        for col,canal in DEV.items():
            ws[f'{col}{r}'] = f'=IFERROR(1/(1/SUMIFS(Pedidos!$H$5:$H$2000,{P},$C{r},Pedidos!$F$5:$F$2000,"{canal}",Pedidos!$O$5:$O$2000,"Devuelto")),"")'
        for vc, cn in (('G','Contraentrega*'),('K','Shalom Lima'),('O','Shalom Provincia')):
            ws[f'{vc}{r}'] = f'=IFERROR(1/(1/SUMIFS(Pedidos!$I$5:$I$2000,{P},$C{r},Pedidos!$F$5:$F$2000,"{cn}",Pedidos!$O$5:$O$2000,"<>Cancelado")),"")'
        ws[f'P{r}'] = f'=IF(SUM(D{r}:F{r},H{r}:J{r},L{r}:N{r})=0,"",N(D{r})+N(E{r})*2+N(F{r})*3+N(H{r})+N(I{r})*2+N(J{r})*3+N(L{r})+N(M{r})*2+N(N{r})*3)'
        ws[f'Q{r}'] = f'=IF(SUM(D{r}:F{r},H{r}:J{r},L{r}:N{r})=0,"",N(G{r})+N(K{r})+N(O{r}))'
        ws[f'U{r}'] = f'=IF(SUM(R{r}:T{r})=0,"",SUM(R{r}:T{r}))'
        r += 1
    ws.data_validations.dataValidation = []  # ya no se escriben a mano

# ---------- 3b) Resumen del día al costado (W:AD) y total del mes ----------
RES = [('W','Unid. Contraentrega','N(D{r})+N(E{r})*2+N(F{r})*3'),('X','Unid. Shalom Lima','N(H{r})+N(I{r})*2+N(J{r})*3'),
       ('Y','Unid. Shalom Prov.','N(L{r})+N(M{r})*2+N(N{r})*3'),('Z','Promo x1 (todas)','N(D{r})+N(H{r})+N(L{r})'),
       ('AA','Promo x2 (todas)','N(E{r})+N(I{r})+N(M{r})'),('AB','Promo x3 (todas)','N(F{r})+N(J{r})+N(N{r})'),
       ('AC','TOTAL PEDIDOS','N(Z{r})+N(AA{r})+N(AB{r})'),('AD','TOTAL UNIDADES','N(W{r})+N(X{r})+N(Y{r})')]
verde = PatternFill('solid', fgColor='1E7B4F')
for ws in mes_sheets:
    h = ws['D4']; sub = ws['D5']; dato = ws['G6']
    ws['W4'] = 'RESUMEN DEL DÍA (todos los canales)'
    ws['W4']._style = copy.copy(h._style); ws['W4'].fill = verde
    ws.merge_cells('W4:AD4')
    for col, t, f in RES:
        c = ws[f'{col}5']; c.value = t; c._style = copy.copy(sub._style); c.fill = verde
        c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        ws.column_dimensions[col].width = 12
    for col in ('AC','AD'): ws.column_dimensions[col].width = 14
    r = 6
    while isinstance(ws[f'C{r}'].value, datetime.datetime):
        for col, t, f in RES:
            c = ws[f'{col}{r}']; c._style = copy.copy(dato._style)
            c.value = f'=IF(SUM(D{r}:F{r},H{r}:J{r},L{r}:N{r})=0,"",' + f.format(r=r) + ')'
            if col in ('AC','AD'): c.font = Font(bold=True, color='1E7B4F')
        r += 1
    t = r  # fila TOTAL DEL MES (siempre está vacía)
    ws[f'A{t}'] = 'TOTAL DEL MES'; ws.merge_cells(f'A{t}:C{t}')
    ws[f'A{t}']._style = copy.copy(h._style)
    for ci in list(range(4, 22)) + list(range(23, 31)):
        L = get_column_letter(ci); c = ws[f'{L}{t}']
        c.value = f'=SUM({L}6:{L}{t-1})'; c._style = copy.copy(h._style)
    ws.row_dimensions[t].height = 22

# ---------- 4) Resumen general: agregar Diciembre 2027 ----------
rg = wb['Resumen general']
rg['A2'] = 'Diciembre 2026 a diciembre 2027 | Contraentrega a domicilio (Lima y provincias con courier) · Shalom Lima (distritos de más de S/ 20) · Shalom Provincia. La utilidad neta está en la pestaña Balance.'
rg.insert_rows(17)
for col in range(1, 14):
    s = rg.cell(row=16, column=col); t = rg.cell(row=17, column=col)
    t._style = copy.copy(s._style)
    if col == 1: t.value = 'Diciembre 2027'
    else: t.value = s.value.replace("'Noviembre 2027'!", "'Diciembre 2027'!").replace('46', '47') if isinstance(s.value, str) else s.value
for col in range(2, 14):
    L = get_column_letter(col); rg.cell(row=18, column=col).value = f'=SUM({L}5:{L}17)'
rg['A18'] = 'TOTAL 13 MESES'

# ---------- 5) Nombres de canal nuevos en todas las etiquetas ----------
from openpyxl.chart import BarChart, LineChart, Reference
ETQ = {'MAÑANA – LIMA':'CONTRAENTREGA (Lima y provincias)','TARDE – PROVINCIA':'SHALOM LIMA (+S/ 20)','SHALOM – ENVÍOS':'SHALOM PROVINCIA',
       'Mañana':'Contraentrega','Tarde':'Shalom Lima','Shalom':'Shalom Prov.',
       'Ventas Mañana (S/)':'Ventas Contraentrega (S/)','Unid. Mañana':'Unid. Contraentrega','Ventas Tarde (S/)':'Ventas Shalom Lima (S/)',
       'Unid. Tarde':'Unid. Shalom Lima','Ventas Shalom (S/)':'Ventas Shalom Prov. (S/)','Unid. Shalom':'Unid. Shalom Prov.',
       'Dev. Mañana':'Dev. Contraentrega','Dev. Tarde':'Dev. Shalom Lima','Dev. Shalom':'Dev. Shalom Prov.','Normal (Mañana y Tarde)':'Contraentrega Lima'}
for ws in mes_sheets + [rg, wb['Precios']]:
    for row in ws.iter_rows():
        for c in row:
            if isinstance(c.value, str) and not c.value.startswith('=') and c.value in ETQ: c.value = ETQ[c.value]

# ---------- 6) Gastos (todo en una pestaña) ----------
CATS = ['Publicidad','Personal / despacho','Contador','Almacén','Bolsas y etiquetas','Distribución / delivery','Fabricación','Otros']
ga = wb.create_sheet('Gastos')
ga['A1'] = 'ZÖE-PET – GASTOS (anota aquí cada gasto: publicidad del día, personal, contador, almacén, bolsas, etc.)'; ga['A1'].font = Font(bold=True, size=14, color='6B21A8')
ga['A2'] = 'Izquierda: gastos del día a día (variables). Derecha: gastos FIJOS de cada mes. El costo de envío de cada pedido (pestaña Envíos) y el costo de fabricación de lo vendido se calculan SOLOS (no los anotes aquí). La pestaña Balance suma todo por mes.'; ga['A2'].font = Font(italic=True, color='555555')
for i,(t,w) in enumerate([('Fecha',12),('Categoría',24),('Detalle',40),('Monto S/',12)], start=1):
    c = ga.cell(row=4, column=i, value=t); c.fill = morado; c.font = blanco; c.alignment = Alignment(horizontal='center')
    ga.column_dimensions[get_column_letter(i)].width = w
dv = DataValidation(type='list', formula1='"' + ','.join(CATS) + '"', allow_blank=True); ga.add_data_validation(dv); dv.add('B5:B3000')
for r in range(5, 3001):
    ga[f'A{r}'].number_format = 'dd/mm/yyyy'; ga[f'D{r}'].number_format = '#,##0.00'
ga.freeze_panes = 'A5'; ga.auto_filter.ref = 'A4:D3000'
ejemplos = [(datetime.datetime(2026,12,16),'Publicidad','Facebook Ads del día',50),(datetime.datetime(2026,12,16),'Bolsas y etiquetas','100 bolsas',35)]
for i,e in enumerate(ejemplos):
    for j,v in enumerate(e): ga.cell(row=5+i, column=1+j, value=v)
ga['A3'] = '← Ejemplos: bórralos y anota tus gastos reales'; ga['A3'].font = Font(italic=True, color='B91C1C')
# Gastos FIJOS: se anotan UNA vez y el Balance los suma solos cada mes
ga['G3'] = 'GASTOS FIJOS DEL MES (se anotan una sola vez; el Balance los suma solos cada mes desde la fecha "Desde")'; ga['G3'].font = Font(bold=True, color='6B21A8')
for i,(t,w) in enumerate([('Concepto fijo',28),('Categoría',22),('Monto mensual S/',14),('Desde (mes)',12),('Hasta (vacío = sigue)',14)], start=7):
    c = ga.cell(row=4, column=i, value=t); c.fill = PatternFill('solid', fgColor='1E7B4F'); c.font = blanco; c.alignment = Alignment(horizontal='center', wrap_text=True)
    ga.column_dimensions[get_column_letter(i)].width = w
ga.column_dimensions['F'].width = 3
dvf = DataValidation(type='list', formula1='"' + ','.join(CATS) + '"', allow_blank=True); ga.add_data_validation(dvf); dvf.add('H5:H40')
for r in range(5, 41):
    ga[f'I{r}'].number_format = '#,##0.00'; ga[f'J{r}'].number_format = 'mm/yyyy'; ga[f'K{r}'].number_format = 'mm/yyyy'
fijos = [('Contador','Contador'),('Pago despachador','Personal / despacho'),('Alquiler almacén','Almacén')]
for i,(cpt,cat) in enumerate(fijos):
    ga.cell(row=5+i, column=7, value=cpt); ga.cell(row=5+i, column=8, value=cat); ga.cell(row=5+i, column=10, value=datetime.datetime(2026,12,1))
ga['G9'] = '← Pon el monto mensual de cada uno (y agrega más filas si hay otros fijos)'; ga['G9'].font = Font(italic=True, color='B91C1C')


# ---------- 7) Fabricación (lotes) ----------
fa = wb.create_sheet('Fabricación')
fa['A1'] = 'ZÖE-PET – FABRICACIÓN (cada lote producido)'; fa['A1'].font = Font(bold=True, size=14, color='6B21A8')
fa['A2'] = 'Costo por unidad usado en el Balance:'; fa['A2'].font = Font(bold=True)
fa['D2'] = '=IF(SUM(C6:C500)=0,E2,SUM(D6:D500)/SUM(C6:C500))'; fa['D2'].number_format = '"S/ "0.00'; fa['D2'].font = Font(bold=True, color='1E7B4F', size=12)
fa['E2'] = 3.20; fa['E2'].number_format = '0.00'; fa['F2'] = '← costo por unidad si aún no anotas lotes (con caja)'; fa['F2'].font = Font(italic=True, color='555555')
for i,(t,w) in enumerate([('Fecha',12),('Lote / detalle',30),('Unidades',11),('Costo total S/',14),('Costo por unidad',14)], start=1):
    c = fa.cell(row=5, column=i, value=t); c.fill = morado; c.font = blanco; c.alignment = Alignment(horizontal='center')
    fa.column_dimensions[get_column_letter(i)].width = w
for r in range(6, 501):
    fa[f'A{r}'].number_format = 'dd/mm/yyyy'; fa[f'D{r}'].number_format = '#,##0.00'
    fa[f'E{r}'] = f'=IF(N(C{r})=0,"",D{r}/C{r})'; fa[f'E{r}'].number_format = '0.00'

# ---------- 8) Columnas extra por día en cada mes: publicidad, envíos, resultado ----------
EXT = [('AE','Publicidad del día (S/)','=IFERROR(1/(1/SUMIFS(Gastos!$D$5:$D$3000,Gastos!$A$5:$A$3000,$C{r},Gastos!$B$5:$B$3000,"Publicidad")),"")'),
       ('AF','Costo envíos del día (S/)','=IFERROR(1/(1/SUMIFS(Pedidos!$T$5:$T$2000,Pedidos!$A$5:$A$2000,$C{r},Pedidos!$O$5:$O$2000,"<>Cancelado")),"")'),
       ('AG','Venta − publicidad − envíos (S/)','=IF(AND(N(Q{r})=0,N(AE{r})=0,N(AF{r})=0),"",N(Q{r})-N(AE{r})-N(AF{r}))')]
naranja = PatternFill('solid', fgColor='B45309')
for ws in mes_sheets:
    h = ws['D4']; sub = ws['D5']; dato = ws['G6']
    ws['AE4'] = 'GASTOS DEL DÍA'; ws['AE4']._style = copy.copy(h._style); ws['AE4'].fill = naranja; ws.merge_cells('AE4:AG4')
    for col, t, f in EXT:
        c = ws[f'{col}5']; c.value = t; c._style = copy.copy(sub._style); c.fill = naranja
        c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True); ws.column_dimensions[col].width = 14
    r = 6
    while isinstance(ws[f'C{r}'].value, datetime.datetime):
        for col, t, f in EXT:
            c = ws[f'{col}{r}']; c._style = copy.copy(dato._style); c.value = f.format(r=r)
        r += 1
    for col in ('AE','AF','AG'):
        c = ws[f'{col}{r}']; c.value = f'=SUM({col}6:{col}{r-1})'; c._style = copy.copy(h._style)

# ---------- 8b) Envíos (SOLO envíos: courier contraentrega y Shalom) ----------
en = wb.create_sheet('Envíos')
en['A1'] = 'ZÖE-PET – ENVÍOS (courier contraentrega y Shalom)'; en['A1'].font = Font(bold=True, size=14, color='6B21A8')
en['A2'] = 'Se llena SOLA desde Pedidos (no escribas aquí). Costo envío = tarifa del courier o flete de la guía Shalom. A la derecha, el resumen de cada mes, que pasa directo al Balance.'
en['A2'].font = Font(italic=True, color='555555')
ECOL = [('Fecha','A',12),('Pedido','C',9),('Cliente','D',22),('Canal','F',17),('Distrito / Prov.','M',18),('Agencia Shalom','N',20),('Estado','O',13),('Costo envío S/','T',12)]
for i,(t,src,w) in enumerate(ECOL, start=1):
    c = en.cell(row=4, column=i, value=t); c.fill = morado; c.font = blanco; c.alignment = Alignment(horizontal='center', wrap_text=True)
    en.column_dimensions[get_column_letter(i)].width = w
for r in range(5, 2001):
    for i,(t,src,w) in enumerate(ECOL, start=1):
        en.cell(row=r, column=i, value=f'=IF(OR(Pedidos!$D{r}="",Pedidos!{src}{r}=""),"",Pedidos!{src}{r})')
    en[f'A{r}'].number_format = 'dd/mm/yyyy'; en[f'H{r}'].number_format = '#,##0.00'
en['I4'] = 'Plazo entrega'; en['I4'].fill = morado; en['I4'].font = blanco; en['I4'].alignment = Alignment(horizontal='center', wrap_text=True)
en.column_dimensions['I'].width = 12
for r in range(5, 2001):
    en[f'I{r}'] = (f'=IF(Pedidos!$D{r}="","",IF(Pedidos!$F{r}="Contraentrega Lima","24 h",IF(Pedidos!$F{r}="Contraentrega Provincia",IF(Pedidos!$AH{r}="","verificar",Pedidos!$AH{r}&" h"),'
                   f'IF(Pedidos!$F{r}="Shalom Lima","1-2 días",IF(Pedidos!$F{r}="Shalom Provincia","2-3 días","verificar")))))')
for f, col in FILA:
    en.conditional_formatting.add('A5:I2000', FormulaRule(formula=[f.replace('$O5','$G5').replace('$F5','$D5')], fill=PatternFill('solid', fgColor=col), stopIfTrue=True))
en.freeze_panes = 'A5'
# Resumen mensual de envíos (columnas J en adelante)
ER = ['Mes','Envíos contraentrega','Costo courier S/','Envíos Shalom Lima','Flete Shalom Lima S/','Envíos Shalom Prov.','Flete Shalom Prov. S/','Devueltos','TOTAL ENVÍOS S/','Promedio por envío S/']
for i,t in enumerate(ER, start=10):
    c = en.cell(row=4, column=i, value=t); c.fill = PatternFill('solid', fgColor='B45309'); c.font = blanco; c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
    en.column_dimensions[get_column_letter(i)].width = 12 if i > 10 else 15
en.row_dimensions[4].height = 42
PA_, PF_, PO_, PT_ = 'Pedidos!$A$5:$A$2000', 'Pedidos!$F$5:$F$2000', 'Pedidos!$O$5:$O$2000', 'Pedidos!$T$5:$T$2000'
ENV_FILA = {}
for k,(y,m) in enumerate([(2026,12)] + [(2027,mm) for mm in range(1,13)]):
    r = 5 + k; ENV_FILA[(y,m)] = r
    ny, nm = (y+1, 1) if m == 12 else (y, m+1)
    rg_ = f'{PA_},">="&DATE({y},{m},1),{PA_},"<"&DATE({ny},{nm},1),{PO_},"<>Cancelado"'
    en.cell(row=r, column=10, value=f'{MESES[m-1]} {y}').font = Font(bold=True)
    for j,cn in enumerate(['Contraentrega*','Shalom Lima','Shalom Provincia']):
        en.cell(row=r, column=11+2*j, value=f'=COUNTIFS({rg_},{PF_},"{cn}")')
        en.cell(row=r, column=12+2*j, value=f'=SUMIFS({PT_},{rg_},{PF_},"{cn}")').number_format = '#,##0.00'
    en.cell(row=r, column=17, value=f'=COUNTIFS({PA_},">="&DATE({y},{m},1),{PA_},"<"&DATE({ny},{nm},1),{PO_},"Devuelto")')
    c = en.cell(row=r, column=18, value=f'=SUMIFS({PT_},{rg_})'); c.number_format = '#,##0.00'; c.font = Font(bold=True)
    en.cell(row=r, column=19, value=f'=IF(K{r}+M{r}+O{r}=0,"",R{r}/(K{r}+M{r}+O{r}))').number_format = '#,##0.00'
r = 18
en.cell(row=r, column=10, value='TOTAL').font = Font(bold=True)
for ci in range(11, 19):
    c = en.cell(row=r, column=ci, value=f'=SUM({get_column_letter(ci)}5:{get_column_letter(ci)}17)'); c.font = Font(bold=True); c.fill = PatternFill('solid', fgColor='FFEDD5')
    if ci in (12,14,16,18): c.number_format = '#,##0.00'

# Precios: los de la web (contraentrega) y la seña
pr = wb['Precios']
for rr, v in ((4,100),(5,120),(6,150)): pr[f'B{rr}'] = v
pr['A10'] = 'Adelanto (seña) S/'; pr['A10'].font = Font(bold=True); pr['B10'] = 20
pr['B10'].fill = PatternFill('solid', fgColor='FEF08A')

# Gastos automáticos del mes (se calculan solos, a la vista en la pestaña Gastos)
ga['M3'] = 'GASTOS AUTOMÁTICOS DEL MES (se calculan solos – no escribir)'; ga['M3'].font = Font(bold=True, color='B45309')
for i,(t,w) in enumerate([('Mes',15),('Envíos courier S/',12),('Envíos Shalom S/',12),('Fabricación S/',12),('Gastos fijos S/',12),('Gastos del día S/',12),('TOTAL GASTOS S/',13)], start=13):
    c = ga.cell(row=4, column=i, value=t); c.fill = PatternFill('solid', fgColor='B45309'); c.font = blanco; c.alignment = Alignment(horizontal='center', wrap_text=True)
    ga.column_dimensions[get_column_letter(i)].width = w
ga.column_dimensions['L'].width = 3
GASTO_FILA = {}
for k,(y,m) in enumerate([(2026,12)] + [(2027,mm) for mm in range(1,13)]):
    r = 5 + k; er = ENV_FILA[(y,m)]; GASTO_FILA[(y,m)] = r
    ny, nm = (y+1, 1) if m == 12 else (y, m+1)
    d0, d1 = f'DATE({y},{m},1)', f'DATE({ny},{nm},1)'
    ga.cell(row=r, column=13, value=f'{MESES[m-1]} {y}').font = Font(bold=True)
    ga.cell(row=r, column=14, value=f"=Envíos!L{er}")
    ga.cell(row=r, column=15, value=f"=Envíos!N{er}+Envíos!P{er}")
    ga.cell(row=r, column=16, value=f'=SUMIFS(Pedidos!$H$5:$H$2000,Pedidos!$A$5:$A$2000,">="&{d0},Pedidos!$A$5:$A$2000,"<"&{d1},Pedidos!$O$5:$O$2000,"<>Cancelado",Pedidos!$O$5:$O$2000,"<>Devuelto")*Fabricación!$D$2')
    ga.cell(row=r, column=17, value=f'=SUMIFS($I$5:$I$40,$J$5:$J$40,"<="&{d0},$K$5:$K$40,"")+SUMIFS($I$5:$I$40,$J$5:$J$40,"<="&{d0},$K$5:$K$40,">="&{d0})')
    ga.cell(row=r, column=18, value=f'=SUMIFS($D$5:$D$3000,$A$5:$A$3000,">="&{d0},$A$5:$A$3000,"<"&{d1})')
    c = ga.cell(row=r, column=19, value=f'=SUM(N{r}:R{r})'); c.font = Font(bold=True)
    for ci in range(14, 20): ga.cell(row=r, column=ci).number_format = '"S/ "#,##0.00'

# ---------- 9) Balance mensual (liquidación neta) + gráfico ----------
ba = wb.create_sheet('Balance')
ba['A1'] = 'ZÖE-PET – BALANCE MENSUAL (liquidación neta)'; ba['A1'].font = Font(bold=True, size=14, color='6B21A8')
ba['A2'] = 'Se llena SOLO. Ventas (Pedidos, sin cancelados ni devueltos) − descuentos − envíos (pestaña Envíos) − fabricación (costo fijo por unidad × unidades vendidas) − gastos fijos y del día (pestaña Gastos) = UTILIDAD NETA.'
ba['A2'].font = Font(italic=True, color='555555')
COLB = ['Mes','Pedidos','Unidades','Ventas (S/)','Descuentos (S/)','Envío courier (S/)','Envío Shalom (S/)','Fabricación (S/)'] + [c + ' (S/)' for c in CATS if c != 'Fabricación'] + ['Total gastos (S/)','UTILIDAD NETA (S/)','Margen %','Utilidad por pedido (S/)']
for i,t in enumerate(COLB, start=1):
    c = ba.cell(row=4, column=i, value=t); c.fill = morado; c.font = blanco; c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
    ba.column_dimensions[get_column_letter(i)].width = 13 if i > 1 else 16
ba.row_dimensions[4].height = 42
PA, PO = 'Pedidos!$A$5:$A$2000', 'Pedidos!$O$5:$O$2000'
GA, GB, GD = 'Gastos!$A$5:$A$3000', 'Gastos!$B$5:$B$3000', 'Gastos!$D$5:$D$3000'
meses = [(2026,12)] + [(2027,m) for m in range(1,13)]
L = lambda i: get_column_letter(i)
for k,(y,m) in enumerate(meses):
    r = 5 + k
    ny, nm = (y+1, 1) if m == 12 else (y, m+1)
    rango = f'{PA},">="&DATE({y},{m},1),{PA},"<"&DATE({ny},{nm},1)'
    grango = f'{GA},">="&DATE({y},{m},1),{GA},"<"&DATE({ny},{nm},1)'
    ok_ = f'{PO},"<>Cancelado",{PO},"<>Devuelto"'
    ba.cell(row=r, column=1, value=f'{MESES[m-1]} {y}').font = Font(bold=True)
    ba.cell(row=r, column=2, value=f'=COUNTIFS({rango},{ok_})')
    ba.cell(row=r, column=3, value=f'=SUMIFS(Pedidos!$H$5:$H$2000,{rango},{ok_})')
    ba.cell(row=r, column=4, value=f'=SUMIFS(Pedidos!$I$5:$I$2000,{rango},{ok_})')
    ba.cell(row=r, column=5, value=f'=SUMIFS(Pedidos!$U$5:$U$2000,{rango},{ok_})')
    er = ENV_FILA[(y,m)]
    ba.cell(row=r, column=6, value=f"=Envíos!L{er}")
    ba.cell(row=r, column=7, value=f"=Envíos!N{er}+Envíos!P{er}")
    fijo = lambda cat: f'+SUMIFS(Gastos!$I$5:$I$40,Gastos!$H$5:$H$40,"{cat}",Gastos!$J$5:$J$40,"<="&DATE({y},{m},1),Gastos!$K$5:$K$40,"")+SUMIFS(Gastos!$I$5:$I$40,Gastos!$H$5:$H$40,"{cat}",Gastos!$J$5:$J$40,"<="&DATE({y},{m},1),Gastos!$K$5:$K$40,">="&DATE({y},{m},1))'
    ba.cell(row=r, column=8, value=f'=C{r}*Fabricación!$D$2+SUMIFS({GD},{grango},{GB},"Fabricación")' + fijo('Fabricación'))
    col = 9
    for cat in CATS:
        if cat == 'Fabricación': continue
        ba.cell(row=r, column=col, value=f'=SUMIFS({GD},{grango},{GB},"{cat}")' + fijo(cat)); col += 1
    tg, un, mg = col, col+1, col+2
    ba.cell(row=r, column=tg, value=f'=SUM({L(5)}{r}:{L(tg-1)}{r})')
    ba.cell(row=r, column=un, value=f'=D{r}-{L(tg)}{r}').font = Font(bold=True, color='1E7B4F')
    ba.cell(row=r, column=mg, value=f'=IF(D{r}=0,"",{L(un)}{r}/D{r})')
    ba.cell(row=r, column=mg+1, value=f'=IF(B{r}=0,"",{L(un)}{r}/B{r})').number_format = '#,##0.00'
    for ci in range(4, mg): ba.cell(row=r, column=ci).number_format = '"S/ "#,##0.00'
    ba.cell(row=r, column=mg).number_format = '0%'
tot = 5 + len(meses)
ba.cell(row=tot, column=1, value='TOTAL').font = Font(bold=True)
for ci in range(2, mg):
    c = ba.cell(row=tot, column=ci, value=f'=SUM({L(ci)}5:{L(ci)}{tot-1})'); c.font = Font(bold=True); c.number_format = '#,##0.00' if ci > 3 else '0'
    c.fill = PatternFill('solid', fgColor='EDE9FE')
ba.cell(row=tot, column=mg, value=f'=IF(D{tot}=0,"",{L(un)}{tot}/D{tot})').number_format = '0%'
ba.cell(row=tot, column=mg+1, value=f'=IF(B{tot}=0,"",{L(un)}{tot}/B{tot})').number_format = '#,##0.00'
ba.conditional_formatting.add(f'{L(un)}5:{L(un)}{tot}', FormulaRule(formula=[f'{L(un)}5<0'], font=Font(bold=True, color='B91C1C')))
ba.freeze_panes = 'B5'
ch = BarChart(); ch.type = 'col'; ch.title = 'Ventas, gastos y utilidad neta por mes'; ch.y_axis.title = 'S/'
ch.add_data(Reference(ba, min_col=4, min_row=4, max_row=tot-1), titles_from_data=True)
ch.add_data(Reference(ba, min_col=tg, min_row=4, max_row=tot-1), titles_from_data=True)
ch.add_data(Reference(ba, min_col=un, min_row=4, max_row=tot-1), titles_from_data=True)
ch.set_categories(Reference(ba, min_col=1, min_row=5, max_row=tot-1))
ch.height = 9; ch.width = 26
ba.add_chart(ch, f'A{tot+3}')
lc = LineChart(); lc.title = 'Utilidad neta (líquida) por mes'; lc.y_axis.title = 'S/'
lc.add_data(Reference(ba, min_col=un, min_row=4, max_row=tot-1), titles_from_data=True)
lc.set_categories(Reference(ba, min_col=1, min_row=5, max_row=tot-1)); lc.height = 9; lc.width = 26
ba.add_chart(lc, f'A{tot+23}')

# order sheets
wb._sheets = [wb['Resumen general'], wb['Balance'], wb['Pedidos'], wb['Envíos'], wb['Gastos'], wb['Fabricación'], wb['Precios']] + mes_sheets + [wb['Tarifas']]
wb.active = 1
wb.save('/tmp/xlwork/ZoePet_Control_Bot_Dic2026-Dic2027.xlsx')
print('ok', [ws.title for ws in wb.worksheets])
