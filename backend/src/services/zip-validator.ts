import { inflateRawSync } from 'node:zlib';
import { ErrorDominio } from '../entities/errores';

// Límites estrictos para inspeccionar XLSX antes de entregarlo a exceljs en memoria.
export const MAX_ENTRADAS_XLSX = 250;
export const MAX_BYTES_ENTRADA_XLSX = 15 * 1024 * 1024;
export const MAX_BYTES_DESCOMPRIMIDOS_XLSX = 20 * 1024 * 1024;
export const MAX_RATIO_COMPRESION_XLSX = 100;

const EOCD_SIG = 0x06054b50;
const CDH_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const EXTENSION_PROHIBIDA_RE = /\.(?:mp3|wav|flac|ogg|opus|webm|mkv|mp4|m4a|aac|avi|mov|wma)$/i;

function buscarEocd(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) !== EOCD_SIG) continue;
    const commentLen = buf.readUInt16LE(i + 20);
    if (i + 22 + commentLen === buf.length) return i;
  }
  return -1;
}

function esNombreEntradaSeguro(nombre: string): boolean {
  if (!nombre || nombre.includes('\0') || nombre.includes('\\') || nombre.startsWith('/')) return false;
  return !nombre.split('/').includes('..');
}

// Inspecciona el directorio central y descomprime cada entrada con tope duro en zlib antes de usar exceljs.
// Bloquea zip bombs (incluso con cabeceras falsificadas), traversal, macros y multimedia embebida.
export function validarZipXlsx(contenido: Buffer): void {
  if (contenido.length < 22 || contenido.readUInt32LE(0) !== LFH_SIG) {
    throw new ErrorDominio('datos');
  }
  const eocd = buscarEocd(contenido);
  if (eocd < 0) throw new ErrorDominio('datos');

  const diskNumber = contenido.readUInt16LE(eocd + 4);
  const cdStartDisk = contenido.readUInt16LE(eocd + 6);
  const entriesOnDisk = contenido.readUInt16LE(eocd + 8);
  const totalEntries = contenido.readUInt16LE(eocd + 10);
  const cdSize = contenido.readUInt32LE(eocd + 12);
  const cdOffset = contenido.readUInt32LE(eocd + 16);

  // Rechaza archivos multiparte, ZIP64 o conteos anómalos.
  if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new ErrorDominio('datos');
  }
  if (totalEntries < 2 || totalEntries === 0xffff || totalEntries > MAX_ENTRADAS_XLSX) {
    throw new ErrorDominio('datos');
  }
  if (cdSize === 0xffffffff || cdOffset === 0xffffffff || cdOffset + cdSize > eocd) {
    throw new ErrorDominio('datos');
  }

  let pos = cdOffset;
  let presupuesto = MAX_BYTES_DESCOMPRIMIDOS_XLSX;
  const nombres = new Set<string>();

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > cdOffset + cdSize || contenido.readUInt32LE(pos) !== CDH_SIG) {
      throw new ErrorDominio('datos');
    }
    const flags = contenido.readUInt16LE(pos + 8);
    const metodo = contenido.readUInt16LE(pos + 10);
    const compressedSize = contenido.readUInt32LE(pos + 20);
    const uncompressedSize = contenido.readUInt32LE(pos + 24);
    const nameLen = contenido.readUInt16LE(pos + 28);
    const extraLen = contenido.readUInt16LE(pos + 30);
    const commentLen = contenido.readUInt16LE(pos + 32);
    const localHeaderOffset = contenido.readUInt32LE(pos + 42);

    const siguiente = pos + 46 + nameLen + extraLen + commentLen;
    if (siguiente > cdOffset + cdSize) throw new ErrorDominio('datos');
    // Rechaza entradas cifradas, métodos distintos de stored/deflate o marcadores ZIP64.
    if ((flags & 0x01) !== 0 || (metodo !== 0 && metodo !== 8)) throw new ErrorDominio('datos');
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new ErrorDominio('datos');
    }
    if (uncompressedSize > MAX_BYTES_ENTRADA_XLSX || uncompressedSize > presupuesto) {
      throw new ErrorDominio('datos');
    }

    const nombre = contenido.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    if (!esNombreEntradaSeguro(nombre) || nombres.has(nombre)) throw new ErrorDominio('datos');
    const nombreMin = nombre.toLowerCase();
    if (nombreMin.endsWith('/vbaproject.bin') || nombreMin === 'vbaproject.bin'
      || EXTENSION_PROHIBIDA_RE.test(nombreMin)) {
      throw new ErrorDominio('datos');
    }
    nombres.add(nombre);

    if (localHeaderOffset + 30 > cdOffset || contenido.readUInt32LE(localHeaderOffset) !== LFH_SIG) {
      throw new ErrorDominio('datos');
    }
    const localFlags = contenido.readUInt16LE(localHeaderOffset + 6);
    const localMetodo = contenido.readUInt16LE(localHeaderOffset + 8);
    const localNameLen = contenido.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = contenido.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset) throw new ErrorDominio('datos');
    // Evita políglotas ZIP (parser differential entre CDH y LFH en lectores en streaming como unzipper).
    const localNombre = contenido.subarray(localHeaderOffset + 30, localHeaderOffset + 30 + localNameLen).toString('utf8');
    if (localFlags !== flags || localMetodo !== metodo || localNombre !== nombre) {
      throw new ErrorDominio('datos');
    }

    const topeEntrada = Math.min(MAX_BYTES_ENTRADA_XLSX, presupuesto);
    let tamanoReal: number;
    if (metodo === 0) {
      if (compressedSize !== uncompressedSize || compressedSize > topeEntrada) {
        throw new ErrorDominio('datos');
      }
      tamanoReal = compressedSize;
    } else {
      let inflado: Buffer;
      try {
        // maxOutputLength corta la descompresión en C++ aunque la cabecera mienta sobre el tamaño final.
        inflado = inflateRawSync(contenido.subarray(dataStart, dataEnd), { maxOutputLength: topeEntrada });
      } catch {
        throw new ErrorDominio('datos');
      }
      tamanoReal = inflado.length;
      if (tamanoReal !== uncompressedSize) throw new ErrorDominio('datos');
    }

    if (tamanoReal > 100 * 1024 && tamanoReal / Math.max(1, compressedSize) > MAX_RATIO_COMPRESION_XLSX) {
      throw new ErrorDominio('datos');
    }
    presupuesto -= tamanoReal;
    pos = siguiente;
  }

  if (pos !== cdOffset + cdSize) throw new ErrorDominio('datos');
  // Exige la estructura mínima OOXML de un libro Excel real en el directorio central.
  if (!nombres.has('[Content_Types].xml') || !nombres.has('xl/workbook.xml')) {
    throw new ErrorDominio('datos');
  }
}
