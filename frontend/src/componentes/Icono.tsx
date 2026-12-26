const TRAZOS = {
  flecha: 'M5 12h14M13 6l6 6-6 6',
  corazon: 'M12 20.5 3.8 12.3a5.3 5.3 0 0 1 7.5-7.5l.7.7.7-.7a5.3 5.3 0 0 1 7.5 7.5Z',
  libro: 'M12 6.5V20M12 6.5C10.5 5 8 4.5 3 4.5V18c5 0 7.5.5 9 2 1.5-1.5 4-2 9-2V4.5c-5 0-7.5.5-9 2Z',
  personas: 'M2.5 20v-1.5a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4V20M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M16 4.2a3.5 3.5 0 0 1 0 6.6M18.5 14.7a4 4 0 0 1 3 3.8V20',
  volver: 'M19 12H5M11 6l-6 6 6 6',
  escuela: 'M12 5 2 10l10 5 10-5ZM6 12v4.5c3.5 2.5 8.5 2.5 12 0V12',
  candado: 'M5 11h14v9.5H5ZM8 11V7.5a4 4 0 0 1 8 0V11',
  casa: 'M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5',
  estable: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12.5l2.7 2.7L16 9.8',
  atencion: 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  alerta: 'M12 3.5 2.5 20h19ZM12 10v4.5M12 17.2v.1',
}

export function Icono({ nombre }: { nombre: keyof typeof TRAZOS }) {
  return (
    <svg className="icono" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={TRAZOS[nombre]} />
    </svg>
  )
}
