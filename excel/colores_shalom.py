# Ajuste 2026-12-18 (pedido de la dueña/dueño): en Pedidos y Envíos, fila VERDE = con cobertura (contraentrega),
# fila ROJA = sin cobertura (Shalom). Además una pestaña aparte "Seguimiento Shalom" con los pedidos Shalom,
# su plazo y una alerta si pasaron los días y aún no figura como Recogido.
# Uso: python3 excel/colores_shalom.py archivo.xlsx [más archivos...]
import sys
import openpyxl
from openpyxl.formatting.rule import FormulaRule
from openpyxl.formatting.formatting import ConditionalFormattingList
from openpyxl.styles import PatternFill, Font, Alignment
from openpyxl.worksheet.datavalidation import DataValidation

VERDE, ROJO, AMARILLO = 'BBF7D0', 'FECACA', 'FEF9C3'
MORADO = PatternFill('solid', fgColor='6B21A8')
BLANCO = Font(bold=True, color='FFFFFF')


def filas(cfs, rango_fila, col_canal, col_estado):
    nuevo = ConditionalFormattingList()
    for rng in cfs:  # conservar las reglas que no son las de color de fila
        if str(rng.sqref) == rango_fila:
            continue
        for r in rng.rules:
            nuevo.add(str(rng.sqref), r)
    for f, col in [(f'${col_estado}5="Devuelto"', 'FCA5A5'), (f'${col_estado}5="Cancelado"', 'D1D5DB'),
                   (f'LEFT(${col_canal}5,13)="Contraentrega"', VERDE), (f'LEFT(${col_canal}5,6)="Shalom"', ROJO),
                   (f'${col_canal}5="Por definir"', AMARILLO)]:
        nuevo.add(rango_fila, FormulaRule(formula=[f], fill=PatternFill('solid', fgColor=col), stopIfTrue=True))
    return nuevo


def procesar(ruta):
    wb = openpyxl.load_workbook(ruta)
    ped = wb['Pedidos']
    ped.conditional_formatting = filas(ped.conditional_formatting, 'A5:V2000', 'F', 'O')
    # Leyenda (fila 3)
    for c in range(2, 16):
        cel = ped.cell(row=3, column=c)
        if cel.__class__.__name__ != 'MergedCell':
            cel.value = None; cel.fill = PatternFill()
    for i, (t, col) in enumerate([('VERDE = a domicilio (con cobertura)', VERDE), ('ROJO = en agencia Shalom (sin cobertura a domicilio)', ROJO),
                                  ('Amarillo = por definir', AMARILLO), ('Devuelto', 'FCA5A5'), ('Cancelado', 'D1D5DB')]):
        c = ped.cell(row=3, column=2 + i * 2, value=t)
        c.fill = PatternFill('solid', fgColor=col); c.font = Font(bold=True, size=9)
    ped['A2'] = ped['A2'].value.replace(
        'El color de la fila dice el canal (celeste = contraentrega Lima, naranja = Shalom Lima, naranja oscuro = Shalom provincia, amarillo = por definir).',
        'El color de la fila dice la cobertura: VERDE = contraentrega a domicilio (sí hay cobertura), ROJO = el cliente paga y recoge en agencia Shalom (sin cobertura a domicilio), amarillo = por definir. Si Aliclik no tiene llegada, elige "Shalom Lima" o "Shalom Provincia" en Canal y la fila se pone roja. Los Shalom también salen aparte en la pestaña "Seguimiento Shalom".')
    # Columna oculta AI: número correlativo de cada pedido Shalom (para la pestaña de seguimiento)
    ped['AI4'] = 'n Shalom'
    for r in range(5, 2001):
        ped[f'AI{r}'] = f'=IF(LEFT(F{r},6)="Shalom",COUNTIF($F$5:F{r},"Shalom*"),"")'
    ped.column_dimensions['AI'].hidden = True

    if 'Envíos' in wb.sheetnames:
        en = wb['Envíos']
        en.conditional_formatting = filas(en.conditional_formatting, 'A5:I2000', 'D', 'G')

    # Pestaña aparte: Seguimiento Shalom
    if 'Seguimiento Shalom' in wb.sheetnames:
        del wb['Seguimiento Shalom']
    sh = wb.create_sheet('Seguimiento Shalom', wb.sheetnames.index('Pedidos') + 1)
    sh.sheet_properties.tabColor = 'DC2626'
    sh['A1'] = 'SEGUIMIENTO SHALOM (sin cobertura) – se llena SOLO desde Pedidos'
    sh['A1'].font = Font(bold=True, size=14, color='B91C1C')
    sh['A2'] = ('Aquí ves aparte los pedidos que van por Shalom. "Días" cuenta desde la fecha del pedido. '
                'Plazo: Shalom Lima 1-2 días y Shalom Provincia 2-3 días hasta la agencia, más 2 días para que el cliente recoja. '
                'Si pasó ese tiempo y el Estado en Pedidos no es "Recogido", sale ⚠️ REVISAR: llama al cliente. Cambia el Estado en la pestaña Pedidos.')
    sh['A2'].font = Font(italic=True, color='555555'); sh['A2'].alignment = Alignment(wrap_text=True)
    sh.merge_cells('A2:L2'); sh.row_dimensions[2].height = 45
    cols = [('Fecha', 'A', 12), ('Pedido', 'C', 9), ('Cliente', 'D', 22), ('Celular', 'E', 13), ('Canal', 'F', 16),
            ('Destino', 'M', 20), ('Agencia Shalom', 'N', 24), ('Saldo S/', 'K', 10), ('Clave', 'P', 9), ('Estado', 'O', 13)]
    for i, (t, _, w) in enumerate(cols + [('Días', None, 7), ('Alerta', None, 16)], start=1):
        c = sh.cell(row=4, column=i, value=t); c.fill = MORADO; c.font = BLANCO
        c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        sh.column_dimensions[openpyxl.utils.get_column_letter(i)].width = w
    for n in range(1, 501):
        r = n + 4
        fila = f'MATCH({n},Pedidos!$AI$5:$AI$2000,0)'
        for i, (_, src, _) in enumerate(cols, start=1):
            sh.cell(row=r, column=i, value=f'=IFERROR(INDEX(Pedidos!${src}$5:${src}$2000,{fila})&"","")' if src not in ('A', 'K')
                    else f'=IFERROR(INDEX(Pedidos!${src}$5:${src}$2000,{fila}),"")')
        sh[f'A{r}'].number_format = 'dd/mm/yyyy'; sh[f'H{r}'].number_format = '#,##0.00'
        sh[f'K{r}'] = f'=IF(A{r}="","",TODAY()-A{r})'
        sh[f'L{r}'] = (f'=IF(A{r}="","",IF(OR(J{r}="Recogido",J{r}="Cancelado",J{r}="Devuelto"),"✔ "&J{r},'
                       f'IF(K{r}>IF(E{r}="Shalom Lima",4,5),"⚠️ REVISAR","En plazo")))')
    sh.conditional_formatting.add('A5:L504', FormulaRule(formula=['LEFT($L5,2)="⚠️"'], fill=PatternFill('solid', fgColor='FCA5A5'), font=Font(bold=True), stopIfTrue=True))
    sh.conditional_formatting.add('A5:L504', FormulaRule(formula=['LEFT($L5,1)="✔"'], fill=PatternFill('solid', fgColor='D1FAE5'), stopIfTrue=True))
    sh.conditional_formatting.add('A5:L504', FormulaRule(formula=['$A5<>""'], fill=PatternFill('solid', fgColor=ROJO), stopIfTrue=True))
    sh.freeze_panes = 'D5'
    wb.save(ruta)
    print('ok', ruta)


for a in sys.argv[1:]:
    procesar(a)
