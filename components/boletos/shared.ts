export interface BoletoItem {
  id: string
  description: string
  beneficiary: string | null
  amount: number | null
  dueDate: string
  code: string | null
  emails: string[]
  paidAt: string | null
  hasFile: boolean
  reminders: { stage: number | null; sentAt: string; recipients: string[] }[]
}

export const fmtDay = (day: string) => day.split('-').reverse().join('/')

/** Aceita vírgula, ponto e vírgula, espaço ou quebra de linha */
export const splitEmails = (text: string) => text.split(/[\s,;]+/).filter(Boolean)

export async function readMessage(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null)
  return data?.message || fallback
}
