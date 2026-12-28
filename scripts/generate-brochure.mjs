import fs from 'node:fs';
import path from 'node:path';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

const ROOT = process.cwd();
const LOGO_PATH = path.join(ROOT, 'public/assets/aistudio/1798147206823_65eb8991.jpg');
const OUT_PATH = path.join(ROOT, 'public/folleto-ecuaservises.pdf');

// Brand palette (matched to Ecuaservises Sistem logo)
const NAVY = [15, 42, 95];        // #0F2A5F
const BLUE = [22, 68, 154];       // #16449A
const BLUE_SOFT = [235, 242, 255];// #EBF2FF
const BLUE_BORDER = [191, 212, 248];
const RED = [217, 27, 27];        // #D91B1B
const RED_SOFT = [254, 242, 242];
const EMERALD = [5, 150, 105];    // #059669
const EMERALD_SOFT = [236, 253, 245];
const SLATE_900 = [15, 23, 42];
const SLATE_700 = [51, 65, 85];
const SLATE_500 = [100, 116, 139];
const SLATE_200 = [226, 232, 240];
const SLATE_50 = [248, 250, 252];
const WHITE = [255, 255, 255];

const doc = new jsPDF({
  orientation: 'portrait',
  unit: 'mm',
  format: 'a4',
});

const W = 210;
const H = 297;
const M = 14; // side margin

const logoBase64 = fs.readFileSync(LOGO_PATH).toString('base64');
const logoDataUrl = `data:image/jpeg;base64,${logoBase64}`;

function drawPageFooter(pageNum, totalPages) {
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.3);
  doc.line(M, H - 13, W - M, H - 13);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...NAVY);
  doc.text('ECUASERVISES SISTEM', M, H - 8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...SLATE_500);
  doc.text('· Sistema Contable y Facturación Electrónica SRI (Ecuador)', M + 34.5, H - 8);
  doc.text('ecuaservisessistem27.ai.studio', W - M - 48, H - 8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...BLUE);
  doc.text(`${pageNum} / ${totalPages}`, W - M, H - 8, { align: 'right' });
}

function drawInnerHeader(subtitle) {
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, W, 20, 'F');
  doc.setFillColor(...RED);
  doc.rect(0, 20, W, 1.4, 'F');

  doc.setFillColor(...WHITE);
  doc.roundedRect(M, 3.2, 13.6, 13.6, 2, 2, 'F');
  doc.addImage(logoDataUrl, 'JPEG', M + 1, 4.2, 11.6, 11.6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...WHITE);
  doc.text('ECUASERVISES SISTEM', M + 17.5, 9.8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(215, 226, 248);
  doc.text(subtitle, M + 17.5, 14.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...WHITE);
  doc.text('PRECIOS CON IVA INCLUIDO', W - M, 11.5, { align: 'right' });
}

function drawCheckCircle(cx, cy, r, fillColor) {
  doc.setFillColor(...fillColor);
  doc.circle(cx, cy, r, 'F');
  doc.setDrawColor(...WHITE);
  doc.setLineWidth(0.55);
  doc.line(cx - r * 0.42, cy + r * 0.02, cx - r * 0.08, cy + r * 0.36);
  doc.line(cx - r * 0.08, cy + r * 0.36, cx + r * 0.48, cy - r * 0.32);
}

// ============================================================================
// PAGE 1 — PORTADA COMERCIAL Y PROPUESTA DE VALOR
// ============================================================================

// Top decorative background band
doc.setFillColor(...NAVY);
doc.rect(0, 0, W, 108, 'F');
// Subtle geometric accent circles on right
doc.setFillColor(24, 58, 125);
doc.circle(188, 22, 42, 'F');
doc.setFillColor(30, 68, 142);
doc.circle(196, 86, 24, 'F');
// Red signature bar
doc.setFillColor(...RED);
doc.rect(0, 108, W, 2.2, 'F');

// Top pill tag
doc.setFillColor(...RED);
doc.roundedRect(M, 14, 72, 6.8, 3.4, 3.4, 'F');
doc.setFont('helvetica', 'bold');
doc.setFontSize(7.2);
doc.setTextColor(...WHITE);
doc.text('CUMPLIMIENTO 100% SRI  ·  ECUADOR', M + 36, 18.6, { align: 'center' });

// White rounded logo card on the right
doc.setFillColor(...WHITE);
doc.roundedRect(W - M - 48, 18, 48, 48, 5, 5, 'F');
doc.addImage(logoDataUrl, 'JPEG', W - M - 44.5, 21.5, 41, 41);

// Hero Title
doc.setFont('helvetica', 'bold');
doc.setFontSize(26);
doc.setTextColor(...WHITE);
doc.text('Sistema Contable y', M, 35);
doc.text('Facturación Electrónica', M, 45);
doc.setTextColor(255, 200, 200);
doc.text('Ecuaservises Sistem', M, 55);

// Hero subtitle
doc.setFont('helvetica', 'normal');
doc.setFontSize(10.5);
doc.setTextColor(220, 232, 252);
const heroLines = doc.splitTextToSize(
  'Emite comprobantes electrónicos firmados (.p12), controla inventarios, genera tu declaración de IVA (F104) y ATS, lleva contabilidad NIIF y gestiona múltiples RUCs desde cualquier dispositivo.',
  118
);
doc.text(heroLines, M, 65);

// CTA pill inside hero
doc.setFillColor(...EMERALD);
doc.roundedRect(M, 90, 76, 10, 2.5, 2.5, 'F');
doc.setFont('helvetica', 'bold');
doc.setFontSize(8.8);
doc.setTextColor(...WHITE);
doc.text('7 DÍAS DE PRUEBA GRATIS', M + 38, 96.3, { align: 'center' });

doc.setFont('helvetica', 'bold');
doc.setFontSize(8.5);
doc.setTextColor(220, 232, 252);
doc.text('ecuaservisessistem27.ai.studio', M + 82, 96.2);

// 4 Metric cards strip
const statsY = 119;
const statW = (W - M * 2 - 9) / 4;
const stats = [
  { val: '7 Días', lbl: 'Prueba gratis al\nregistrar tu cuenta', color: EMERALD },
  { val: '100% SRI', lbl: 'XML firmado (.p12)\ny RIDE en PDF', color: BLUE },
  { val: 'IVA Incl.', lbl: 'Precios finales\nsin costos ocultos', color: RED },
  { val: 'Multi-RUC', lbl: 'Portal centralizado\npara contadores', color: NAVY },
];
stats.forEach((st, i) => {
  const x = M + i * (statW + 3);
  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.35);
  doc.roundedRect(x, statsY, statW, 24, 2.5, 2.5, 'FD');
  doc.setFillColor(...st.color);
  doc.rect(x, statsY, statW, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(...st.color);
  doc.text(st.val, x + statW / 2, statsY + 10.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...SLATE_700);
  doc.text(st.lbl, x + statW / 2, statsY + 16.5, { align: 'center' });
});

// Section heading
doc.setFont('helvetica', 'bold');
doc.setFontSize(13.5);
doc.setTextColor(...NAVY);
doc.text('¿Por qué elegir Ecuaservises Sistem?', M, 157);
doc.setFillColor(...RED);
doc.rect(M, 159.5, 24, 1.2, 'F');

doc.setFont('helvetica', 'normal');
doc.setFontSize(9);
doc.setTextColor(...SLATE_500);
doc.text(
  'Diseñado específicamente para la normativa tributaria de Ecuador: profesionales, comercios, sociedades y estudios contables.',
  M,
  165.5
);

// 6 Feature cards (2x3 grid)
const p1Features = [
  {
    num: '01',
    title: 'Facturación Electrónica SRI',
    desc: 'Emisión de facturas (01), notas de crédito (04), guías de remisión (06) y retenciones (07) con clave de acceso, XML firmado y RIDE en PDF listo para compartir.',
    accent: BLUE,
  },
  {
    num: '02',
    title: 'Inventarios y Kardex Valorizado',
    desc: 'Control de existencias en tiempo real, costo promedio ponderado, movimientos por bodega, ajustes y vinculación directa con ventas y compras.',
    accent: EMERALD,
  },
  {
    num: '03',
    title: 'Compras y Cruce SRI',
    desc: 'Clasifica tus compras físicas y electrónicas entre Crédito Tributario de IVA y Gasto deducible de Impuesto a la Renta con conciliación automática.',
    accent: NAVY,
  },
  {
    num: '04',
    title: 'Declaración de IVA (F104) y ATS',
    desc: 'Cálculo automático del borrador de Formulario 104 mensual o semestral y generación del archivo ATS en formato XML listo para el DIMM / SRI.',
    accent: RED,
  },
  {
    num: '05',
    title: 'Contabilidad Completa NIIF',
    desc: 'Asientos de partida doble, Libro Diario, Libro Mayor, Balance de Comprobación, Conciliación Bancaria CSV y Estados Financieros bajo NIIF.',
    accent: BLUE,
  },
  {
    num: '06',
    title: 'Portal Multiempresa',
    desc: 'Administra múltiples RUCs desde una sola cuenta con semáforo de vencimientos por 9.º dígito, archivador de obligaciones presentadas y roles por empresa.',
    accent: EMERALD,
  },
];

const fcW = (W - M * 2 - 6) / 2;
const fcH = 29;
p1Features.forEach((f, idx) => {
  const col = idx % 2;
  const row = Math.floor(idx / 2);
  const x = M + col * (fcW + 6);
  const y = 171 + row * (fcH + 4.5);

  doc.setFillColor(...WHITE);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.35);
  doc.roundedRect(x, y, fcW, fcH, 2.5, 2.5, 'FD');

  // Left accent bar
  doc.setFillColor(...f.accent);
  doc.roundedRect(x, y, 2.4, fcH, 1, 1, 'F');

  // Number badge
  doc.setFillColor(...f.accent);
  doc.roundedRect(x + 6, y + 4.5, 9, 5.5, 1.4, 1.4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(...WHITE);
  doc.text(f.num, x + 10.5, y + 8.3, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...SLATE_900);
  doc.text(f.title, x + 17.5, y + 8.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...SLATE_700);
  const descLines = doc.splitTextToSize(f.desc, fcW - 11);
  doc.text(descLines, x + 6, y + 15);
});

// Bottom spotlight box on Page 1
doc.setFillColor(...BLUE_SOFT);
doc.setDrawColor(...BLUE_BORDER);
doc.setLineWidth(0.4);
doc.roundedRect(M, 270, W - M * 2, 11.5, 2.5, 2.5, 'FD');
doc.setFont('helvetica', 'bold');
doc.setFontSize(8.2);
doc.setTextColor(...NAVY);
doc.text('Ideal para:', M + 4, 277);
doc.setFont('helvetica', 'normal');
doc.setFontSize(7.9);
doc.setTextColor(...SLATE_700);
doc.text(
  'Profesionales · RIMPE · Pymes y Comercios · Sociedades S.A. / Ltda. / SAS · Contadores y Estudios Contables',
  M + 20.5,
  277
);

drawPageFooter(1, 3);

// ============================================================================
// PAGE 2 — FUNCIONALIDADES POR MÓDULO Y COMPARATIVA DE PLANES
// ============================================================================
doc.addPage();
drawInnerHeader('Funcionalidades por módulo y comparativa de planes');

doc.setFont('helvetica', 'bold');
doc.setFontSize(13.5);
doc.setTextColor(...NAVY);
doc.text('Todo lo que tu negocio o estudio contable necesita', M, 31);
doc.setFillColor(...RED);
doc.rect(M, 33.5, 24, 1.2, 'F');

const pillars = [
  {
    title: 'Facturación y Comercial',
    color: BLUE,
    bg: BLUE_SOFT,
    items: [
      'Facturas electrónicas (01) y Notas de crédito (04)',
      'Guías de remisión (06) con transportista y rutas',
      'Cotizaciones y Notas de entrega convertibles',
      'Catálogos de clientes y productos con tarifas IVA',
      'RIDE en PDF y XML firmado con certificado .p12',
      'Reportes diarios de ventas y cobros',
    ],
  },
  {
    title: 'Gestión Tributaria SRI',
    color: RED,
    bg: RED_SOFT,
    items: [
      'Registro de compras físicas y digitales',
      'Clasificación: Crédito Tributario IVA vs Gasto IR',
      'Emisión de comprobantes de retención (07)',
      'Cruce automático de comprobantes con el SRI',
      'Borrador de Declaración de IVA (F104)',
      'Generación de Anexo Transaccional (ATS XML)',
    ],
  },
  {
    title: 'Inventarios y Contabilidad NIIF',
    color: EMERALD,
    bg: EMERALD_SOFT,
    items: [
      'Inventarios y Kardex valorizado multi-bodega',
      'Asientos contables de partida doble automáticos',
      'Libro Diario, Libro Mayor y Balance de Comprobación',
      'Conciliación bancaria con importación CSV',
      'Balance General y Estado de Resultados NIIF',
      'Flujo de Efectivo e indicadores financieros',
    ],
  },
  {
    title: 'Portal Multiempresa (Contadores)',
    color: NAVY,
    bg: SLATE_50,
    items: [
      'Gestión de múltiples RUCs desde una sola sesión',
      'Semáforo de vencimientos según 9.º dígito del RUC',
      'Alertas de IVA, Retenciones (F103), ATS, Anexos y Renta',
      'Archivador de obligaciones ya presentadas',
      'Sincronización de perfil tributario con el SRI',
      'Asignación de accesos individuales por contribuyente',
    ],
  },
];

const plW = (W - M * 2 - 6) / 2;
const plH = 40.5;
pillars.forEach((p, idx) => {
  const col = idx % 2;
  const row = Math.floor(idx / 2);
  const x = M + col * (plW + 6);
  const y = 37 + row * (plH + 4);

  doc.setFillColor(...WHITE);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.35);
  doc.roundedRect(x, y, plW, plH, 2.5, 2.5, 'FD');

  doc.setFillColor(...p.bg);
  doc.roundedRect(x, y, plW, 9, 2.5, 2.5, 'F');
  doc.rect(x, y + 5.5, plW, 3.5, 'F');
  doc.setFillColor(...p.color);
  doc.circle(x + 5.5, y + 4.5, 1.8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...p.color);
  doc.text(p.title, x + 9.5, y + 5.9);

  p.items.forEach((it, j) => {
    const iy = y + 13.8 + j * 4.5;
    drawCheckCircle(x + 5.2, iy - 0.9, 1.35, p.color);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(...SLATE_700);
    doc.text(it, x + 8.5, iy);
  });
});

// Comparative Table
doc.setFont('helvetica', 'bold');
doc.setFontSize(11.8);
doc.setTextColor(...NAVY);
doc.text('Comparativa de módulos por plan', M, 130);
doc.setFillColor(...RED);
doc.rect(M, 132.2, 20, 1.1, 'F');

const matrixRows = [
  ['Facturas electrónicas (01)', 'SI', 'SI', 'SI', 'SI*'],
  ['Notas de crédito (04)', 'SI', 'SI', 'SI', 'SI*'],
  ['Guías de remisión (06)', 'SI', 'SI', 'SI', 'SI*'],
  ['Cotizaciones y Notas de entrega', 'SI', 'SI', 'SI', 'SI*'],
  ['Reportes diarios de ventas', 'SI', 'SI', 'SI', 'SI*'],
  ['Inventarios y Kardex valorizado', 'Add-on', 'SI', 'SI', 'SI*'],
  ['Compras (Crédito IVA vs Gasto IR)', '—', 'SI', 'SI', 'SI*'],
  ['Cruce SRI automático', '—', 'SI', 'SI', 'SI*'],
  ['Retenciones electrónicas (07)', '—', 'SI', 'SI', 'SI*'],
  ['Declaración de IVA (F104)', '—', 'SI', 'SI', 'SI*'],
  ['Generación de ATS (XML)', '—', 'SI', 'SI', 'SI*'],
  ['Contabilidad Completa NIIF', 'Add-on', 'Add-on', 'SI', 'SI*'],
  ['Portal Multiempresa (5 RUCs base)', '—', '—', '—', 'SI'],
];

autoTable(doc, {
  startY: 136,
  margin: { left: M, right: M },
  head: [['Módulo / Funcionalidad', 'Facturación', 'Negocio', 'Corporativo NIIF', 'Contador']],
  body: matrixRows,
  theme: 'grid',
  styles: {
    font: 'helvetica',
    fontSize: 7.8,
    cellPadding: { top: 1.9, bottom: 1.9, left: 3, right: 3 },
    lineColor: SLATE_200,
    lineWidth: 0.25,
    textColor: SLATE_700,
    halign: 'center',
  },
  columnStyles: {
    0: { halign: 'left', cellWidth: 74, fontStyle: 'bold', textColor: SLATE_900 },
    1: { cellWidth: 27 },
    2: { cellWidth: 27 },
    3: { cellWidth: 29 },
    4: { cellWidth: 25 },
  },
  headStyles: {
    fillColor: NAVY,
    textColor: WHITE,
    fontStyle: 'bold',
    fontSize: 7.9,
    halign: 'center',
  },
  alternateRowStyles: {
    fillColor: SLATE_50,
  },
  didParseCell(data) {
    if (data.section === 'body' && data.column.index > 0) {
      const val = String(data.cell.raw || '');
      if (val === 'SI' || val === 'SI*') {
        data.cell.styles.textColor = EMERALD;
        data.cell.styles.fontStyle = 'bold';
      } else if (val === 'Add-on') {
        data.cell.styles.textColor = BLUE;
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fontSize = 7.1;
      } else {
        data.cell.styles.textColor = [160, 174, 192];
      }
    }
  },
});

const afterTableY = doc.lastAutoTable.finalY + 4;
doc.setFont('helvetica', 'italic');
doc.setFontSize(7);
doc.setTextColor(...SLATE_500);
doc.text(
  '* En el Plan Contador / Multiempresa, los módulos de cada RUC administrado dependen del plan asignado a ese contribuyente.',
  M,
  afterTableY
);

// Security & Support box
const secY = afterTableY + 6;
doc.setFillColor(...NAVY);
doc.roundedRect(M, secY, W - M * 2, 29, 3, 3, 'F');
doc.setFont('helvetica', 'bold');
doc.setFontSize(10);
doc.setTextColor(...WHITE);
doc.text('Seguridad, Respaldo y Soporte Técnico Integrado', M + 6, secY + 7.5);

const secCols = [
  { t: 'Bóveda cifrada .p12', d: 'Tu firma electrónica y clave se guardan cifradas por RUC.' },
  { t: 'Acceso en la nube', d: 'Funciona en computadora, tablet o celular sin instalar programas.' },
  { t: 'Bandeja de soporte', d: 'Solicita cuentas, sube comprobantes y recibe respuestas aquí mismo.' },
];
const scW = (W - M * 2 - 18) / 3;
secCols.forEach((sc, i) => {
  const sx = M + 6 + i * (scW + 3);
  doc.setFillColor(28, 60, 122);
  doc.roundedRect(sx, secY + 10.8, scW, 14.5, 1.8, 1.8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(255, 224, 130);
  doc.text(sc.t, sx + 3, secY + 15.6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.9);
  doc.setTextColor(224, 234, 252);
  const dLines = doc.splitTextToSize(sc.d, scW - 6);
  doc.text(dLines, sx + 3, secY + 20);
});

drawPageFooter(2, 3);

// ============================================================================
// PAGE 3 — PLANES, PRECIOS (IVA INCLUIDO) Y CÓMO EMPEZAR
// ============================================================================
doc.addPage();
drawInnerHeader('Planes, precios (IVA incluido) y activación rápida');

doc.setFont('helvetica', 'bold');
doc.setFontSize(14);
doc.setTextColor(...NAVY);
doc.text('Planes transparentes para cada etapa de crecimiento', M, 31.5);
doc.setFillColor(...RED);
doc.rect(M, 34, 26, 1.2, 'F');
doc.setFont('helvetica', 'normal');
doc.setFontSize(8.8);
doc.setTextColor(...SLATE_500);
doc.text('Todos los planes incluyen IVA y 7 días de prueba gratis. Ahorra contratando pago anual.', M, 40);

// 4 Plan Cards (2x2)
const plans = [
  {
    name: 'Plan Facturación',
    monthly: '$9',
    annual: '$89 / año',
    ideal: 'Profesionales, RIMPE Negocio Popular y servicios.',
    badge: null,
    accent: SLATE_700,
    border: SLATE_200,
    bg: WHITE,
    bullets: [
      'Facturas electrónicas y Notas de crédito',
      'Guías de remisión (06)',
      'Cotizaciones y Notas de entrega',
      'Catálogos de clientes y productos',
      'Reportes diarios de ventas y XML/RIDE',
    ],
  },
  {
    name: 'Plan Tributario / Negocio',
    monthly: '$18',
    annual: '$179 / año',
    ideal: 'Comercios, ferreterías, farmacias y pymes.',
    badge: 'MÁS POPULAR',
    accent: BLUE,
    border: BLUE,
    bg: BLUE_SOFT,
    bullets: [
      'Todo lo del Plan Facturación',
      'Inventarios y Kardex valorizado',
      'Compras (Crédito IVA vs Gasto IR)',
      'Retenciones (07) y Cruce SRI',
      'Declaración de IVA (F104) y ATS (XML)',
    ],
  },
  {
    name: 'Plan Corporativo NIIF',
    monthly: '$35',
    annual: '$349 / año',
    ideal: 'Compañías S.A., Ltda., SAS y obligados a contabilidad.',
    badge: 'ERP COMPLETO',
    accent: EMERALD,
    border: EMERALD,
    bg: EMERALD_SOFT,
    bullets: [
      'Todo lo del Plan Tributario / Negocio',
      'Contabilidad Completa NIIF (Partida doble)',
      'Libro Diario, Mayor y Balance de Comprobación',
      'Conciliación Bancaria con importación CSV',
      'Estados Financieros e indicadores NIIF',
    ],
  },
  {
    name: 'Plan Contador / Multiempresa',
    monthly: '$29',
    annual: '$290 / año',
    ideal: 'Estudios contables y contadores independientes.',
    badge: '5 RUCs BASE',
    accent: RED,
    border: RED,
    bg: RED_SOFT,
    bullets: [
      'Portal Multiempresa (incluye hasta 5 RUCs)',
      'Semáforo de vencimientos SRI por empresa',
      'Archivador de obligaciones presentadas',
      'Accesos separados por contribuyente',
      'RUC adicional opcional: +$6 / mes',
    ],
  },
];

const pcW = (W - M * 2 - 6) / 2;
const pcH = 66;
plans.forEach((pl, idx) => {
  const col = idx % 2;
  const row = Math.floor(idx / 2);
  const x = M + col * (pcW + 6);
  const y = 46 + row * (pcH + 6);

  doc.setFillColor(...pl.bg);
  doc.setDrawColor(...pl.border);
  doc.setLineWidth(pl.badge ? 0.8 : 0.4);
  doc.roundedRect(x, y, pcW, pcH, 3, 3, 'FD');

  // Top colored strip
  doc.setFillColor(...pl.accent);
  doc.roundedRect(x, y, pcW, 2.5, 1.5, 1.5, 'F');

  // Badge
  if (pl.badge) {
    doc.setFillColor(...pl.accent);
    doc.roundedRect(x + pcW - 28, y + 5.5, 23.5, 5.2, 1.8, 1.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.9);
    doc.setTextColor(...WHITE);
    doc.text(pl.badge, x + pcW - 16.25, y + 9, { align: 'center' });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(pl.name.length > 24 ? 9.4 : 10.5);
  doc.setTextColor(...SLATE_900);
  doc.text(pl.name, x + 5, y + 10);

  // Price row
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(...pl.accent);
  doc.text(pl.monthly, x + 5, y + 22);
  const priceW = doc.getTextWidth(pl.monthly);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(...SLATE_500);
  doc.text('/ mes  ·  IVA incl.', x + 5 + priceW + 1.5, y + 21.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(...EMERALD);
  doc.text(`Pago anual: ${pl.annual} (IVA incl.)`, x + 5, y + 27.5);

  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.3);
  doc.line(x + 5, y + 30.5, x + pcW - 5, y + 30.5);

  // Ideal para
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.2);
  doc.setTextColor(...SLATE_700);
  const idealLines = doc.splitTextToSize(`Ideal para: ${pl.ideal}`, pcW - 10);
  doc.text(idealLines, x + 5, y + 35);

  // Bullets
  pl.bullets.forEach((b, j) => {
    const by = y + 42.5 + j * 4.7;
    drawCheckCircle(x + 6.5, by - 0.9, 1.35, pl.accent);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_900);
    doc.text(b, x + 9.5, by);
  });
});

// Add-ons bar
const addY = 189;
doc.setFillColor(...SLATE_50);
doc.setDrawColor(...SLATE_200);
doc.setLineWidth(0.35);
doc.roundedRect(M, addY, W - M * 2, 18, 2.5, 2.5, 'FD');
doc.setFont('helvetica', 'bold');
doc.setFontSize(9);
doc.setTextColor(...NAVY);
doc.text('Módulos adicionales opcionales (IVA incluido):', M + 5, addY + 6.5);

const addons = [
  { name: 'Inventarios y Kardex', price: '+$5 / mes  (+$50 / año)' },
  { name: 'Contabilidad Completa NIIF', price: '+$15 / mes  (+$150 / año)' },
  { name: 'RUC adicional (Plan Contador)', price: '+$6 / mes por RUC' },
];
const adW = (W - M * 2 - 14) / 3;
addons.forEach((ad, i) => {
  const ax = M + 5 + i * (adW + 2);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...SLATE_900);
  doc.text(ad.name, ax, addY + 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...BLUE);
  doc.text(ad.price, ax, addY + 15.6);
});

// How to start in 3 steps
doc.setFont('helvetica', 'bold');
doc.setFontSize(12);
doc.setTextColor(...NAVY);
doc.text('Empieza en 3 simples pasos', M, 218);
doc.setFillColor(...RED);
doc.rect(M, 220.5, 20, 1.1, 'F');

const stepsData = [
  {
    n: '1',
    title: 'Regístrate gratis',
    desc: 'Crea tu cuenta en ecuaservisessistem27.ai.studio y disfruta 7 días de prueba sin compromiso.',
  },
  {
    n: '2',
    title: 'Configura tu RUC',
    desc: 'Ingresa tu RUC, sincroniza tus datos del SRI y carga tu firma electrónica (.p12) cifrada.',
  },
  {
    n: '3',
    title: 'Activa tu plan',
    desc: 'Solicita las cuentas bancarias en Soporte Técnico, realiza tu transferencia y sube el comprobante.',
  },
];
const stpW = (W - M * 2 - 8) / 3;
stepsData.forEach((s, i) => {
  const sx = M + i * (stpW + 4);
  const sy = 224.5;
  doc.setFillColor(...WHITE);
  doc.setDrawColor(...BLUE_BORDER);
  doc.setLineWidth(0.35);
  doc.roundedRect(sx, sy, stpW, 25, 2.5, 2.5, 'FD');

  doc.setFillColor(...BLUE);
  doc.circle(sx + 7, sy + 7.5, 3.8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...WHITE);
  doc.text(s.n, sx + 7, sy + 8.9, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(...NAVY);
  doc.text(s.title, sx + 13, sy + 8.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...SLATE_700);
  const sl = doc.splitTextToSize(s.desc, stpW - 8);
  doc.text(sl, sx + 4, sy + 15);
});

// Closing CTA card
const ctaY = 255;
doc.setFillColor(...NAVY);
doc.roundedRect(M, ctaY, W - M * 2, 26, 3.5, 3.5, 'F');
doc.setFillColor(...RED);
doc.roundedRect(M, ctaY, 4, 26, 2, 2, 'F');

doc.setFont('helvetica', 'bold');
doc.setFontSize(12.5);
doc.setTextColor(...WHITE);
doc.text('¡Digitaliza tu contabilidad y facturación hoy!', M + 9, ctaY + 8.5);

doc.setFont('helvetica', 'normal');
doc.setFontSize(8.2);
doc.setTextColor(218, 230, 252);
doc.text(
  'Para validar o activar tu plan, solicita las cuentas bancarias en Soporte Técnico dentro de la plataforma.',
  M + 9,
  ctaY + 14
);

doc.setFont('helvetica', 'bold');
doc.setFontSize(8.8);
doc.setTextColor(255, 224, 130);
doc.text('Web:', M + 9, ctaY + 21);
doc.setTextColor(...WHITE);
doc.text('https://ecuaservisessistem27.ai.studio', M + 18.5, ctaY + 21);

doc.setTextColor(255, 224, 130);
doc.text('Contacto:', M + 92, ctaY + 21);
doc.setTextColor(...WHITE);
doc.text('byronmero4@gmail.com', M + 109.5, ctaY + 21);

drawPageFooter(3, 3);

// Save PDF
const arrayBuffer = doc.output('arraybuffer');
fs.writeFileSync(OUT_PATH, Buffer.from(arrayBuffer));
const sizeKb = (fs.statSync(OUT_PATH).size / 1024).toFixed(1);
console.log(`Generated ${OUT_PATH} (${sizeKb} KB, 3 pages)`);
