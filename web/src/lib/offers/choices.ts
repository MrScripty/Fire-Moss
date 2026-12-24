/** The models that one person can choose from: their own, and what others offer. */
import type { PumasModel, Work } from '../pumas/api';
import type { OfferedModel } from './messages';

export interface Choice {
  /** Tells apart models of the same name on several computers. */
  key: string;
  model: string;
  /** Whose computer it runs on, or null for one's own. */
  from: { peer: string; name: string } | null;
}

export interface Lender {
  peer: string;
  name: string;
  models: readonly OfferedModel[];
}

/** One's own models come first. */
export function choicesFor(
  work: Work,
  own: readonly PumasModel[],
  lenders: readonly Lender[],
): Choice[] {
  return [
    ...own.map(({ id }) => ({ key: id, model: id, from: null })),
    ...lenders.flatMap(({ peer, name, models }) =>
      models
        .filter(({ does }) => does.includes(work))
        .map((model) => ({
          key: `${peer} ${model.name}`,
          model: model.name,
          from: { peer, name },
        })),
    ),
  ];
}

/**
 * The choice to show. When the chosen one is gone, one's own model can take
 * its place, but never a model of someone else: they would get to read what
 * was meant for another person.
 */
export function pick(choices: readonly Choice[], chosen: string | undefined): Choice | null {
  if (chosen === undefined) return choices[0] ?? null;
  return choices.find(({ key }) => key === chosen) ?? choices.find(({ from }) => !from) ?? null;
}
