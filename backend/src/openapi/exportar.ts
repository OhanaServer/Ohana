import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { documento } from './v1';

// Paso explícito de publicación. Las pruebas nunca regeneran su referencia.
const carpeta = join(__dirname, '../../../contracts');
mkdirSync(carpeta, { recursive: true });
writeFileSync(join(carpeta, 'openapi.v1.json'), JSON.stringify(documento, null, 2) + '\n');
console.log('Publicado contracts/openapi.v1.json', documento.info.version);
