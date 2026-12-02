import 'server-only'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

// The libraries under scripts/ talk to the database through pg's query(sql, params). This gives a
// route the same over Prisma, so one library runs from cron and from a request. It answers with
// rows only: there is no rowCount, and numbers arrive as Prisma sends them (BigInt for COUNT and
// SUM, Decimal for numeric), so a library used through it casts in SQL and counts in JavaScript.
export const prismaDb = {
  query: async (sql: string, params: unknown[] = []): Promise<{ rows: Record<string, unknown>[] }> => ({
    rows: await prisma.$queryRawUnsafe<Record<string, unknown>[]>(sql, ...params),
  }),
}

// The same shape over an interactive transaction, so a script library (credit-sql.mjs) runs inside
// the caller's prisma.$transaction: its statements share the transaction's connection and its locks.
export function txDb(tx: Prisma.TransactionClient): { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> } {
  return {
    query: async (sql: string, params: unknown[] = []) => ({
      rows: await tx.$queryRawUnsafe<Record<string, unknown>[]>(sql, ...params),
    }),
  }
}
