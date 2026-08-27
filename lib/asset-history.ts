import { prisma } from '@/lib/prisma'

/**
 * Histórico de valor dos patrimônios.
 *
 * O valor de um patrimônio é mutável (você reavalia o imóvel, o CDB rende, o
 * carro deprecia). Sem snapshot, editar o valor reescreve o passado e os
 * relatórios passam a mostrar o patrimônio de hoje em meses antigos. Cada
 * criação/edição grava o valor da competência corrente, e os relatórios leem
 * o snapshot da competência consultada.
 */

type AssetValueSource = {
  status: string
  estimatedValue: unknown
  piggyBank?: { currentAmount: unknown } | null
}

/**
 * Valor que um patrimônio representa hoje: quitado vale o valor estimado,
 * em andamento vale o quanto já foi aportado na caixinha vinculada.
 */
export function currentAssetValue(asset: AssetValueSource): number {
  if (asset.status === 'QUITADO') return Number(asset.estimatedValue)
  return asset.piggyBank ? Number(asset.piggyBank.currentAmount) : 0
}

/** Grava (ou atualiza) o snapshot de uma competência */
export async function recordAssetSnapshot(
  assetId: string,
  month: number,
  year: number,
  value: number,
  note?: string | null
) {
  return prisma.assetValueHistory.upsert({
    where: { assetId_month_year: { assetId, month, year } },
    update: { value, note: note ?? null },
    create: { assetId, month, year, value, note: note ?? null },
  })
}

/**
 * Valor de um patrimônio numa competência.
 * Usa o snapshot do mês; se não houver, cai para o snapshot anterior mais
 * recente (o valor "que estava na época"); se não houver histórico algum,
 * devolve null para o chamador decidir o fallback.
 */
export function resolveValueAt(
  history: Array<{ month: number; year: number; value: unknown }>,
  month: number,
  year: number
): number | null {
  const target = year * 12 + month
  let best: { key: number; value: number } | null = null

  for (const h of history) {
    const key = h.year * 12 + h.month
    if (key > target) continue
    if (!best || key > best.key) best = { key, value: Number(h.value) }
  }

  return best ? best.value : null
}
