import { prisma } from '@/lib/prisma'
import { normalizeMonthStartDay } from '@/lib/helpers'

/**
 * Dia em que o mês financeiro da conta vira.
 * Lido em toda rota que filtra por competência para que despesas, receitas e
 * relatórios usem exatamente o mesmo recorte de período.
 */
export async function getMonthStartDay(accountId: string): Promise<number> {
  const account = await prisma.financialAccount.findUnique({
    where: { id: accountId },
    select: { monthStartDay: true },
  })
  return normalizeMonthStartDay(account?.monthStartDay)
}
