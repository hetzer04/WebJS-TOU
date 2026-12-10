import { ClientSession, Connection } from 'mongoose';

/**
 * Section 3.5 & 6.3:
 * Выполняет связанную операцию в MongoDB-транзакции (требуется Replica Set)
 * с ограниченным повтором при WriteConflict / TransientTransactionError,
 * перечитывая актуальные предметные условия на новой попытке.
 */
export async function runInTransaction<T>(
  connection: Connection,
  work: (session: ClientSession) => Promise<T>,
  maxRetries = 5,
): Promise<T> {
  let attempt = 0;
  while (true) {
    attempt += 1;
    const session = await connection.startSession();
    try {
      session.startTransaction({
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
      });
      const result = await work(session);
      await session.commitTransaction();
      return result;
    } catch (err: unknown) {
      if (session.inTransaction()) {
        await session.abortTransaction().catch(() => undefined);
      }

      const isTransient =
        err &&
        typeof err === 'object' &&
        (('hasErrorLabel' in err &&
          typeof (err as { hasErrorLabel?: (label: string) => boolean }).hasErrorLabel ===
            'function' &&
          ((err as { hasErrorLabel: (label: string) => boolean }).hasErrorLabel(
            'TransientTransactionError',
          ) ||
            (err as { hasErrorLabel: (label: string) => boolean }).hasErrorLabel(
              'UnknownTransactionCommitResult',
            ))) ||
          ('code' in err && (err as { code?: number }).code === 112));

      if (isTransient && attempt < maxRetries) {
        const delayMs = 20 * attempt;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }
}
