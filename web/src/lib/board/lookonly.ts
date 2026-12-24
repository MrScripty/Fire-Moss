import * as Y from 'yjs';

/**
 * The document of someone who may only look.
 *
 * Everything in the app that changes a document, the text editor included, goes
 * through `transact`, so this one place stops all of it. What others write
 * arrives through `Y.applyUpdate`, which does not. The others would ignore a
 * change made here; refusing it keeps what is shown the same as what they have.
 */
export class LookOnlyDoc extends Y.Doc {
  override transact<T>(_change: (transaction: Y.Transaction) => T): T {
    throw new Error('Someone who may only look cannot change the board');
  }
}
