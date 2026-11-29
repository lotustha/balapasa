import 'server-only'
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
