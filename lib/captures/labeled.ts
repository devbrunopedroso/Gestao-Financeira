/** Texto rotulado montado na automação do iPhone (App: / Título: / Corpo:). */

const LABELS: Record<string, 'app' | 'title' | 'subtitle' | 'body'> = {
  app: 'app', aplicativo: 'app',
  titulo: 'title', title: 'title',
  subtitulo: 'subtitle', subtitle: 'subtitle',
  corpo: 'body', body: 'body', mensagem: 'body',
}

/**
 * Lê o texto rotulado que a automação monta. Linhas sem rótulo continuam o
 * campo anterior (corpo com quebra de linha). Sem "Corpo:" → {} (texto livre).
 */
export function parseLabeledText(text: string): Partial<Record<'app' | 'title' | 'subtitle' | 'body', string>> {
  const out: Partial<Record<'app' | 'title' | 'subtitle' | 'body', string>> = {}
  let current: keyof typeof out | null = null
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-zÀ-ÿ]+)\s*:\s?(.*)$/)
    const label = m ? LABELS[m[1].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()] : undefined
    if (label) {
      current = label
      out[label] = m![2].trim()
    } else if (current) {
      out[current] = `${out[current]}\n${line}`.trim()
    }
  }
  for (const k of Object.keys(out) as Array<keyof typeof out>) if (!out[k]) delete out[k]
  return out
}
