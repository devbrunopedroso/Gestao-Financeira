import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getMonthRange, getActivePiggyBankContributions } from '@/lib/helpers'
import { getMonthStartDay } from '@/lib/account-settings'

// Categorias de patrimônio que contam como dinheiro investido (não imóvel/veículo)
const INVESTMENT_CATEGORIES = [
  'POUPANCA', 'TESOURO_DIRETO', 'RENDA_FIXA', 'FUNDOS_IMOBILIARIOS',
  'ACOES', 'CRIPTOMOEDAS', 'PREVIDENCIA', 'INVESTIMENTO',
] as const

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))

function previousCompetence(month: number, year: number, back: number) {
  const d = new Date(year, month - 1 - back, 1)
  return { month: d.getMonth() + 1, year: d.getFullYear() }
}

/**
 * GET /api/financial-score
 * Medidor de saúde financeira (0-1000) em 5 pilares de 200 pontos:
 *  - Poupança: quanto da renda sobra (aporte em caixinha conta como poupança)
 *  - Reserva: quantos meses de custo de vida o dinheiro investido cobre
 *  - Contas fixas: quanto da renda está comprometido com fixas
 *  - Orçamento: respeito aos limites por categoria
 *  - Controle de gastos: variáveis do mês vs média dos 3 meses anteriores
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const accountId = searchParams.get('accountId')
    const month = parseInt(searchParams.get('month') || String(new Date().getMonth() + 1))
    const year = parseInt(searchParams.get('year') || String(new Date().getFullYear()))

    if (!accountId) {
      return NextResponse.json({ message: 'accountId é obrigatório' }, { status: 400 })
    }

    const membership = await prisma.accountMember.findUnique({
      where: { userId_accountId: { userId: session.user.id, accountId } },
    })
    if (!membership) {
      return NextResponse.json({ message: 'Acesso negado' }, { status: 403 })
    }

    const startDay = await getMonthStartDay(accountId)
    const { startDate, endDate } = getMonthRange(year, month, startDay)

    // ===== Dados do mês =====
    const [account, fixedIncomes, extraIncomes, fixedExpenses, variableExpenses, piggyBanks, assets, budgets] =
      await Promise.all([
        prisma.financialAccount.findUnique({ where: { id: accountId }, select: { investedAmount: true } }),
        prisma.fixedIncome.findMany({ where: { accountId } }),
        prisma.extraIncome.findMany({ where: { accountId, month, year } }),
        prisma.fixedExpense.findMany({ where: { accountId } }),
        prisma.variableExpense.findMany({ where: { accountId, date: { gte: startDate, lte: endDate } } }),
        prisma.piggyBank.findMany({
          where: { accountId },
          include: { skippedMonths: { where: { month, year } } },
        }),
        prisma.asset.findMany({ where: { accountId } }),
        prisma.categoryBudget.findMany({ where: { accountId, month, year } }),
      ])

    const totalIncome = fixedIncomes.reduce((s, i) => s + Number(i.amount), 0)
      + extraIncomes.reduce((s, i) => s + Number(i.amount), 0)

    const activeFixed = fixedExpenses.filter(exp => {
      const s = new Date(exp.startDate)
      const e = exp.endDate ? new Date(exp.endDate) : null
      return s <= endDate && (!e || e >= startDate)
    })
    const totalFixed = activeFixed.reduce((s, e) => s + Number(e.amount), 0)
    const totalVariable = variableExpenses.reduce((s, e) => s + Number(e.amount), 0)

    const activePBs = getActivePiggyBankContributions(
      piggyBanks.filter(pb => pb.monthlyContribution !== null),
      startDate, endDate, month, year
    )
    const totalPBContributions = activePBs.reduce((s, pb) => s + Number(pb.monthlyContribution), 0)

    // Média de variáveis dos 3 meses anteriores (competências)
    const prevTotals = await Promise.all([1, 2, 3].map(async back => {
      const c = previousCompetence(month, year, back)
      const r = getMonthRange(c.year, c.month, startDay)
      const agg = await prisma.variableExpense.aggregate({
        where: { accountId, date: { gte: r.startDate, lte: r.endDate } },
        _sum: { amount: true },
      })
      return Number(agg._sum.amount || 0)
    }))
    const monthsWithData = prevTotals.filter(t => t > 0).length
    const avgPrevVariable = monthsWithData > 0
      ? prevTotals.reduce((a, b) => a + b, 0) / monthsWithData
      : 0

    // Custo de vida mensal: fixas + variáveis típicas (média ou o mês atual)
    const costOfLiving = totalFixed + (avgPrevVariable > 0 ? avgPrevVariable : totalVariable)

    // ===== Dinheiro investido =====
    const manualInvested = Number(account?.investedAmount || 0)
    const piggyBankBalance = piggyBanks.reduce((s, pb) => s + Number(pb.currentAmount), 0)
    // Patrimônios de investimento não vinculados a caixinha (os vinculados já
    // estão no saldo da caixinha)
    const investmentAssets = assets
      .filter(a => (INVESTMENT_CATEGORIES as readonly string[]).includes(a.category) && !a.piggyBankId)
      .reduce((s, a) => s + Number(a.estimatedValue), 0)
    const totalInvested = manualInvested + piggyBankBalance + investmentAssets
    const reserveMonths = costOfLiving > 0 ? totalInvested / costOfLiving : (totalInvested > 0 ? 99 : 0)

    // ===== PILAR 1: Poupança =====
    // Aporte em caixinha não é gasto: é dinheiro guardado.
    const consumption = totalFixed + totalVariable
    const savingsRate = totalIncome > 0 ? ((totalIncome - consumption) / totalIncome) * 100 : 0
    const savingsScore = totalIncome > 0 ? Math.round(clamp01(savingsRate / 20) * 200) : 0
    const savingsDetail = totalIncome > 0
      ? `Sobra ${savingsRate.toFixed(0)}% da renda (ideal: 20%+)`
      : 'Sem renda cadastrada no mês'

    // ===== PILAR 2: Reserva =====
    const reserveScore = Math.round(clamp01(reserveMonths / 6) * 200)
    const reserveDetail = totalInvested > 0
      ? `${reserveMonths >= 99 ? '+99' : reserveMonths.toFixed(1)} meses de custo de vida (ideal: 6+)`
      : 'Informe quanto você já tem investido'

    // ===== PILAR 3: Contas fixas =====
    const fixedRatio = totalIncome > 0 ? (totalFixed / totalIncome) * 100 : 0
    let fixedScore = 0
    if (totalIncome > 0) {
      // Até 50%: nota cheia. De 50% a 80%: cai até zero.
      fixedScore = fixedRatio <= 50 ? 200 : Math.round(clamp01((80 - fixedRatio) / 30) * 200)
    }
    const fixedDetail = totalIncome > 0
      ? `Fixas consomem ${fixedRatio.toFixed(0)}% da renda (ideal: até 50%)`
      : 'Sem renda cadastrada no mês'

    // ===== PILAR 4: Orçamento =====
    let budgetScore = 100
    let budgetDetail = 'Sem orçamento definido no mês'
    if (budgets.length > 0) {
      const spentMap = new Map<string, number>()
      for (const v of variableExpenses) {
        if (!v.categoryId) continue
        spentMap.set(v.categoryId, (spentMap.get(v.categoryId) || 0) + Number(v.amount))
      }
      for (const e of activeFixed) {
        if (!e.categoryId) continue
        spentMap.set(e.categoryId, (spentMap.get(e.categoryId) || 0) + Number(e.amount))
      }
      let compliance = 0
      let over = 0
      for (const b of budgets) {
        const limit = Number(b.amount)
        if (limit <= 0) { compliance += 1; continue }
        const pct = (spentMap.get(b.categoryId) || 0) / limit
        if (pct > 1) over++
        compliance += pct <= 1 ? 1 : Math.max(0, 2 - pct)
      }
      budgetScore = Math.round((compliance / budgets.length) * 200)
      budgetDetail = over > 0
        ? `${over} de ${budgets.length} categorias acima do limite`
        : `${budgets.length} categorias dentro do limite`
    }

    // ===== PILAR 5: Controle de gastos =====
    let controlScore = 100
    let controlDetail = 'Sem histórico suficiente (neutro)'
    if (avgPrevVariable > 0) {
      const ratio = totalVariable / avgPrevVariable
      controlScore = ratio <= 1 ? 200 : Math.round(clamp01(2 - ratio) * 200)
      const diff = (ratio - 1) * 100
      controlDetail = diff <= 0
        ? `Variáveis ${Math.abs(diff).toFixed(0)}% abaixo da média`
        : `Variáveis ${diff.toFixed(0)}% acima da média`
    }

    const score = savingsScore + reserveScore + fixedScore + budgetScore + controlScore

    let level: string
    if (score >= 801) level = 'Excelente'
    else if (score >= 601) level = 'Bom'
    else if (score >= 401) level = 'Regular'
    else if (score >= 201) level = 'Ruim'
    else level = 'Crítico'

    // ===== Dicas: as do pilar mais fraco primeiro =====
    const tips: Array<{ weight: number; text: string }> = []
    if (totalInvested === 0) {
      tips.push({ weight: 0, text: 'Informe quanto você já tem investido para medir sua reserva.' })
    } else if (reserveMonths < 6 && costOfLiving > 0) {
      const missing = costOfLiving * 6 - totalInvested
      tips.push({ weight: reserveScore, text: `Faltam ${missing.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} para 6 meses de reserva.` })
    }
    if (totalIncome > 0 && savingsRate < 20) {
      const target = totalIncome * 0.8
      tips.push({ weight: savingsScore, text: `Para guardar 20% da renda, mantenha fixas + variáveis abaixo de ${target.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.` })
    }
    if (totalIncome > 0 && fixedRatio > 50) {
      tips.push({ weight: fixedScore, text: 'Suas contas fixas passam de 50% da renda: revise assinaturas e contratos.' })
    }
    if (budgets.length === 0) {
      tips.push({ weight: 150, text: 'Defina orçamento por categoria na aba Despesas para controlar melhor.' })
    }
    if (avgPrevVariable > 0 && totalVariable > avgPrevVariable) {
      tips.push({ weight: controlScore, text: 'Gastos variáveis acima da sua média: segure compras não essenciais.' })
    }
    if (totalPBContributions === 0 && totalIncome > 0) {
      tips.push({ weight: 160, text: 'Crie uma caixinha com aporte mensal para guardar dinheiro automaticamente.' })
    }

    return NextResponse.json({
      score,
      maxScore: 1000,
      level,
      metrics: {
        income: totalIncome,
        fixedExpenses: totalFixed,
        variableExpenses: totalVariable,
        piggyBankContributions: totalPBContributions,
        costOfLiving,
        savingsRate,
        fixedRatio,
        reserveMonths: Math.min(reserveMonths, 99),
        invested: {
          total: totalInvested,
          manual: manualInvested,
          piggyBanks: piggyBankBalance,
          assets: investmentAssets,
        },
      },
      pillars: [
        { key: 'savings', name: 'Poupança', score: savingsScore, max: 200, detail: savingsDetail },
        { key: 'reserve', name: 'Reserva', score: reserveScore, max: 200, detail: reserveDetail },
        { key: 'fixed', name: 'Contas fixas', score: fixedScore, max: 200, detail: fixedDetail },
        { key: 'budget', name: 'Orçamento', score: budgetScore, max: 200, detail: budgetDetail },
        { key: 'control', name: 'Controle de gastos', score: controlScore, max: 200, detail: controlDetail },
      ],
      tips: tips.sort((a, b) => a.weight - b.weight).slice(0, 3).map(t => t.text),
    })
  } catch (error) {
    console.error('Erro ao calcular score:', error)
    return NextResponse.json({ message: 'Erro ao calcular score' }, { status: 500 })
  }
}
