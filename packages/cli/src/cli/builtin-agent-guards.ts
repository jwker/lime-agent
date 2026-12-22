import {
  builtInAgentIdReservedError,
  builtInAgentReadOnlyError,
  builtInAgentRunNotApplicableError,
  isBuiltInAgentId,
} from "@lime/core";

export function rejectBuiltInAgentMutation(id: string): void {
  if (isBuiltInAgentId(id)) {
    throw builtInAgentReadOnlyError(id);
  }
}

export function rejectBuiltInAgentIdReservation(id: string): void {
  if (isBuiltInAgentId(id)) {
    throw builtInAgentIdReservedError(id);
  }
}

export function rejectBuiltInAgentRun(id: string): void {
  if (isBuiltInAgentId(id)) {
    throw builtInAgentRunNotApplicableError(id);
  }
}
