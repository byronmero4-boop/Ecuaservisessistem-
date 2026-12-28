import { onlyDigits } from './sriValidators.ts';

export interface SriSoapMessage {
  identificador: string;
  mensaje: string;
  informacionAdicional?: string;
  tipo: string;
}

export interface SriRecepcionResult {
  reachable: boolean;
  estado: 'RECIBIDA' | 'DEVUELTA' | 'ERROR_CONEXION';
  mensajes: SriSoapMessage[];
}

export interface SriAutorizacionResult {
  reachable: boolean;
  estado: 'AUTORIZADO' | 'NO AUTORIZADO' | 'EN PROCESO' | 'ERROR_CONEXION';
  numeroAutorizacion?: string;
  fechaAutorizacion?: string;
  ambiente?: string;
  comprobanteXml?: string;
  mensajes: SriSoapMessage[];
}

export interface SriTransmitOutcome {
  estadoSri: 'AUTORIZADA' | 'NO_AUTORIZADA' | 'DEVUELTA' | 'RECIBIDA';
  estadoLocal: 'AUTORIZADO' | 'REGISTRADO';
  recepcionEstado: SriRecepcionResult['estado'];
  autorizacionEstado?: SriAutorizacionResult['estado'];
  numeroAutorizacion?: string;
  fechaAutorizacion?: string;
  ambienteLabel: 'PRUEBAS' | 'PRODUCCION';
  mensajes: SriSoapMessage[];
  xmlFirmado: string;
  xmlAutorizado?: string;
}

/** Strictly allowlisted official SRI Ecuador offline SOAP endpoints. */
function getSriEndpoints(ambiente: '1' | '2'): {
  recepcion: string;
  autorizacion: string;
  ambienteLabel: 'PRUEBAS' | 'PRODUCCION';
} {
  if (ambiente === '2') {
    return {
      recepcion: 'https://cel.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline',
      autorizacion:
        'https://cel.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline',
      ambienteLabel: 'PRODUCCION',
    };
  }
  return {
    recepcion: 'https://celcer.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline',
    autorizacion:
      'https://celcer.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline',
    ambienteLabel: 'PRUEBAS',
  };
}

function unescapeXml(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

function extractFirstTag(xml: string, localName: string): string | undefined {
  const re = new RegExp(`<(?:[\\w-]+:)?${localName}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${localName}>`, 'i');
  const m = xml.match(re);
  if (!m) return undefined;
  return unescapeXml(m[1]);
}

function extractMessages(xml: string): SriSoapMessage[] {
  const out: SriSoapMessage[] = [];
  const openRe = /<(?:[\w-]+:)?mensaje(?:\s[^>]*)?>/gi;
  const closeRe = /<\/(?:[\w-]+:)?mensaje>/gi;

  // Walk matching open/close tags so outer <mensaje> wraps inner <mensaje> text safely
  let cursor = 0;
  while (cursor < xml.length) {
    openRe.lastIndex = cursor;
    const openMatch = openRe.exec(xml);
    if (!openMatch) break;
    const innerStart = openMatch.index + openMatch[0].length;
    let depth = 1;
    let scan = innerStart;
    let innerEnd = -1;
    let nextCursor = innerStart;

    while (depth > 0 && scan < xml.length) {
      openRe.lastIndex = scan;
      closeRe.lastIndex = scan;
      const nextOpen = openRe.exec(xml);
      const nextClose = closeRe.exec(xml);
      if (!nextClose) break;
      if (nextOpen && nextOpen.index < nextClose.index) {
        depth += 1;
        scan = nextOpen.index + nextOpen[0].length;
      } else {
        depth -= 1;
        if (depth === 0) {
          innerEnd = nextClose.index;
          nextCursor = nextClose.index + nextClose[0].length;
        } else {
          scan = nextClose.index + nextClose[0].length;
        }
      }
    }

    if (innerEnd === -1) break;
    const inner = xml.slice(innerStart, innerEnd);
    cursor = nextCursor;

    if (/<(?:[\w-]+:)?identificador\b/i.test(inner)) {
      const identificador = extractFirstTag(inner, 'identificador') || '';
      const mensajeText = extractFirstTag(inner, 'mensaje') || '';
      const infoAdic = extractFirstTag(inner, 'informacionAdicional');
      const tipo = extractFirstTag(inner, 'tipo') || 'ERROR';
      if (identificador || mensajeText) {
        out.push({
          identificador,
          mensaje: mensajeText,
          ...(infoAdic ? { informacionAdicional: infoAdic } : {}),
          tipo,
        });
      }
    }
  }
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postSoap(url: string, envelope: string, timeoutMs = 20000): Promise<{ ok: boolean; body: string; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: '',
        Accept: 'text/xml, application/soap+xml, */*',
      },
      body: envelope,
      signal: controller.signal,
    });
    const body = await res.text();
    return { ok: res.ok, body, status: res.status };
  } catch (err) {
    return {
      ok: false,
      body: err instanceof Error ? err.message : 'Error de red',
      status: 0,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function buildAutorizacionEnvelopeXml(params: {
  estado: string;
  numeroAutorizacion: string;
  fechaAutorizacion: string;
  ambiente: 'PRUEBAS' | 'PRODUCCION';
  signedXml: string;
  mensajes?: SriSoapMessage[];
}): string {
  const esc = (s: string) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const msgs = params.mensajes?.length
    ? `<mensajes>${params.mensajes
        .map(
          (m) =>
            `<mensaje><identificador>${esc(m.identificador)}</identificador><mensaje>${esc(
              m.mensaje
            )}</mensaje>${
              m.informacionAdicional
                ? `<informacionAdicional>${esc(m.informacionAdicional)}</informacionAdicional>`
                : ''
            }<tipo>${esc(m.tipo)}</tipo></mensaje>`
        )
        .join('')}</mensajes>`
    : '<mensajes/>';
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<autorizacion>',
    `  <estado>${esc(params.estado)}</estado>`,
    `  <numeroAutorizacion>${esc(params.numeroAutorizacion)}</numeroAutorizacion>`,
    `  <fechaAutorizacion>${esc(params.fechaAutorizacion)}</fechaAutorizacion>`,
    `  <ambiente>${params.ambiente}</ambiente>`,
    `  <comprobante><![CDATA[${params.signedXml}]]></comprobante>`,
    `  ${msgs}`,
    '</autorizacion>',
  ].join('\n');
}

/** Sends a signed XML document to SRI Ecuador RecepcionComprobantesOffline. */
export async function sendRecepcionSri(
  ambiente: '1' | '2',
  signedXml: string
): Promise<SriRecepcionResult> {
  const { recepcion } = getSriEndpoints(ambiente);
  const xmlBase64 = Buffer.from(signedXml, 'utf8').toString('base64');
  const envelope =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.recepcion">` +
    `<soapenv:Header/>` +
    `<soapenv:Body>` +
    `<ec:validarComprobante><xml>${xmlBase64}</xml></ec:validarComprobante>` +
    `</soapenv:Body>` +
    `</soapenv:Envelope>`;

  const resp = await postSoap(recepcion, envelope);
  if (!resp.ok && resp.status === 0) {
    return {
      reachable: false,
      estado: 'ERROR_CONEXION',
      mensajes: [
        {
          identificador: 'RED',
          mensaje: 'No se pudo conectar con el servicio de recepción del SRI.',
          informacionAdicional: resp.body,
          tipo: 'ERROR',
        },
      ],
    };
  }

  const estadoRaw = (extractFirstTag(resp.body, 'estado') || '').toUpperCase();
  const mensajes = extractMessages(resp.body);

  if (estadoRaw === 'RECIBIDA') {
    return { reachable: true, estado: 'RECIBIDA', mensajes };
  }
  if (estadoRaw === 'DEVUELTA') {
    return { reachable: true, estado: 'DEVUELTA', mensajes };
  }

  const fault = extractFirstTag(resp.body, 'faultstring');
  return {
    reachable: resp.ok,
    estado: resp.status >= 500 || !estadoRaw ? 'ERROR_CONEXION' : 'DEVUELTA',
    mensajes:
      mensajes.length > 0
        ? mensajes
        : [
            {
              identificador: `HTTP-${resp.status || 'ERR'}`,
              mensaje: fault || 'Respuesta inesperada del servicio de recepción del SRI.',
              tipo: 'ERROR',
            },
          ],
  };
}

/** Queries SRI Ecuador AutorizacionComprobantesOffline by 49-digit claveAcceso. */
export async function queryAutorizacionSri(
  ambiente: '1' | '2',
  claveAcceso: string
): Promise<SriAutorizacionResult> {
  const cleanKey = onlyDigits(claveAcceso);
  if (!/^\d{49}$/.test(cleanKey)) {
    return {
      reachable: true,
      estado: 'NO AUTORIZADO',
      mensajes: [
        {
          identificador: 'CLAVE',
          mensaje: 'La clave de acceso debe tener exactamente 49 dígitos.',
          tipo: 'ERROR',
        },
      ],
    };
  }

  const { autorizacion } = getSriEndpoints(ambiente);
  const envelope =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.autorizacion">` +
    `<soapenv:Header/>` +
    `<soapenv:Body>` +
    `<ec:autorizacionComprobante><claveAccesoComprobante>${cleanKey}</claveAccesoComprobante></ec:autorizacionComprobante>` +
    `</soapenv:Body>` +
    `</soapenv:Envelope>`;

  const resp = await postSoap(autorizacion, envelope);
  if (!resp.ok && resp.status === 0) {
    return {
      reachable: false,
      estado: 'ERROR_CONEXION',
      mensajes: [
        {
          identificador: 'RED',
          mensaje: 'No se pudo conectar con el servicio de autorización del SRI.',
          informacionAdicional: resp.body,
          tipo: 'ERROR',
        },
      ],
    };
  }

  const numAutBlockMatch = resp.body.match(
    /<(?:[\w-]+:)?autorizacion\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?autorizacion>/i
  );
  if (!numAutBlockMatch) {
    return {
      reachable: true,
      estado: 'EN PROCESO',
      mensajes: [
        {
          identificador: 'EN_PROCESO',
          mensaje: 'El SRI aún no registra autorización para esta clave de acceso.',
          tipo: 'INFORMATIVO',
        },
      ],
    };
  }

  const inner = numAutBlockMatch[1];
  const estadoRaw = (extractFirstTag(inner, 'estado') || '').toUpperCase();
  const numeroAutorizacion = extractFirstTag(inner, 'numeroAutorizacion');
  const fechaAutorizacion = extractFirstTag(inner, 'fechaAutorizacion');
  const ambOut = extractFirstTag(inner, 'ambiente');
  const comprobanteXml = extractFirstTag(inner, 'comprobante');
  const mensajes = extractMessages(inner);

  if (estadoRaw === 'AUTORIZADO') {
    return {
      reachable: true,
      estado: 'AUTORIZADO',
      numeroAutorizacion,
      fechaAutorizacion,
      ambiente: ambOut,
      comprobanteXml,
      mensajes,
    };
  }
  if (estadoRaw === 'NO AUTORIZADO' || estadoRaw === 'NO_AUTORIZADO') {
    return {
      reachable: true,
      estado: 'NO AUTORIZADO',
      numeroAutorizacion,
      fechaAutorizacion,
      ambiente: ambOut,
      comprobanteXml,
      mensajes,
    };
  }

  return {
    reachable: true,
    estado: 'EN PROCESO',
    mensajes,
  };
}

/**
 * Full offline SRI transmit + authorize flow:
 * 1. Sends signed XML to RecepcionComprobantesOffline.
 * 2. If RECIBIDA — or error code 43 (already registered) / 70 (processing) — queries AutorizacionComprobantesOffline.
 */
export async function transmitAndAuthorizeSri(params: {
  ambiente: '1' | '2';
  claveAcceso: string;
  signedXml: string;
}): Promise<SriTransmitOutcome> {
  const { ambienteLabel } = getSriEndpoints(params.ambiente);
  const rec = await sendRecepcionSri(params.ambiente, params.signedXml);

  const alreadyRegisteredOrProcessing = rec.mensajes.some(
    (m) => m.identificador === '43' || m.identificador === '70'
  );

  if (rec.estado === 'ERROR_CONEXION') {
    return {
      estadoSri: 'RECIBIDA',
      estadoLocal: 'REGISTRADO',
      recepcionEstado: rec.estado,
      ambienteLabel,
      mensajes: rec.mensajes,
      xmlFirmado: params.signedXml,
    };
  }

  if (rec.estado === 'DEVUELTA' && !alreadyRegisteredOrProcessing) {
    return {
      estadoSri: 'DEVUELTA',
      estadoLocal: 'REGISTRADO',
      recepcionEstado: rec.estado,
      ambienteLabel,
      mensajes: rec.mensajes,
      xmlFirmado: params.signedXml,
    };
  }

  // Wait briefly for SRI offline authorization processor, with 1 retry if still processing
  await sleep(1500);
  let aut = await queryAutorizacionSri(params.ambiente, params.claveAcceso);
  if (aut.estado === 'EN PROCESO') {
    await sleep(2500);
    aut = await queryAutorizacionSri(params.ambiente, params.claveAcceso);
  }

  if (aut.estado === 'AUTORIZADO') {
    const numAut = aut.numeroAutorizacion || params.claveAcceso;
    const fechaAut = aut.fechaAutorizacion || new Date().toISOString();
    return {
      estadoSri: 'AUTORIZADA',
      estadoLocal: 'AUTORIZADO',
      recepcionEstado: rec.estado,
      autorizacionEstado: aut.estado,
      numeroAutorizacion: numAut,
      fechaAutorizacion: fechaAut,
      ambienteLabel,
      mensajes: aut.mensajes,
      xmlFirmado: params.signedXml,
      xmlAutorizado: buildAutorizacionEnvelopeXml({
        estado: 'AUTORIZADO',
        numeroAutorizacion: numAut,
        fechaAutorizacion: fechaAut,
        ambiente: ambienteLabel,
        signedXml: aut.comprobanteXml || params.signedXml,
        mensajes: aut.mensajes,
      }),
    };
  }

  if (aut.estado === 'NO AUTORIZADO') {
    return {
      estadoSri: 'NO_AUTORIZADA',
      estadoLocal: 'REGISTRADO',
      recepcionEstado: rec.estado,
      autorizacionEstado: aut.estado,
      numeroAutorizacion: aut.numeroAutorizacion,
      fechaAutorizacion: aut.fechaAutorizacion,
      ambienteLabel,
      mensajes: aut.mensajes,
      xmlFirmado: params.signedXml,
    };
  }

  return {
    estadoSri: 'RECIBIDA',
    estadoLocal: 'REGISTRADO',
    recepcionEstado: rec.estado,
    autorizacionEstado: aut.estado,
    ambienteLabel,
    mensajes: aut.mensajes.length > 0 ? aut.mensajes : rec.mensajes,
    xmlFirmado: params.signedXml,
  };
}

export interface SriBatchClaveOutcome {
  clave: string;
  ambiente: '1' | '2';
  status: 'AUTORIZADO' | 'NO_AUTORIZADO' | 'EN_PROCESO' | 'ERROR';
  numeroAutorizacion?: string;
  fechaAutorizacion?: string;
  comprobanteXml?: string;
  autorizacionXml?: string;
  mensaje?: string;
}

/**
 * Fetches official authorized XML documents from SRI Ecuador AutorizacionComprobantesOffline
 * using a batch of 49-digit Claves de Acceso (each key carries its own environment bit at index 23).
 */
export async function fetchAutorizacionesBatchSri(
  claves: string[],
  concurrency = 4
): Promise<SriBatchClaveOutcome[]> {
  const results: SriBatchClaveOutcome[] = new Array(claves.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, claves.length));

  const runWorker = async () => {
    while (cursor < claves.length) {
      const idx = cursor++;
      const cleanKey = onlyDigits(claves[idx]);
      if (!/^\d{49}$/.test(cleanKey)) {
        results[idx] = {
          clave: String(claves[idx] ?? '').trim(),
          ambiente: '2',
          status: 'ERROR',
          mensaje: 'Clave de acceso inválida (debe tener 49 dígitos).',
        };
        continue;
      }

      const ambiente: '1' | '2' = cleanKey.charAt(23) === '1' ? '1' : '2';
      const ambienteLabel: 'PRUEBAS' | 'PRODUCCION' = ambiente === '2' ? 'PRODUCCION' : 'PRUEBAS';

      try {
        const aut = await queryAutorizacionSri(ambiente, cleanKey);
        if (aut.estado === 'AUTORIZADO' && aut.comprobanteXml) {
          const numAut = aut.numeroAutorizacion || cleanKey;
          const fechaAut = aut.fechaAutorizacion || '';
          results[idx] = {
            clave: cleanKey,
            ambiente,
            status: 'AUTORIZADO',
            numeroAutorizacion: numAut,
            fechaAutorizacion: fechaAut,
            comprobanteXml: aut.comprobanteXml,
            autorizacionXml: buildAutorizacionEnvelopeXml({
              estado: 'AUTORIZADO',
              numeroAutorizacion: numAut,
              fechaAutorizacion: fechaAut,
              ambiente: aut.ambiente?.toUpperCase().includes('PRUEB') ? 'PRUEBAS' : ambienteLabel,
              signedXml: aut.comprobanteXml,
              mensajes: aut.mensajes,
            }),
          };
        } else if (aut.estado === 'NO AUTORIZADO') {
          results[idx] = {
            clave: cleanKey,
            ambiente,
            status: 'NO_AUTORIZADO',
            mensaje:
              aut.mensajes[0]?.mensaje || 'Comprobante marcado como NO AUTORIZADO por el SRI.',
          };
        } else if (aut.estado === 'ERROR_CONEXION') {
          results[idx] = {
            clave: cleanKey,
            ambiente,
            status: 'ERROR',
            mensaje: aut.mensajes[0]?.mensaje || 'Error de conexión con el SRI.',
          };
        } else {
          results[idx] = {
            clave: cleanKey,
            ambiente,
            status: 'EN_PROCESO',
            mensaje:
              aut.mensajes[0]?.mensaje ||
              'El SRI aún no devuelve autorización XML para esta clave.',
          };
        }
      } catch {
        results[idx] = {
          clave: cleanKey,
          ambiente,
          status: 'ERROR',
          mensaje: 'No se pudo consultar esta clave en el SRI.',
        };
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}
